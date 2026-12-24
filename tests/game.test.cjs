// Offline checks. No browser or account access.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const src = name => fs.readFileSync(path.join(__dirname,'..', name), 'utf8')
const { Game, GameScreen, Player, optionsFor } = Function(
  ['src/game/vision.js', 'src/game/controls.js', 'src/game/game.js'].map(src).join('\n') +
  '\nreturn { Game, GameScreen, Player, optionsFor }')()

function player() {
  return {
    status: { finished: 0 },
    screen: {},
    log() {},
    sleep: async () => {},
    press: async () => {},
    wait: async states => states[0]
  }
}

test('只有指定委托才接受多波，日常不能传入 99', () => {
  assert.equal(optionsFor({mode:'daily'}).waves, 1)
  assert.equal(optionsFor({mode:'探险', waves:99}).waves, 99)
  for (const request of [{mode:'daily', waves:99}, {mode:'驱逐'}, {mode:'扼守', waves:0},
    {mode:'探险', waves:100}, {mode:'驱离', waves:1.5}, {mode:'toString'}])
    assert.throws(() => optionsFor(request))
})

test('已领取 200 点档时不再选关', async () => {
  const p = player()
  p.wait = async () => 'daily'
  p.read = () => 'daily'
  p.screen.dailyState = () => ({complete:true})
  await new Game(p).daily()
  assert.equal(p.status.finished, 0)
  assert.equal(p.status.dailyComplete, true)
})

test('先领任务积分，再领阶段奖励，最后核对', async () => {
  const p = player()
  const calls = []
  const readings = [{claim:true}, {available:[234,438]}, {complete:true}, {complete:true}]
  p.wait = async () => 'daily'
  p.read = () => 'daily'
  p.screen.dailyState = () => readings.shift()
  p.mouse = async (...pos) => calls.push(pos)
  await new Game(p).daily()
  assert.deepEqual(calls, [[735,587], [234,438]])
  assert.equal(readings.length, 0)
})

test('从零、部分完成和无法确认的日常都受三场上限约束', async () => {
  for (const [left, wanted, success] of [[[3,0],[3],true], [[1,0],[1],true], [[1,3,1],[1,2],false]]) {
    const p = player()
    const game = new Game(p)
    const history = []
    game.journal = async () => left.shift()
    game.driveOff = async n => { history.push(n); p.status.finished += n }
    if (success) await game.daily()
    else await assert.rejects(() => game.daily(), /上限/)
    assert.deepEqual(history, wanted)
    assert.equal(!!p.status.dailyComplete, success)
  }
})

test('三次驱离使用首场加两次自动轮次，需要三次独立进场及结算', async () => {
  const p = player()
  const game = new Game(p)
  const calls = []
  game.select = async (...args) => calls.push(args)
  game.exit = async () => calls.push('exit')
  p.press = async key => assert.fail('驱离进场后不应按键 ' + key)
  p.wait = async states => { if (states[0] !== 'nextBonus') calls.push(states[0]) }
  p.screen.has = () => p.status.finished < 2
  await game.driveOff(3)
  assert.deepEqual(calls, [['驱离',2], ...Array(3).fill(['banishing','result','result']).flat(),'exit'])
  assert.equal(p.status.finished, 3)
  await assert.rejects(() => game.driveOff(100), /限/)
})

test('机关交互、连线界面、制作血清按顺序识别，只有连线界面才使用第二次 F', async () => {
  for (const puzzle of [true, false]) {
    const p = player()
    const keys = []
    const states = puzzle ? ['exploreStart','puzzle','puzzle','puzzle','exploring'] : ['exploreStart','exploring','exploring']
    p.screen.interact = true
    p.wait = async allowed => {
      const state = states.shift()
      p.videoTime=10-states.length
      assert.ok(allowed.includes(state))
      return state
    }
    p.press = async key => keys.push(key)
    await new Game(p).explore()
    assert.deepEqual(keys, puzzle ? ['f','f'] : ['f'])
  }
})

test('快速破解先等提示稳定，长按生效不补点，只对持续可见的新帧点一次同一按钮',async()=>{
  for(const scenario of ['late','missed','transition','frozen','stuck']) {
    const p=player()
    const keys=[]
    p.videoTime=0
    p.wait=async states=>{
      if(scenario!=='frozen')p.videoTime++
      if(scenario==='transition'&&p.videoTime===2||scenario==='late'&&keys.length||
         scenario==='missed'&&keys.length===2)return 'exploring'
      if(!states.includes('puzzle'))throw Error('未等到 exploring，当前为 puzzle')
      return 'puzzle'
    }
    p.press=async(key,ms)=>keys.push([key,ms])
    p.mouse=async(x,y)=>keys.push([x,y])
    const run=new Game(p).explore()
    if(scenario==='frozen')await assert.rejects(run,/画面未更新/)
    else if(scenario==='stuck')await assert.rejects(run,/puzzle/)
    else await run
    const count={frozen:0,transition:0,late:1,missed:2,stuck:2}[scenario]
    assert.deepEqual(keys,[['f',2000],[1091,624]].slice(0,count))
    assert.equal(p.status.navigation.quickAttempts??0,count)
  }
})

test('扼守和探险在机关启动后只按一次 Q，重新进本再次按 Q', async () => {
  for (const [mode, start, active] of [['扼守','defenseStart','defending'], ['探险','exploreStart','exploring']]) {
    const p = player()
    const game = new Game(p)
    const actions = []
    let state
    game.enter = async () => { state = start }
    game.exit = async () => {}
    p.screen.marker = () => null
    p.screen.interact = true
    p.wait = async allowed => {
      p.videoTime=(p.videoTime??0)+1
      if (allowed.length === 1 && allowed[0] === 'vote') state = 'vote'
      assert.ok(allowed.includes(state))
      return state
    }
    p.press = async key => {
      actions.push([state,key])
      if (key === 'f') state = state === 'puzzle' ? active : mode === '探险' ? 'puzzle' : active
    }
    p.read = () => state
    p.mouse = async () => { state='result' }
    for (let i=0; i<2; i++) await game.finishEndless(mode,1)
    const run = [[start,'f']]
    if (mode === '探险') run.push(['puzzle','f'])
    run.push([active,'q'])
    assert.deepEqual(actions, [...run, ...run])
  }
})

test('连续 99 波设置 98 次追加，只按一次 Q，游戏自动续波，最终结算才记账', async () => {
  const p=player(),game=new Game(p),keys=[],frames=[],checkpoints=[]
  let screen,enters=0
  for(let i=1;i<99;i++)frames.push('auto','auto','defending','defending')
  frames.push('result')
  p.press=async key=>keys.push(key)
  p.read=()=>screen=frames.shift()??assert.fail('超出已录制的帧')
  p.wait=async states=>states[0]
  p.mouse=async()=>assert.fail('不能点中间继续或重选手册')
  p.screen.has=key=>screen==='auto'&&['autoAgain','autoNext'].includes(key)
  p.checkpoint=async k=>checkpoints.push([k,p.status.finished])
  game.select=async(mode,n)=>assert.deepEqual([mode,n],['扼守',98])
  game.enter=async()=>{enters++}
  game.defend=async()=>{}
  game.exit=async()=>{assert.equal(screen,'result')}
  await game.endless('扼守',99)
  assert.equal(enters,1)
  assert.deepEqual(keys,['q'])
  assert.deepEqual(checkpoints,[['wave',99]])
})

test('未确认无加成时绝不点击最终挑战按钮', async () => {
  const p = player()
  let screen = 'commissions'
  p.videoTime=0
  p.read = () => {p.videoTime++;return screen}
  p.screen = { card:()=>({x:620,y:429}), has:key=>key!=='auto', selected:()=>true,
    repeats:()=>0, find:()=>true, free:()=>false }
  p.mouse = async x => {
    if (x === 620) screen = '探险'
    else if (x === 1128) screen = 'bonus'
    else assert.equal(x,432)
  }
  await assert.rejects(() => new Game(p).select('探险',0), /未确认不使用加成/)
})

test('中断移动后释放所有方向键', async () => {
  const p = Object.create(Player.prototype)
  const released = []
  p.video = {focus() {}}
  p.held = new Set()
  p.check = () => {}
  p.key = (k,down) => {
    if (down) p.held.add(k)
    else { p.held.delete(k); released.push(k) }
  }
  p.sleep = async () => { throw new Error('取消') }
  await assert.rejects(() => p.press('wa',2000), /取消/)
  assert.deepEqual(released,['w','a'])
})

test('空白帧不会被误认为已完成、可开本或可破解', () => {
  const screen = new GameScreen(JSON.parse(src('assets/marks.json')))
  screen.read(new Uint8Array(1280*720*4))
  assert.equal(screen.screen(),'unknown')
  assert.equal(screen.dailyState().complete,false)
  assert.equal(screen.interact,false)
  assert.equal(screen.repeats(),null)
  assert.equal(screen.free(),false)
  assert.equal(screen.marker(),null)
  for (const m of ['驱离','探险','扼守']) assert.equal(screen.card(m),null)
})

test('内置轮次读两帧，滑条误差一格时修正，停帧和未核实的设置不出战',async()=>{
  for(const [total,initial] of [[1,15],[2,0],[3,1],[10,0],[99,2]]){
    const p=player(),game=new Game(p),clicks=[]
    let repeats=initial
    p.videoTime=0
    p.read=()=>{p.videoTime++;return '探险'}
    p.screen.has=k=>k==='preset'||k===(repeats?'auto':'autoOff')
    p.screen.repeats=()=>repeats
    p.mouse=async(x,y)=>{
      clicks.push([x,y])
      if(y===511)repeats=23
      else if(y===456)repeats=0
      else if(x===784)repeats=1
      else if(x===1177)repeats++
      else if(x===830)repeats--
      else repeats=Math.round((x-863)*98/281)+1+(total===99?-1:1)
    }
    await game.configureWaves('探险',total)
    assert.equal(repeats,total-1)
    if(total>2)assert.equal(clicks.at(-1)[0],total===10?830:1177)
    p.read=()=> '探险'
    await assert.rejects(game.configureWaves('探险',total),/未出战/)
    p.read=()=>{p.videoTime++;return '探险'}
    p.mouse=async()=>{}
    await assert.rejects(game.configureWaves('探险',total===1?5:1),/未出战/)
    p.read=()=> '扼守'
    await assert.rejects(game.configureWaves('探险',total),/配队变化/)
  }
})

test('手动指定的多场驱离只设置一次，日常三场上限独立',async()=>{
  const game=new Game(player()),entries=[]
  game.openJournal=async()=>{}
  game.select=async(m,r)=>entries.push([m,r])
  game.finishDrive=async n=>{game.p.status.finished+=n}
  await game.run({mode:'驱离',waves:12})
  assert.deepEqual(entries,[['驱离',11]])
  assert.equal(game.p.status.finished,12)
})

test('末波撤离后短暂返回 HUD 不增加波数，未见最终结算不记完成',async()=>{
  for(const settle of [false,true]){
    let t=0
    const {Game:Controller}=Function('Date',src('src/game/game.js')+'\nreturn {Game}')({now:()=>t})
    const p=player(),g=new Controller(p),votes=[]
    const states=['exploring','auto','exploring','auto','exploring','vote','vote','vote','vote','vote','exploring',settle?'result':'断线']
    let state
    p.read=()=>{state=states.shift();if(!state||state==='断线')throw Error('失去画面');return state}
    p.sleep=async ms=>{t+=ms}
    p.screen.has=()=>state==='auto'
    p.mouse=async(...args)=>votes.push(args)
    g.exit=async()=>{}
    const r=g.waitAutoEnd('探险',3)
    if(settle)await r
    else await assert.rejects(r,/失去画面/)
    assert.equal(p.status.finished,settle?3:0)
    assert.deepEqual(votes,[[430,493]])
  }
})

test('金羽翼预设追加 99 或点滑条后卡在 99，归到 1 再逐格核对到 9',async()=>{
  for(const initial of [99,23]){
    const p=player(),g=new Game(p),clicks=[]
    let extra=initial
    p.videoTime=0
    p.read=()=>{p.videoTime++;return '扼守'}
    p.screen.has=k=>k==='preset'||k==='auto'
    p.screen.repeats=()=>extra
    p.mouse=async x=>{
      clicks.push(x)
      if(x===784)extra=1
      else if(x===1177)extra++
      else extra=99
    }
    await g.configureWaves('扼守',10)
    assert.equal(extra,9)
    assert.deepEqual(clicks,[...(initial===99?[]:[886]),784,...Array(8).fill(1177)])
    extra=99
    p.mouse=async()=>{}
    await assert.rejects(g.configureWaves('扼守',10),{code:'WAVE_COUNT',message:'无法核实自动轮次，目标追加 9 次，读到 99，未出战'})
  }
})

test('滑条卡在 99 时，30 场从最小值逐格加到 29，较大批次从最大值递减',async()=>{
  for(const [total,initial] of [[30,99],[30,8],[51,99],[52,7],[91,99]]){
    const p=player(),g=new Game(p),clicks=[]
    let extra=initial
    p.videoTime=0
    p.read=()=>{p.videoTime++;return '驱离'}
    p.screen.has=k=>k==='preset'||k==='auto'
    p.screen.repeats=()=>extra
    p.mouse=async x=>{
      clicks.push(x)
      if(x===784)extra=1
      else if(x===1177)extra++
      else if(x===830)extra--
      else extra=99
    }
    await g.configureWaves('驱离',total)
    assert.equal(extra,total-1)
    assert.deepEqual(clicks.slice(1),total<=51?[784,...Array(total-2).fill(1177)]:Array(100-total).fill(830))
  }
})

test('30 场轮次纠偏中回到最小值失败、跳格或配队变化都不能继续点击',async()=>{
  for(const failure of ['卡住','跳格','配队']){
    const p=player(),g=new Game(p),clicks=[]
    let extra=99
    p.videoTime=0
    p.read=()=>{p.videoTime++;return '驱离'}
    p.screen.has=k=>k==='auto'||k==='preset'&&(failure!=='配队'||clicks.length<3)
    p.screen.repeats=()=>extra
    p.mouse=async x=>{
      clicks.push(x)
      if(x===784&&failure!=='卡住')extra=1
      if(x===1177)extra+=failure==='跳格'?2:1
    }
    await assert.rejects(g.configureWaves('驱离',30),failure==='配队'?/配队变化/:/目标追加 29 次.*未出战/)
    assert.deepEqual(clicks,failure==='卡住'?[943,784]:[943,784,1177])
  }
})

test('首场加 99 次，明确点最大值并读回两帧，仍停在 98 时拒绝',async()=>{
  const p=player(),game=new Game(p),clicks=[]
  let extra=9
  p.videoTime=0
  p.read=()=>{p.videoTime++;return '驱离'}
  p.screen.has=k=>k==='preset'||k==='auto'
  p.screen.repeats=()=>extra
  p.mouse=async(x,y)=>{clicks.push([x,y]);extra=99}
  await game.configureWaves('驱离',100)
  assert.deepEqual(clicks,[[1211,500]])
  extra=98
  p.mouse=async()=>{}
  await assert.rejects(game.configureWaves('驱离',100),/目标追加 99 次，读到 98/)
  await assert.rejects(game.configureWaves('驱离',101),/超出范围/)
})

test('驱离普通和紧凑布局都能定位真实轮次，按钮和滑条分别跟随标题位移',async()=>{
  const template=JSON.parse(src('assets/marks.json'))
  for(const dy of [0,22]){
    const screen=new GameScreen(template)
    screen.read(new Uint8Array(1280*720*4))
    const place=(name,dx,delta)=>{
      const [x,y,w,h,step,data]=template[name],raw=Buffer.from(data,'base64')
      for(let row=0;row<h;row++)for(let col=0;col<w;col++)
        screen.gray[(row+y+delta)*1280+x+dx+col]=raw[Math.floor(row/step)*Math.floor(w/step)+Math.floor(col/step)]
    }
    place('auto',0,dy)
    place('banish',0,0)
    place('autoMin',281,dy/2)
    for(let y=451+dy;y<462+dy;y++)
      screen.pixels.fill(240,(y*1280+1168)*4,(y*1280+1193)*4)
    assert.equal(screen.screen(),'驱离')
    assert.equal(screen.autoOffset(),dy)
    assert.equal(screen.repeats(),99)
    screen.pixels.fill(0)
    assert.equal(screen.repeats(),null)
    const p=player(),game=new Game(p),taps=[]
    let n=9
    p.videoTime=0
    p.read=()=>{p.videoTime++;return '驱离'}
    p.screen.has=k=>k==='preset'||k===(n?'auto':'autoOff')
    p.screen.autoOffset=()=>dy
    p.screen.repeats=()=>n
    p.mouse=async(x,y)=>{taps.push([x,y]);n=x===1211?99:0}
    await game.configureWaves('驱离',100)
    await game.configureWaves('驱离',1)
    assert.deepEqual(taps,[[1211,500+dy/2],[1196,456+dy]])
  }
})

test('密函自动轮次漏掉倒计时，战斗恢复能延长等待，未见结算不虚报波数或投票',async()=>{
  for(const mode of ['探险','扼守']) for(const end of ['result','resume','return','stuck']){
    let t=0,exits=0
    const {Game:Controller}=Function('Date',src('src/game/game.js')+'\nreturn {Game}')({now:()=>t})
    const p=player(),game=new Controller(p)
    const reconnect=['resume','return'].includes(end)
    const active=mode==='探险'?'exploring':'defending'
    const logs=[]
    p.log=s=>logs.push(s)
    p.screen.has=()=>false
    p.sleep=async ms=>{t+=ms}
    p.mouse=p.press=p.checkpoint=async()=>assert.fail('不能重进、选奖、重复按 Q、投票或提交波数')
    p.status.mod={pendingLetter:!reconnect}
    p.read=()=>{
      if(t>=400000)return end==='return'?'world':'result'
      if(end==='stuck')return 'unknown'
      return t%35000<20000?active:'unknown'
    }
    game.exit=async()=>{assert.equal(p.read(),'result');exits++}
    if(reconnect)game.options={execute:false,resumeBattle:{mode,waves:100}}
    const run=reconnect?game.openJournal(true):game.waitAutoEnd(mode,100)
    if(end==='stuck')await assert.rejects(run,/长时间未见战斗恢复或结算/)
    else{
      await run
      assert.ok(t>=400000)
      assert.ok(logs.some(s=>s.includes('战斗已恢复')))
    }
    assert.equal(exits,Number(end==='result'||end==='resume'))
    assert.equal(p.status.finished,end==='result'?1:0)
  }
})

test('原生自动轮次每十分钟最多原地跳一次，等到同一场景的第二个新帧才按键',async()=>{
  for(const [mode,field] of [['驱离','banishing'],['扼守','defending'],['探险','exploring']]){
    let now=0,next=field,covered=false,frozen=false,countdown=false
    const events=[],video={isConnected:true,focus(){},getBoundingClientRect:()=>({x:0,y:0,width:640,height:360})}
    const document={elementFromPoint:()=>covered?{}:video}
    const P=Function('Date','document','location',src('src/game/controls.js')+'\nreturn Player')({now:()=>now},document,
      {origin:'https://dna.yingxiong.com'})
    const p=Object.create(P.prototype)
    Object.assign(p,{status:{events:[]},held:new Set(),video,videoTime:1,screen:{has:()=>countdown},
      read(){if(!frozen)this.videoTime++;return next},
      sleep:async ms=>{now+=ms;if(p.status.cancelled)throw Error('已停止')},
      key(k,down){events.push([k,down]);if(down)p.held.add(k);else p.held.delete(k)}})
    p.startBattle(mode)
    now=599999
    await p.battleAction(field)
    now=600000
    for(const s of ['world','menu','letterReward','bonus','result','vote','unknown'])await p.battleAction(s)
    next='result'
    await p.battleAction(field)
    next=field
    covered=true
    await p.battleAction(field)
    covered=false
    frozen=true
    await p.battleAction(field)
    frozen=false
    countdown=true
    await p.battleAction(field)
    countdown=false
    assert.deepEqual(events,[])
    await p.battleAction(field)
    const jump=[[' ',true],[' ',false]]
    assert.deepEqual(events,jump)
    now+=599999
    await p.battleAction(field)
    assert.deepEqual(events,jump)
    now++
    await p.battleAction(field)
    assert.deepEqual(events,[...jump,...jump])
    now+=600000
    p.status.cancelled=true
    await assert.rejects(p.battleAction(field),/停止/)
    assert.equal(events.length,4)
    assert.equal(p.held.size,0)
  }
})
