import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {recordRotations,currentRotations} from '../src/runtime/observations.mjs'
const src=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8')
const api=['src/game/game.js','src/game/mod-plan.js','src/game/mod-game.js','src/game/mod-actions.js','src/game/asset.js','src/game/enhance.js'].map(src).join('\n')
const {ModGame,FarmGame,AssetGame,EnhancementGame,chooseRoute,nextRotation,decide,letterRow,letterSlots,uniqueLetterCandidate}=Function(api+
  '\nreturn {ModGame,FarmGame,AssetGame,EnhancementGame,chooseRoute,nextRotation,decide,letterRow,letterSlots,uniqueLetterCandidate}')()
test('选函按不使用标记定位完整可见行，水印不符或图标冲突不得确认',()=>{
  const row=letterRow({has:()=>true})
  assert.equal(letterSlots(row).length,8)
  assert.deepEqual(letterSlots(row)[0],{x:681,y:302})
  const offset=letterRow({has:()=>false,find:(name,x,y,x1,y1)=>{
    assert.deepEqual([name,x,y,x1,y1],['watermark',587,301,587,304])
    return {y:303}
  }})
  assert.equal(letterSlots(offset).length,9)
  assert.deepEqual(letterSlots(offset)[1],{x:681,y:370})
  assert.equal(letterRow({has:()=>false,find:()=>null}),undefined)
  assert.throws(()=>uniqueLetterCandidate([{x:607,y:370},{x:681,y:370}]),/不唯一/)
  assert.deepEqual(uniqueLetterCandidate([{x:681,y:370}]),{x:681,y:370})
})
const mod={mode:'mod',target:'羽蛇之昂扬',execute:true,maxRounds:4,maxClues:20,refill:true}
const role={mode:'asset',kind:'角色',target:'贝蕾妮卡',refill:true,maxClues:10,maxRounds:1,execute:true}
const weapon={...role,kind:'武器',target:'万古的诀别'}
const none=['避险','驱逐','追缉']
const defense=['驱逐','追缉','扼守/无尽']
const list=rows=>({validUntil:nextRotation(),rows})
const blocked=()=>({...list(none),stage:null,shop:true,level:-1,owned:0,letters:4,rounds:0,spent:0,balance:100})

test('暂避探险时优先其他类别的扼守，均无其他玩法才找金羽翼，过期不再跳过',()=>{
  const explore=list(['避险','探险/无尽','驱逐'])
  const skip={...mod,skipExploreUntil:explore.validUntil}
  const routes=[skip,{...role,skipExploreUntil:explore.validUntil}]
  assert.deepEqual(chooseRoute(routes,{魔之楔:explore,角色:list(defense)}),{action:'letter',index:1})
  assert.equal(chooseRoute(routes,{魔之楔:explore,角色:explore}).action,'wing')
  assert.equal(decide({...blocked(),...explore},skip),'wing')
  assert.equal(chooseRoute([{...skip,skipExploreUntil:explore.validUntil-3600000}],{魔之楔:explore}).action,'letter')
})

test('计划仅展示同一角色当前小时的轮换，过期或未读清不会冒充已核实',t=>{
  const dir=mkdtempSync(join(tmpdir(),'dna-hour-'))
  t.after(()=>rmSync(dir,{force:true,recursive:true}))
  const validUntil=nextRotation(), now=validUntil-1000
  const char=role.target
  const rotation={魔之楔:{validUntil,rows:none},角色:{validUntil,rows:['','追缉','驱离']}}
  recordRotations(char,rotation,{kind:'魔之楔',target:mod.target,action:'wing',validUntil},dir,now)
  assert.deepEqual(currentRotations(char,dir,now).lists.魔之楔,none)
  assert.equal(currentRotations(char,dir,now).lists.角色[0],null)
  recordRotations(char,{魔之楔:list(none)},{kind:'魔之楔',target:mod.target,action:'wing',validUntil},dir,now+500)
  assert.equal(currentRotations(char,dir,now+500).lists.角色[1],'追缉')
  assert.equal(currentRotations(char,dir,now+500).checkedByKind.角色,new Date(now).toISOString())
  assert.equal(currentRotations('另一个角色',dir,now),undefined)
  assert.equal(currentRotations(char,dir,validUntil),undefined)
  const next=validUntil+3600000
  recordRotations(char,{魔之楔:{rows:defense,validUntil:next}},
    {kind:'魔之楔',target:mod.target,action:'letter',validUntil:next},dir,validUntil)
  assert.equal(currentRotations(char,dir,validUntil).lists.角色,undefined)
})

test('金羽翼没有前导星号，截掉首字后只接受重新读出的完整标题',async()=>{
  const target='海妖之羽翼·鼓舞·盛怒'
  const pair=x=>[[x,.99],[x,.98]]
  const g=new ModGame({labels:async regions=>{
    assert.deepEqual(regions[0].slice(0,2),[745,225])
    return [pair(target)]
  }})
  assert.equal(await g.rewardName(pair(target.slice(1)),target,750,225),target.replaceAll('·',''))
  g.p.labels=async()=>[pair(target.slice(1))]
  assert.notEqual(await g.rewardName(pair(target.slice(1)),target,750,225),target.replaceAll('·',''))
})

test('只读备选金羽翼时查满级和来源，停在出战前，不调整单轮设置',async()=>{
  const clicks=[], pair=x=>[[x,.99],[x,.99]]
  let target
  const p={log:()=>{},read:()=>'扼守',mouse:async(x,y)=>clicks.push([x,y]),screen:{has:()=>true},
    labels:async()=>[pair('Lv.75'),pair(target)]}
  const g=new FarmGame(p)
  g.options={...mod,execute:false}
  g.letters=async name=>{target=name;return {shop:true,element:'暗'}}
  g.details=async()=>({level:target.endsWith('盛怒')?10:3})
  g.configureWaves=()=>assert.fail('不得修改设置')
  const info=blocked()
  assert.equal(await g.wing(info),true)
  assert.equal(info.wing.target,'海妖之羽翼·鼓舞·追袭')
  assert.equal(info.wing.level,3)
  assert.equal(info.wing.presetVerified,true)
  assert.equal(info.pendingRefill,undefined)
  assert.deepEqual(clicks,[[1029,245],[967,523]])
})

test('先读全部三行再预览目标，默认行配队不同仍能核对第三行，不调整配队',async()=>{
  for(const execute of [true,false])for(const preset of [true,false]){
    const clicks=[]
    const screen={has:k=>k!=='preset'||clicks.length===2&&preset,screen:()=>clicks.length===2?'扼守':'驱逐'}
    const p={screen,read:screen.screen,mouse:async(x,y)=>clicks.push([x,y]),sleep:async()=>{},
      labels:async()=>defense.map(x=>[[x,.99],[x,.99]])}
    const g=new ModGame(p)
    g.options={execute}
    if(execute&&!preset)await assert.rejects(g.rotation(),/配队/)
    else{
      const r=await g.rotation()
      assert.equal(r.presetVerified,preset)
      assert.deepEqual(r.stage,{mode:'扼守',index:2})
    }
    assert.deepEqual(clicks,[[1128,577],[98,261]])
  }
})

test('属性行误读成说明时只重定位一次，同页复核全名、持有数和属性',async()=>{
  const target='契约者之炽灼·昂扬'
  const pair=x=>[[x,.99],[x,.99]]
  for(const result of ['暗','火','错行','异名','变数','无属性','弹窗关闭']){
    let frame=0
    const screen={find:key=>frame && result==='弹窗关闭'?null:
      {x:752,y:(key==='typeLabel'?411:270)+frame*18}}
    const p={screen,read:()=>{frame++},sleep:async()=>{},labels:async regions=>{
      if(regions.length===2){
        assert.equal(result,'异名')
        return regions.map(()=>pair('契约者之炽灼·决断'))
      }
      assert.equal(regions[0][1],411+frame*18)
      assert.equal(regions[2][1],271+frame*18)
      const type=!frame||result==='错行'?'复装备多个。':result==='无属性'?'适用类型：角色':
        '适用类型：角色，'+(result==='火'?'火':'暗')+'属性'
      return [pair(type),pair(frame&&result==='异名'?'契约者之炽灼·决断':target),
        pair(frame&&result==='变数'?'持有数：11':'持有数：10')]
    }}
    const g=new ModGame(p)
    const details=g.rewardDetails(target,'暗')
    if(['暗','火'].includes(result)){
      assert.deepEqual(await details,{attr:result,category:'角色',owned:10})
    }else await assert.rejects(details,{'错行':/未确认适用属性/,'异名':/全名未核实/,
      '变数':/持有数未核实/,'无属性':/未确认适用属性/,'弹窗关闭':/适用类型/}[result])
    assert.equal(frame,1)
  }
})

test('云端搜索框已有新文字但仍显示旧密函时仅重筛一次，详情全名和属性仍须匹配',async()=>{
  const target='海妖之羽翼·鼓舞·盛怒'
  const pair=x=>[[x,.99],[x,.99]]
  for(const updated of [true,false]){
    const searches=[],clicks=[]
    const screen={has:()=>true,count:()=>1000,find:()=>({x:752,y:302}),light:()=>0}
    const p={screen,read:()=>'menu',sleep:async()=>{},log:()=>{},press:async()=>{},
      mouse:async(x,y)=>clicks.push([x,y]),search:async(x,y,v)=>searches.push(v),
      labels:async regions=>regions.length===3?
        [pair('角色 暗属性'),pair(target),pair('持有数：5')]:
        [pair(searches.length===2&&updated?target:'契约者之炽灼·决断'),pair('未持有')]}
    const g=new ModGame(p)
    g.icon=()=>null
    if(updated)assert.equal((await g.letters(target,'暗')).owned,5)
    else await assert.rejects(g.letters(target,'暗'),/全名不匹配/)
    assert.deepEqual(searches,[target,'鼓舞·盛怒'])
    assert.equal(clicks.some(([x,y])=>x===1029&&y===245),updated)
  }
})

test('持有明细分别读取 +0 和 +8，重复的等级行不可用于升级',async()=>{
  for(const second of ['+8','+0','+10']){
    const screen={has:()=>true,find:()=>({x:675,y:250}),light:(x,y)=>y<=325?1:0}
    const game=new ModGame({screen,read:()=>{},mouse:async()=>{},sleep:async()=>{},press:async()=>{},
      labels:async regions=>{
        if(regions[0][2]===8)return [[['0',.97],['0',.98]],[['+0',.97],['+0',.98]]]
        assert.deepEqual(regions,[[680,282,40,25],[680,322,40,25]])
        return ['古',second].map(v=>[[v,.99],[v,.99]])
      }})
    game.icon=()=>null
    game.quote=async()=>({unit:10,balance:200})
    const request=game.details({shop:true,owned:9})
    if(second==='+0')await assert.rejects(request,/等级未读清/)
    else assert.equal((await request).level,Number(second))
  }
})

test('跨整点后即使其他数据未变也不花线索，不会带着过期的选择转去刷羽翼',async()=>{
  const g=new EnhancementGame({})
  g.options={...mod,rotationUntil:nextRotation()-3600000}
  const i=blocked()
  g.wing=()=>assert.fail('应重查轮换')
  await g.farm(i)
  assert.equal(i.outcome,'rotation')
  const old={...blocked(),letters:0,stage:{mode:'探险'},validUntil:0}
  g.p={read:()=>{},mouse:async(x,y)=>{assert.equal(x,1178);assert.equal(y,533)},sleep:async()=>{}}
  g.s={has:()=>true}
  g.icon=()=>null
  g.quote=async()=>({balance:100,letters:0})
  await assert.rejects(g.details(old,true),/轮换/)
  assert.equal(old.pendingPurchase,undefined)
})

test('三类轮换各自独立，按计划顺序双向切换，跳过无缺口的类别',()=>{
  const lists={魔之楔:list(none),角色:list(['追缉','扼守/无尽','驱离']),武器:list(defense)}
  assert.deepEqual(chooseRoute([mod,role,weapon],lists),{index:1,action:'letter'})
  assert.deepEqual(chooseRoute([mod,weapon,role],lists),{index:1,action:'letter'})
  assert.deepEqual(chooseRoute([mod],lists),{index:0,action:'wing'})
  assert.equal(chooseRoute([{...mod,refill:false}],lists).action,'rotation')
  for(const k of ['角色','武器'])lists[k]=list(none)
  lists.魔之楔=list(defense)
  assert.deepEqual(chooseRoute([weapon,role,mod],lists),{index:2,action:'letter'})
  lists.魔之楔=list(['驱逐','','追缉'])
  assert.throws(()=>chooseRoute([role,mod],lists),/未读清/)
  lists.魔之楔={...list(defense),validUntil:Date.now()-1}
  assert.throws(()=>chooseRoute([mod],lists),/整点/)
})

test('确认三个玩法都不合适才补线索，跨整点、未授权、额度用完都不会补刷',()=>{
  const i=blocked()
  assert.equal(decide(i,mod),'wing')
  for(const d of [{validUntil:0},{rows:['驱逐','追缉','']},{rows:['追缉']},{rows:defense}])
    assert.equal(decide({...i,...d},mod),'rotation')
  assert.equal(decide(i,{...mod,execute:false}),'inspect')
  assert.equal(decide({...i,rounds:4},mod),'limit')
  assert.equal(decide(i,{...mod,refill:false}),'rotation')
})

test('三类都能使用金羽翼作后备，核实单场到账并停止，不花线索、不用密函、不升级',async()=>{
  for(const options of [mod,role,weapon])for(const gain of [10,0]){
    const i={...blocked(),kind:options.kind}
    const checkpoints=[]
    const game=options.kind?new AssetGame({}):new EnhancementGame({})
    game.p={log:()=>{},checkpoint:async k=>checkpoints.push(k)}
    game.options=options
    const wing=FarmGame.prototype.wing
    FarmGame.prototype.wing=async function(info){
      assert.ok(!(this instanceof AssetGame))
      info.pendingRefill=true
      await this.p.checkpoint('refill')
      return true
    }
    game.letters=async()=>({...i})
    game.offer=async()=>({balance:i.balance+gain})
    game.inspect=async()=>{i.balance+=gain}
    try{
      const run=()=>options.kind?game.refillOnce(i):game.farm(i)
      if(!gain){
        await assert.rejects(run(),/线索/)
        assert.equal(i.pendingRefill,true)
        assert.equal(i.rounds,0)
        continue
      }
      await run()
      assert.deepEqual(checkpoints,['refill','verified'])
      assert.equal(i.outcome,'refilled')
      assert.equal(i.balance,110)
      assert.equal(i.letters,4)
      assert.equal(i.rounds,1)
      assert.equal(i.refillRounds,1)
      assert.equal(i.spent,0)
    }finally{FarmGame.prototype.wing=wing}
  }
})

test('奖励弹窗重读紧裁全名，漏字、错字和仅一次正确读数仍不通过',async()=>{
  const pair=x=>[[x,.95],[x,.98]]
  for(const [target,bad] of [['审判者之虚妄献祭','审判者之虚妄献察'],['狮鹫之虚无·燎原','狮之虚无·燎原']]){
    const normalized=target.replace('·','')
    const g=new ModGame({labels:async regions=>{
      assert.deepEqual(regions,[[745,225,163,25],[745,228,143,19]])
      return [pair(bad),pair(target)]
    }})
    assert.equal(await g.rewardName(pair(bad),target,750,225),normalized)
    g.p.labels=async()=>[pair(bad),[[bad,.99],[target,.98]]]
    assert.notEqual(await g.rewardName(pair(bad),target,750,225),normalized)
  }
})

test('金羽翼未设准时仅按重新核对的较小批次登记，不明确或配队变化都不提交',async()=>{
  for(const actual of [99,2,null,'配队','仍为99']){
    const info={...blocked(),refillReason:'rotation'}, intents=[], battles=[], settings=[]
    let title,extra=actual
    const pair=x=>[[x,.98],[x,.99]]
    const p={read:()=>'扼守',log(){},mouse:async()=>{},labels:async()=>[pair('Lv.75'),pair(title)],
      screen:{has:()=>true,repeats:()=>extra,screen:()=>'bonus'},
      checkpoint:async kind=>intents.push([kind,info.batchSize]),wait:async()=>{}}
    const g=new FarmGame(p)
    g.options={...mod,maxRounds:10}
    g.letters=async name=>{title=name;return {shop:true,element:'暗'}}
    g.details=async()=>({level:3})
    g.configureWaves=async(mode,n)=>{
      settings.push(n)
      if(actual==='配队')throw Error('自动轮次设置时关卡或配队变化')
      if(settings.length===1||actual==='仍为99'){
        if(actual==='仍为99')extra=99
        throw Object.assign(Error('未出战'),{code:'WAVE_COUNT'})
      }
      extra=n-1
    }
    g.noBoost=async()=>{}
    g.finishOne=async(mode,n)=>battles.push(n)
    if(actual===99||actual===2){
      const n=actual===2?3:1
      assert.ok(await g.wing(info))
      assert.deepEqual(settings,[10,n])
      assert.deepEqual(intents,[['refill',n]])
      assert.deepEqual(battles,[n])
    }else{
      await assert.rejects(g.wing(info),/配队变化|未出战/)
      assert.deepEqual(intents,[])
      assert.deepEqual(battles,[])
    }
  }
})

test('苏乙持有数漏掉单个 4 时，重核短标题、紧裁剪与独立数字，冲突不通过',async()=>{
  const pair=s=>[[s,.99],[s,.98]]
  for(const [title,n] of [['苏乙','4'],['苏乙','1'],['其他','4']]){
    let labels=0
    const p={screen:{has:()=>true,find:()=>({x:745,y:200})},sleep:async()=>{},read(){},mouse:async()=>{},
      search:async()=>{},press:async()=>{},labels:async boxes=>{
        if(++labels===1)return [pair('密函：苏乙'),pair('持有数：')]
        assert.deepEqual(boxes,[[916,116,93,23],[917,139,74,19],[960,141,32,15]])
        return [pair('密函：'+title),pair('持有数：4'),pair(n)]
      }}
    const game=new AssetGame(p)
    game.options={kind:'角色'}
    game.menu=game.until=async()=>{}
    game.icon=()=>null
    game.readReward=async()=>({reward:'思绪片段苏乙',count:26})
    if(title==='苏乙'&&n==='4')assert.equal((await game.letters('苏乙')).letters,4)
    else await assert.rejects(game.letters('苏乙'),/密函持有数/)
  }
})

test('百封持有数掉首位或末位误读时复查同一标题和两种库存区域，不能把 00 当成零',async()=>{
  const pair=s=>[[s,.99],[s,.99]]
  const target='狮鹫之虚无·燎原',ambiguous=[['持有数：100',.91],['持有数：00',.83],['持有数：10g',.86]]
  const g=new ModGame({labels:async regions=>{
    assert.deepEqual(regions,[[916,116,279,23],[917,139,74,19],[960,141,32,15]])
    return [pair('密函：'+target),pair('持有数：100'),pair('100')]
  }})
  assert.equal(await g.letterStock(ambiguous,target),100)
  assert.equal(await g.letterStock(pair('持有数：00'),target),100)
  assert.equal(await g.letterStock(pair('未持有'),target),0)
  assert.equal(await g.letterStock(pair('持有数：37'),target),37)
  for(const [name,digits] of [[target,'10'],['羽蛇之昂扬','100']]){
    g.p.labels=async()=>[pair(name),pair('持有数：100'),pair(digits)]
    await assert.rejects(g.letterStock(ambiguous,target),/密函持有数/)
  }
})

test('本小时暂避单场退出过的驱离，可选扼守和探险，过期后驱离恢复',()=>{
  const skip={...mod,skipDriveUntil:nextRotation()}
  const drive=list(['驱离','避险','拆解'])
  for(const alternative of ['探险/无尽','扼守']){
    const rows={魔之楔:drive,角色:list(['追缉','驱离',alternative])}
    assert.equal(chooseRoute([skip,{...role,skipDriveUntil:skip.skipDriveUntil}],rows).index,1)
    assert.equal(chooseRoute([{...skip,skipDriveUntil:skip.skipDriveUntil-3600000}],rows).index,0)
  }
  assert.equal(chooseRoute([skip],{魔之楔:drive}).action,'wing')
  assert.equal(decide({...blocked(),...drive},skip),'wing')
})

test('扼守两次卡墙后先查其他类别密函，再找金羽翼，整点恢复扼守',()=>{
  const row=list(defense)
  const routes=[mod,role].map(r=>({...r,skipGuardUntil:row.validUntil}))
  const options={魔之楔:row,角色:list(['驱逐','探险/无尽','追缉'])}
  assert.deepEqual(chooseRoute(routes,options),{index:1,action:'letter'})
  assert.equal(chooseRoute(routes,{...options,角色:row}).action,'wing')
  assert.equal(decide({...blocked(),...row},routes[0]),'wing')
  assert.equal(chooseRoute([{...routes[0],skipGuardUntil:row.validUntil-3600000}],options).index,0)
})

test('金羽翼十波低于预估时重读余额，不能重打、吞掉缺波或接受变化的库存',async()=>{
  for(const mode of ['ok','changed','inventory','short','zero']){
    const info={...blocked(),target:mod.target,unit:10,letters:1,level:0,owned:7,balance:5000}
    const events=[]
    const g=new EnhancementGame({status:{finished:3},log:()=>{},checkpoint:async k=>events.push(k)})
    g.options={...mod,maxRounds:100}
    g.wing=async i=>{
      events.push('wing')
      i.batchSize=10
      i.pendingRefill=true
      g.p.status.finished+=mode==='short'?9:10
      return true
    }
    g.inspect=async()=>{
      const second=events.includes('read')
      events.push('read')
      info.balance=mode==='zero'?5000:second&&mode==='changed'?5099:5098
      if(second&&mode==='inventory')info.letters++
    }
    if(mode==='ok'||mode==='zero'){
      await g.refillOnce(info)
      assert.deepEqual(events,['wing','read','read','verified'])
      assert.deepEqual([info.outcome,info.balance,info.rounds,info.refillRounds],['refilled',mode==='zero'?5000:5098,10,10])
    }else{
      await assert.rejects(g.refillOnce(info),/线索增量未核实/)
      assert.equal(info.pendingRefill,true)
      assert.deepEqual([info.rounds,events.filter(x=>x==='wing').length,events.includes('verified')],[0,1,false])
    }
  }
})

test('毕业百封跨点实扣 99 交回总账，不把余下 1 场带入新轮换，普通单项保留原额度',async()=>{
  for(const cluesOnly of [true,false]){
    const actions=[]
    const g=new EnhancementGame({checkpoint:async k=>actions.push(k)})
    g.options={...mod,maxRounds:100,maxClues:1000,cluesOnly,rotationUntil:nextRotation()}
    const info={...blocked(),stage:{mode:'扼守'},target:mod.target,letters:100}
    g.openLetter=async i=>{
      actions.push('open')
      g.options.rotationUntil-=3600000
      Object.assign(i,{letters:1,rounds:99,owned:4})
    }
    g.details=async(i,buy)=>{
      assert.equal(buy,undefined)
      actions.push('details')
      return {balance:8000,unit:10,level:0}
    }
    await g.farm(info)
    assert.deepEqual(actions,cluesOnly?['open','details','verified']:['open'])
    assert.deepEqual([info.outcome,info.rounds,info.letters],[cluesOnly?'farmed':'rotation',99,1])
  }
})

test('彩色标题与二值图分别表决，保留狮鹫全名、属性和两票要求',async()=>{
  const name='狮鹫之虚无·燎原',wrong='狮篮之虚无·燎原',otherName='狮鹫之虚无·昂扬'
  const g=new ModGame({})
  const line=[['狮之虚无·燎原',.94],[name,.89],['狮之虚无·燎原',.99]]
  const mask=[[wrong,.91],[name,.91],[wrong,.93]]
  const normalized=name.replace('·','')
  for(const color of [[[name,.92],[otherName,.9],[name,.94]],[[name,.92],[name,.5],[wrong,.96]],
      [[otherName,.91],[otherName,.98],[name,.98]],[]]){
    g.p.labels=async()=>[line,[...mask,...color]]
    const title=await g.rewardName([['鹫之虚无·燎原',.9]],name,750,225)
    assert.equal(title===normalized,color[2]?.[0]===name&&color[0]?.[0]===name)
  }
})

test('角色密函补刷完成一场后净增 2 或 0，复读相符就记账，不再点击出战',async()=>{
  for(const gain of [2,0]){
    const i={...blocked(),kind:'角色',unit:10,balance:4000,letters:1}
    const events=[]
    const g=new AssetGame({status:{finished:0},log:()=>{},checkpoint:async k=>events.push(k)})
    g.options=role
    const wing=FarmGame.prototype.wing
    FarmGame.prototype.wing=async function(info){
      events.push('wing')
      info.pendingRefill=true
      this.p.status.finished++
      return true
    }
    g.letters=async()=>({...i})
    g.offer=async()=>{events.push('read');return {balance:4000+gain}}
    try{
      await g.refillOnce(i)
      assert.deepEqual(events,['wing','read','read','verified'])
      assert.deepEqual([i.balance,i.rounds,i.refillRounds,i.pendingRefill],[4000+gain,1,1,undefined])
    }finally{FarmGame.prototype.wing=wing}
  }
})
