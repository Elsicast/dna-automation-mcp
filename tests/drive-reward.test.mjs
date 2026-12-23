import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8')
const marks={...JSON.parse(read('assets/marks.json')),...JSON.parse(read('assets/modmarks.json'))}
const {GameScreen,Player,FarmGame}=Function(
  ['src/game/vision.js','src/game/controls.js','src/game/game.js','src/game/mod-plan.js','src/game/mod-game.js','src/game/mod-actions.js'].map(read).join('\n')+
  '\nreturn {GameScreen,Player,FarmGame}')()

// Render just the four anonymous UI markers, with lower stream contrast.
function drawReward(skip) {
  const s=new GameScreen(marks)
  if(skip!=='Bar')for (let y=490;y<520;y++)s.gray.fill(225,1280*y+383,1280*y+531)
  for (const [name,offset] of [['Title',0],['OK',0],['Check',0],['Empty',0],['Empty',184]]) {
    if ((offset?'Right':name)===skip) continue
    const [x,y,w,h,step,data]=marks['letterReward'+name]
    assert.equal(step,1)
    const pixels=Buffer.from(data,'base64')
    for (let i=0;i<w*h;i++) s.gray[(y+Math.floor(i/w))*1280+x+offset+i%w]=20+pixels[i]*.7
  }
  return s
}

test('密函报酬同时匹配标题、按钮、亮条和打勾，不依赖压缩后消失的细空圈',()=>{
  for (const skip of [undefined,'Title','OK','Check','Empty','Right','Bar']) {
    const s=drawReward(skip)
    assert.equal(s.screen(),['Title','OK'].includes(skip)?'unknown':'letterReward',skip)
    assert.equal(s.letterRewardState().selected,['Check','Bar'].includes(skip)?-1:0,skip)
  }
})

// Use the real wait loop, settlement accounting and exit checks with scripted frames.
function replay(frames,{after=2,freeze=false,asset=false}={}) {
  const info={pendingLetter:true,execute:true,stage:{mode:'驱离'},rounds:0,letters:3,owned:1,
    validUntil:(Math.floor(Date.now()/3600000)+1)*3600000}
  const clicks=[],checkpoints=[]
  const p=Object.create(Player.prototype)
  p.status={finished:0,events:[],[asset?'asset':'mod']:info}
  p.videoTime=1
  p.screen=drawReward()
  p.sleep=async()=>{}
  p.read=()=>{
    assert.ok(frames.length,'意外等待下一帧')
    if (!freeze) p.videoTime++
    const state=frames.shift()
    p.screen.screen=()=>state
    if (state==='changed') {p.screen.letterRewardState=()=>({selected:1});return 'letterReward'}
    if (state==='missing') {p.screen.letterRewardState=()=>({selected:-1});return 'letterReward'}
    return state
  }
  p.mouse=async(...args)=>clicks.push(args)
  p.checkpoint=async action=>checkpoints.push(action)
  const game=new FarmGame(p)
  game.letters=async()=>({shop:true,letters:after,owned:1})
  return {p,info,game,clicks,checkpoints,run:()=>game.settleLetter(info,'驱离')}
}
const reward='letterReward'
const completed=['result','result','result','world']

test('金羽翼结算后能返回夜航手册总览，不能把总览当作进本或到账证明',async()=>{
  const tabs=['journey','orders','questTab','questLetters']
  for(const pendingRefill of [true,false]) for(const missing of [undefined,...tabs]){
    const accepted=pendingRefill&&!missing
    const actions=[],p={status:{mod:{pendingRefill},finished:1},log:x=>actions.push(x),
      wait:async states=>assert.deepEqual(states,['result']),mouse:async(...a)=>actions.push(a),
      screen:{screen:()=> 'unknown',has:k=>tabs.includes(k)&&k!==missing}}
    const g=new FarmGame(p)
    g.until=async test=>{
      assert.equal(!!test(),accepted)
      if(!accepted)throw Error('等待总览')
    }
    if(!accepted)await assert.rejects(g.exit(),/等待总览/)
    else await g.exit()
    assert.equal(p.status.mod.pendingRefill,pendingRefill)
    assert.deepEqual(actions,accepted?[[1125,635],'已退出委托']:[[1125,635]])
  }
})

test('退本先关闭本次搜索留下的云端键盘，卡在委托密函页才用左上返回',async()=>{
  for(const stuck of [true,false]) {
    const actions=[]
    const p=Object.create(Player.prototype)
    const submitted=label=>{
      const input={isConnected:true,placeholder:'请点击输入',type:'text'}
      const cancel={innerText:'取消',getBoundingClientRect:()=>({width:76}),
        click:()=>{actions.push(label);input.isConnected=false}}
      input.closest=selector=>selector==='.KeyboardInputDialog'&&{
        querySelectorAll:()=>[input],querySelector:s=>s==='.btn.cancel'?cancel:{innerText:'确定'}}
      return input
    }
    p.submittedInputs=new Set([submitted('第一次'),{isConnected:false},submitted('第二次')])
    if(stuck){
      // Recreated keyboard nodes are not the original search input. An
      // unrelated dialog that predates the search must be left untouched.
      const existing=submitted('原有弹窗')
      p.priorKeyboards=new Set([existing])
      const active=[...p.submittedInputs].at(-1)
      active.isConnected=false
      const stack=[existing,[...p.submittedInputs][0],submitted('第二次')]
      p.searchKeyboards=()=>stack
    }
    p.check=()=>{}
    p.status={events:[]}
    p.sleep=async()=>{}
    p.screen={has:k=>['journey','questLetters','category'].includes(k)}
    const frames=['unknown',...(stuck?['unknown']:[]),'world','menu']
    p.read=()=>frames.shift()
    p.mouse=async(x,y)=>actions.push([x,y])
    p.press=async key=>actions.push(key)
    await new FarmGame(p).menu()
    assert.deepEqual(actions,['第二次','第一次','Escape',...(stuck?[[23,20]]:[]),'Escape'])
    assert.equal(p.submittedInputs.size,0)
    assert.equal(p.status.events.length,2)
  }
})

test('弹框身份不符或只看到其他取消按钮时，不能点击或继续按键',async()=>{
  for (const changed of ['scope','label','inputs','button']) {
    const p=Object.create(Player.prototype)
    p.check=()=>{}
    p.submittedInputs=new Set([{isConnected:true,placeholder:'请点击输入',type:'text',
      closest:()=>changed==='scope'?null:{
        querySelectorAll:()=>changed==='inputs'?[1,2]:[1],
        querySelector:key=>key==='.btn.cancel'?
          {innerText:changed==='button'?'返回':'取消',click:()=>assert.fail('误点取消')}:
          {innerText:changed==='label'?'购买':'确定'}
      }}])
    p.read=()=>assert.fail('不得继续')
    await assert.rejects(new FarmGame(p).menu(),/搜索框已变化/)
  }
})

test('一次搜索产生三层键盘时逐层核对，未减少时不连续点击',async()=>{
  for(const stuck of [true,false]){
    const p=Object.create(Player.prototype),clicked=[]
    p.check=()=>{}
    p.sleep=async()=>{}
    p.status={events:[]}
    p.submittedInputs=new Set([{isConnected:false}])
    p.priorKeyboards=new Set()
    let count=3
    p.searchKeyboards=()=>Array.from({length:count},(_,n)=>({
      isConnected:true,type:'text',placeholder:'请点击输入',closest:()=>({
        querySelectorAll:()=>[1],querySelector:s=>s==='.btn.cancel'?{
          innerText:'取消',getBoundingClientRect:()=>({width:76}),click:()=>{clicked.push(n);if(!stuck)count--}
        }:{innerText:'确定'}
      })
    }))
    if(stuck)await assert.rejects(p.dismissSearch(),/仍遮挡/)
    else await p.dismissSearch()
    assert.deepEqual(clicked,stuck?[2]:[2,1,0])
  }
})

test('低清串流中空圈丢失、勾号偏移和动画延迟不影响稳定确认，错误的卡片亮条仍会阻止确认',async()=>{
  const s=drawReward()
  for(let y=490;y<518;y++){
    const row=y*1280
    s.gray.copyWithin(row+443,row+440,row+472)
    s.gray.fill(0,row+564,row+900)
  }
  assert.equal(s.letterRewardState().selected,0)
  for(let y=490;y<518;y++)s.gray.fill(224,y*1280+570,y*1280+700)
  assert.equal(s.letterRewardState().selected,-1)
  const r=replay([reward,...Array(6).fill(reward),...completed])
  const marks=r.p.screen.letterRewardState.bind(r.p.screen)
  let attempts=0
  r.p.screen.letterRewardState=()=>++attempts<=4?{selected:-1}:marks()
  await r.run()
  assert.equal(r.p.status.reward.attempt,6)
  assert.equal(r.p.status.reward.confirmed,true)
  assert.deepEqual(r.clicks,[[639,596],[1125,635]])
})

test('探险和扼守密函兼容先选奖、先撤离或直接结算，每个按钮最多点击一次',async()=>{
  for (const mode of ['探险','扼守'])for (const order of ['vote','reward','direct']) {
    const choose=[reward,reward,reward],vote=['vote','vote']
    const r=replay([...(order==='vote'?[...vote,...choose]:order==='reward'?[...choose,...vote]:[]),...completed])
    r.info.stage.mode=mode
    r.game.startWave=async m=>assert.equal(m,mode)
    await r.game.settleLetter(r.info,mode)
    const before=order==='vote'?[[430,493],[639,596]]:order==='reward'?[[639,596],[430,493]]:[]
    assert.deepEqual(r.clicks,[...before,[1125,635]])
    assert.equal(r.p.status.finished,1)
    assert.equal(r.info.rounds,1)
  }
})

test('驱离密函不依赖战斗画面，直接结算或报酬自动跳过时只退出',async()=>{
  for (const prefix of [[],['unknown','unknown'],[reward],[reward,reward]]) {
    const r=replay([...prefix,...completed])
    await r.run()
    assert.deepEqual(r.clicks,[[1125,635]])
    assert.equal(r.info.rounds,1)
    assert.equal(r.p.status.finished,1)
  }
})

test('稳定勾选后确认一次，经过战报等到委托完成，核对扣一封后才入账',async()=>{
  for (const asset of [false,true]) {
    const r=replay(['banishing','unknown',reward,reward,reward,reward,'unknown',...completed],{asset})
    await r.run()
    assert.deepEqual(r.clicks,[[639,596],[1125,635]])
    assert.deepEqual(r.checkpoints,['verified'])
    assert.equal(r.info.pendingLetter,false)
    assert.equal(r.info.letters,2)
    assert.equal(r.info.rounds,1)
    assert.equal(r.p.watchReturn,undefined)
  }
})

test('先出现加成选择时仍核实无加成，跳过战斗识别',async()=>{
  for (const panel of ['bonus','nextBonus']) {
    const r=replay([panel,...completed])
    const calls=[]
    r.game.noBoost=async state=>calls.push(state)
    await r.run()
    assert.deepEqual(calls,[panel])
    assert.deepEqual(r.clicks,[[1125,635]])
  }
})

test('默认项不明、勾选改变、冻结、与购买或选函面板冲突都不确认',async()=>{
  for (const fault of ['missing','changed','frozen','buy','pick']) {
    const r=replay([reward,fault==='missing'?'missing':reward,fault==='changed'?'changed':reward,...Array(10).fill(reward)],
      {freeze:fault==='frozen'})
    if (['buy','pick'].includes(fault)) r.p.screen.has=name=>name===fault
    await assert.rejects(r.run(),/未点击/)
    assert.deepEqual(r.clicks,[])
    assert.equal(r.info.pendingLetter,true)
    assert.equal(r.p.status.finished,0)
  }
})

test('确认后报酬页滞留不连点，未见完成画面不能算结算',async()=>{
  const r=replay([reward,reward,reward,reward,reward])
  await assert.rejects(r.run(),/意外等待下一帧/)
  assert.deepEqual(r.clicks,[[639,596]])
  assert.equal(r.p.status.finished,0)
  assert.equal(r.info.pendingLetter,true)
  assert.equal(r.info.rounds,0)
})

test('结算后库存未正确扣一封，保留待核对记录，不重开',async()=>{
  for (const after of [1,3]) {
    const r=replay([...completed],{after})
    await assert.rejects(r.run(),/未核实密函消耗/)
    assert.equal(r.p.status.finished,1)
    assert.equal(r.info.rounds,0)
    assert.equal(r.info.pendingLetter,true)
    assert.deepEqual(r.checkpoints,[])
  }
})

test('补线索或没有出战中的密函时不操作报酬选择',async()=>{
  for (const flags of [{pendingRefill:true},{pendingLetter:false}]) {
    const r=replay(['banishing','banishing',reward,reward,reward,...completed])
    Object.assign(r.info,flags)
    await r.game.finishOne('驱离')
    assert.deepEqual(r.clicks,[[1125,635]])
  }
})

test('跨整点仍可正常确认奖励，识别到完成页后照常核对库存',async()=>{
  const r=replay(['unknown',reward,reward,reward,'unknown',...completed])
  r.info.validUntil-=3600000
  await r.run()
  assert.deepEqual(r.clicks,[[639,596],[1125,635]])
  assert.equal(r.info.rounds,1)
  assert.equal(r.info.pendingLetter,false)
})

// One OCR result per crop, including alternate title and count regions.
function selectionLabels(regions,first=[],second=[],title=[],count=[]){
  assert.equal(regions.length,13)
  return regions.map((_,i)=>[first,second,title,count][i]??[])
}

test('选函动画后只重读同一张卡，同一帧的全名和库存都对才提交一次',async()=>{
  for (const scenario of ['settled','wrongName','wrongStock','changed']) {
    const r=replay([])
    const {p,game,info}=r
    let reads=0
    Object.assign(info,{pendingLetter:false,target:'契约者之炽灼·决断',shop:true})
    game.options={maxRounds:1,execute:true}
    game.letters=async()=>({...info})
    game.rotation=async()=>({stage:info.stage,validUntil:info.validUntil})
    game.configureWaves=async(mode,n)=>assert.equal(n,1)
    game.sameIcon=x=>x===681
    game.settleLetter=async()=>{}
    p.read=()=>{}
    p.screen.light=()=>scenario==='changed' && reads ? 0 : 1
    p.screen.has=name=>name!=='buy'
    const label=x=>[[x,.99],[x,.98]]
    p.labels=async regions=>{
      assert.deepEqual(regions[3],[671,339,20,15])
      reads++
      if (reads===1) return selectionLabels(regions)
      return selectionLabels(regions,[],[],label(scenario==='wrongName'?'别的密函':info.target),label(scenario==='wrongStock'?'5':'3'))
    }
    if (scenario==='settled') {
      await game.openLetter(info)
      assert.equal(reads,2)
      assert.deepEqual(r.checkpoints,['letter'])
      assert.deepEqual(r.clicks,[[1127,654],[1030,462]])
    } else {
      await assert.rejects(game.openLetter(info),/未能核对目标密函|密函选择已变化/)
      assert.equal(reads,scenario==='changed'?1:3)
      assert.deepEqual(r.checkpoints,[])
      assert.deepEqual(r.clicks,[[1127,654]])
    }
  }
})

test('驱离多封由游戏自动选奖，只出现最终结算时按实际扣函，不点击选奖或继续',async()=>{
  for(const asset of [true,false]){
    const run=replay(['banishing',reward,reward,'banishing',reward,'banishing',reward,'result',...completed],{asset,after:0})
    run.info.batchSize=3
    await run.run()
    assert.deepEqual(run.clicks,[[1125,635]])
    assert.deepEqual(run.checkpoints,['verified'])
    assert.deepEqual([run.info.rounds,run.info.letters,run.info.pendingLetter],[3,0,false])
  }
  const invalid=replay(['banishing','changed'])
  invalid.info.batchSize=3
  await assert.rejects(invalid.run(),/其他项/)
  assert.deepEqual(invalid.clicks,[])
})

test('驱离逐次出现结算时过滤上一场重复帧，一批只退一次',async()=>{
  const r=replay(['banishing',reward,'result','result','result','banishing',reward,...completed],{after:1})
  r.info.batchSize=2
  const has=r.p.screen.has.bind(r.p.screen)
  r.p.screen.has=(key,...args)=>key==='autoAgain'?r.p.status.finished===0:has(key,...args)
  await r.run()
  assert.deepEqual([r.p.status.finished,r.info.rounds],[2,2])
  assert.deepEqual(r.clicks,[[1125,635]])
})

test('密函驱离第一张结算漏读续战提示，等待原生加载后直接接下一场，批末仅退出一次',async()=>{
  const r=replay(['banishing',reward,'result','result','unknown','banishing',reward,...completed],{after:1})
  r.info.batchSize=2
  r.p.screen.has=()=>false
  let waits=0
  r.p.sleep=async ms=>{
    if(ms===15000){
      waits++
      assert.deepEqual(r.clicks,[])
      assert.equal(r.p.status.finished,1)
    }
  }
  await r.run()
  assert.equal(waits,1)
  assert.deepEqual([r.p.status.finished,r.info.rounds],[2,2])
  assert.deepEqual(r.clicks,[[1125,635]])
})

test('补购前先等卡片图标载入并试选，核实原有十封与计划百波后退出，禁止提交',async()=>{
  for(const hit of [true,false]){
    const {game,p,info,clicks,checkpoints}=replay([])
    Object.assign(info,{target:'羽蛇之昂扬',shop:true,level:-1,owned:0,letters:10,balance:12000,spent:0,pendingLetter:false})
    game.options={maxRounds:100,maxClues:1000,execute:true,cluesOnly:true}
    game.letters=async()=>({...info})
    game.rotation=async()=>({stage:info.stage,validUntil:info.validUntil})
    game.configureWaves=async(mode,n)=>assert.equal(n,100)
    let waiting=0,closed=false
    game.sameIcon=x=>hit&&x===753&&waiting>=2
    p.sleep=async ms=>{if(ms===480)waiting++}
    p.read=()=>{p.videoTime++}
    p.screen.light=()=>1
    p.screen.has=k=>k!=='buy'&&!(closed&&k==='pick')
    p.press=async k=>{assert.equal(k,'Escape');closed=true}
    const label=s=>[[s,.99],[s,.99]]
    p.labels=async regions=>{
      assert.deepEqual(regions[3],[743,339,24,15])
      return selectionLabels(regions,[],[],label('密函：羽蛇之昂扬'),label('10'))
    }
    if(hit)await game.openLetter(info,true)
    else await assert.rejects(game.openLetter(info,true),/目标密函图标/)
    assert.equal(closed,hit)
    assert.deepEqual(clicks,[[1127,654]])
    assert.deepEqual(checkpoints,[])
    assert.equal(info.pendingLetter,false)
  }
})

test('百波选函第三格实测在 830,302，边框随中心偏移一像素，错位白边不能通过',async()=>{
  for(const correct of [true,false]){
    const {game,p,info,clicks,checkpoints}=replay([])
    Object.assign(info,{target:'羽蛇之昂扬',shop:true,level:-1,owned:0,letters:100,balance:11100,spent:900,pendingLetter:false})
    game.options={maxRounds:100,maxClues:1000,execute:true,cluesOnly:true}
    game.letters=async()=>({...info})
    game.rotation=async()=>({stage:info.stage,validUntil:info.validUntil})
    game.configureWaves=async(mode,n)=>assert.equal(n,100)
    game.sameIcon=(x,y,size,limit)=>x===830&&y===302&&size===62&&limit===18
    game.settleLetter=async()=>{}
    game.until=async(test,title)=>{if(!test())throw Error(title)}
    p.read=()=>{p.videoTime++}
    p.screen.light=x=>x===796||x===(correct?862:861)?1:0
    p.screen.has=k=>k!=='buy'
    const label=s=>[[s,.98],[s,.96]]
    p.labels=async regions=>selectionLabels(regions,[],[],label(info.target),label('100'))
    if(correct){
      await game.openLetter(info)
      assert.deepEqual(clicks,[[1127,654],[1030,462]])
      assert.deepEqual(checkpoints,['letter'])
      assert.equal(info.batchSize,100)
    }else{
      await assert.rejects(game.openLetter(info),/选中边框/)
      assert.deepEqual(checkpoints,[])
    }
  }
})

test('狮鹫和审判者标题两行分别核对，缺任一行、错卡或库存不符都不能出战',async()=>{
  for(const [name,lines] of [['狮鹫之虚无·燎原',['pickGriffinVoid','pickWildfire']],
    ['狮鹫之天光·极昼',['pickGriffinSky','pickPolarDay']],
    ['审判者之虚妄献祭',['pickJudgeVanity','pickSacrifice']]])
  for(const missing of ['',...lines,'stock','target']){
    const {game,p,info,checkpoints}=replay([])
    Object.assign(info,{pendingLetter:false,target:missing==='target'?'狮鹫之虚无·昂扬':name,shop:true})
    game.options={maxRounds:1,execute:true}
    game.letters=async()=>({...info})
    game.rotation=async()=>({stage:info.stage,validUntil:info.validUntil})
    game.configureWaves=async()=>{}
    game.sameIcon=x=>x===681
    game.settleLetter=async()=>{}
    p.read=()=>{}
    p.screen.light=()=>1
    for(const key of lines){
      const [x,y,w,h,step,data]=marks[key]
      if(key===missing)continue
      assert.equal(step,1)
      const pixels=Buffer.from(data,'base64')
      for(let i=0;i<w*h;i++)p.screen.gray[(y+Math.floor(i/w))*1280+x+i%w]=pixels[i]
    }
    const has=p.screen.has.bind(p.screen)
    p.screen.has=(k,min)=>lines.includes(k)?has(k,min):k!=='buy'
    const pair=v=>[[v,.98],[v,.99]]
    p.labels=async regions=>selectionLabels(regions,pair('密函：狮之虚无'),pair('熔原'),[],pair(missing==='stock'?'4':'3'))
    if(missing)await assert.rejects(game.openLetter(info),/未能核对目标密函/)
    else await game.openLetter(info)
    assert.deepEqual(checkpoints,missing?[]:['letter'])
  }
})

test('无尽密函只见最终结算时按实扣 100 封更新总数，不靠倒计时计费',async()=>{
  const r=replay(['exploring','unknown','exploring',...completed],{after:0})
  Object.assign(r.info,{stage:{mode:'探险'},letters:100,batchSize:100})
  r.game.startWave=async()=>{}
  r.p.screen.has=()=>false
  await r.game.settleLetter(r.info,'探险')
  assert.deepEqual([r.info.rounds,r.p.status.finished,r.info.letters],[100,1,0])
  assert.deepEqual(r.checkpoints,['verified'])
  assert.deepEqual(r.clicks,[[1125,635]])
})

test('密函轮次读整行与数字，各需两次相符，只报告递增轮次，不代替结算',async()=>{
  const {p,game,info,clicks,checkpoints}=replay([])
  const read=game.waveReader('探险',100)
  const labels=(...a)=>a.map(t=>[String(t),.95])
  let now=0,calls=0
  for(const [line,n,wanted] of [['探险 当前轮次：68',68,68],['探险当前轮次：68',68],
    ['探险当前轮次：67',67],['探险当前轮次：69',68],['扼守当前轮次：69',69],
    ['探险当前轮次：101',101],['探险当前轮淡：69',69],['探险当前轮次：69',69,69],
    ['探险当前轮次：100',100,100]]){
    p.labels=async crops=>{
      calls++
      assert.deepEqual(crops,[[22,187,149,24],[128,188,36,21]])
      return [labels(line,line,'探险当前轮淡：69'),labels(n,n,'')]
    }
    assert.equal(await read(now),wanted)
    assert.equal(await read(now+15000),undefined)
    now+=20000
  }
  assert.equal(calls,9)
  assert.equal(p.status.events.length,3)
  assert.match(p.status.events.at(-1),/当前轮次 100\/100/)
  assert.deepEqual([p.status.finished,info.rounds,clicks,checkpoints],[0,0,[],[]])
})

test('苏乙选函多个区域一致时纠正首个错字，同票或库存不符继续等待',async()=>{
  for(const scenario of ['ok','tie','stock']){
    const {game,p,info,checkpoints}=replay([],{asset:true})
    Object.assign(info,{target:'苏乙',shop:true,pendingLetter:false,letters:1})
    game.options={maxRounds:1,execute:true}
    game.letters=async()=>({...info})
    game.rotation=async()=>({stage:info.stage,validUntil:info.validUntil})
    game.configureWaves=async()=>{}
    game.sameIcon=x=>x===681
    game.settleLetter=async()=>{}
    p.read=()=>{}
    p.screen.light=()=>1
    p.screen.has=k=>k!=='buy'
    p.labels=async regions=>{
      const n=scenario==='stock'?'2':'1'
      const labels=selectionLabels(regions,[],[],[['密苏乙',.923],['密苏乙',.948]],[[n,.791],[n,.987]])
      labels[4]=[['密：苏乙',.736],['密：苏乙',.794]]
      labels[5]=[['密函：苏乙',.836],['密函：苏乙',.872]]
      if(scenario!=='tie')labels[6]=[['密函：苏乙',.914],['密函：苏乙',.925]]
      return labels
    }
    if(scenario==='ok')await game.openLetter(info)
    else await assert.rejects(game.openLetter(info),/未能核对目标密函/)
    assert.deepEqual(checkpoints,scenario==='ok'?['letter']:[])
  }
})

test('列表滚动后只核实完整可见格，选函时水印位置变化不提交',async()=>{
  for(const moved of [true,false]){
    const {game,p,info,checkpoints,clicks}=replay([])
    Object.assign(info,{target:'契约者之决断·精炼',letters:100,owned:0,level:-1,shop:true,pendingLetter:false})
    game.options={maxRounds:100,execute:true}
    game.letters=async()=>({...info})
    game.rotation=async()=>({stage:info.stage,validUntil:info.validUntil})
    game.configureWaves=async()=>{}
    game.sameIcon=(x,y)=>x===681&&y===370
    game.settleLetter=async()=>{}
    p.read=()=>{}
    p.screen.light=()=>1
    const [x,,w,h,step,data]=marks.watermark
    const pixels=Buffer.from(data,'base64')
    for(let i=0;i<w*h;i++)p.screen.gray[(303+Math.floor(i/w))*1280+x+i%w]=pixels[Math.floor(i/w/step)*Math.floor(w/step)+Math.floor(i%w/step)]
    const has=p.screen.has.bind(p.screen)
    p.screen.has=k=>k==='watermark'?has(k):k!=='buy'
    const label=t=>[[t,.99],[t,.98]]
    p.labels=async regions=>{
      assert.deepEqual(regions[3],[665,407,32,15])
      if(moved)p.screen.gray.fill(0)
      return selectionLabels(regions,label('密函：契约者之决'),label('断·精炼'),[],label('100'))
    }
    if(moved)await assert.rejects(game.openLetter(info),/已离开密函选择/)
    else await game.openLetter(info)
    assert.deepEqual(checkpoints,moved?[]:['letter'])
    assert.deepEqual(clicks,moved?[[1127,654]]:[[1127,654],[1030,462]])
  }
})
