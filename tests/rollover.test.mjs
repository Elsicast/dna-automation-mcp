import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {BrowserJob} from '../src/runtime/bridge.mjs'
import {progressStatus} from '../src/runtime/progress.mjs'

const hour=3600000,boundary=Math.floor(Date.now()/hour)*hour
const code=['src/game/game.js','src/game/mod-plan.js','src/game/mod-game.js','src/game/mod-actions.js','src/game/asset.js','src/game/enhance.js']
  .map(file=>readFileSync(new URL('../'+file,import.meta.url),'utf8')).join('\n')
const load=Function('Date',code+'\nreturn {FarmGame,EnhancementGame,ModGame,RotationExpired,runLetterPlan,renewRoute}')
const target='羽蛇之昂扬'
const mod={mode:'mod',target,element:'暗',execute:true,maxRounds:99,maxClues:20,refill:false}
const weapon={mode:'asset',target:'万古的诀别',kind:'武器',execute:true,maxClues:10,maxRounds:1,
  gap:{name:'设计稿·万古的诀别',owned:0,need:1}}
const stock={target,element:'暗',category:'角色',shop:true,unit:10,letters:1,owned:0,level:-1,
  balance:100,rounds:0,spent:0,upgrades:0,stage:{mode:'扼守',index:0},validUntil:boundary}
const list=(mode,validUntil=boundary+hour)=>({validUntil,rows:['驱逐','避险',mode??'无踪'],
  stage:mode?{mode,index:2}:null})
const select=(r=mod,index=0,validUntil=boundary+hour)=>({
  renew:validUntil>boundary,previousUntil:validUntil-hour,index,
  selection:{kind:r.kind??'魔之楔',target:r.target,action:'letter',validUntil},
  rotations:{魔之楔:list(index?null:'探险',validUntil),武器:list('驱离',validUntil)}})
function setup(t,request=mod){
  const dir=mkdtempSync(join(tmpdir(),'dna-rotation-'))
  const clock={time:boundary-1000,now:()=>clock.time}
  const storage={dir:join(dir,'runs'),observations:join(dir,'inventory'),clock:clock.now}
  const job=new BrowserJob(request,storage)
  t.after(()=>{job.expire();rmSync(dir,{recursive:true,force:true})})
  const player={status:{finished:0},screen:{has:()=>false},sleep:async()=>{},log(){},
    checkpoint:async action=>job.report({checkpoint:action,info:{...player.status.mod},finished:player.status.finished})}
  const info=player.status.mod={...stock}
  const check=action=>player.checkpoint(action)
  return {...load(clock),player,clock,job,info,check,storage,
    saved:()=>progressStatus({job:job.id},storage.dir,clock.time).progress}
}

test('跨点不中途退本，正常结算后换玩法，累计上限与消费按原任务计算',async t=>{
  const {clock,job,player,info,check,saved,FarmGame}=setup(t)
  const farm=new FarmGame(player)
  info.letters=0
  await check('verified')
  info.pendingPurchase=true
  await check('purchase')
  Object.assign(info,{pendingPurchase:false,spent:10,letters:1,balance:90})
  await check('verified')
  info.pendingLetter=true
  await check('letter')
  farm.finishOne=async()=>{
    clock.time=boundary+1
    for(let i=0;i<3;i++)player.watchReturn('defending')
    player.status.finished++
  }
  farm.letters=async()=>({letters:0,owned:0,shop:true})
  await farm.settleLetter(info,'扼守')
  assert.equal(player.watchReturn,undefined)
  const choice=job.report(select())
  assert.equal(choice.maxRounds,98)
  assert.equal(choice.maxClues,10)
  assert.equal(saved().rotation.previousMode,'扼守')
  assert.equal(saved().rotation.mode,'探险')
  assert.throws(()=>job.report(select()),/整点/)
  assert.equal(saved().letters,undefined)
  const fresh=player.status.mod={...stock,letters:0,balance:90,validUntil:boundary+hour,stage:list('探险').stage}
  await assert.rejects(async()=>{fresh.pendingPurchase=true;await check('purchase')},/尚未重新核实/)
  fresh.pendingPurchase=false
  await check('verified')
  fresh.pendingPurchase=true
  await check('purchase')
  Object.assign(fresh,{pendingPurchase:false,spent:10,balance:80,letters:1})
  await check('verified')
  fresh.pendingLetter=true
  await check('letter')
  Object.assign(fresh,{pendingLetter:false,rounds:1,letters:0,owned:1,level:null,drops:1})
  player.status.finished++
  await check('verified')
  assert.equal(saved().rounds,2)
  assert.equal(saved().remainingRounds,97)
  assert.equal(saved().remainingClues,0)
  assert.throws(()=>job.report({checkpoint:'verified',info:{...fresh,spent:20}}),/超出授权/)
  job.finish({ok:false,mod:{...fresh,outcome:'budget'}})
  assert.equal(job.result.mod.spent,20)
  assert.equal(job.result.mod.rounds,2)
  assert.equal(job.result.progress.state,'paused')
  assert.equal(job.result.waves,99)
})

test('强制返回只认连续新帧，未扣封要二次查库存，扣一封就记账，数目含糊禁止重试',async t=>{
  for(const delta of [0,1,2,'balance','finished']){
    const {clock,job,player,info,check,saved,FarmGame,RotationExpired}=setup(t)
    const farm=new FarmGame(player)
    info.letters=5
    await check('verified')
    info.pendingLetter=true
    await check('letter')
    let reads=0
    farm.finishOne=async()=>{
      player.watchReturn('world')
      player.watchReturn('world')
      clock.time=boundary
      player.videoTime=1
      player.watchReturn('world')
      player.watchReturn('world')
      player.videoTime=2
      player.watchReturn('unknown')
      player.videoTime=3
      player.watchReturn('menu')
      if(delta==='finished')player.status.finished++
      player.videoTime=4
      player.watchReturn('menu')
      assert.fail('已确认退回菜单')
    }
    farm.letters=async()=>{
      reads++
      return {letters:5-(Number(delta)||0),owned:delta===1?1:0,level:delta===1?null:-1,shop:true}
    }
    farm.details=async()=>({unit:10,level:-1,balance:delta==='balance'?90:100})
    const result=farm.settleLetter(info,'扼守')
    if(delta===0){
      await assert.rejects(result,RotationExpired)
      assert.equal(reads,2)
      assert.equal(saved().unusedAfterRefresh,1)
      assert.equal(job.report(select()).maxRounds,99)
    }else if(delta===1){
      await result
      assert.equal(saved().rounds,1)
      assert.equal(saved().finished,0)
      assert.equal(saved().drops,1)
      assert.equal(job.report(select()).maxRounds,98)
    }else{
      await assert.rejects(result,/禁止/)
      assert.throws(()=>job.report(select()),/未确认/)
      assert.equal(saved().pending,'letter')
      assert.equal(saved().remainingRounds,null)
    }
    assert.equal(player.watchReturn,undefined)
  }
})

test('未过整点、库存不符和已出现结算的任务不能撤销待核对标记',async t=>{
  const {check,clock,info,player,saved}=setup(t)
  await check('verified')
  info.pendingLetter=true
  await check('letter')
  info.pendingLetter=false
  await assert.rejects(check('unused'),/未核实/)
  clock.time=boundary
  info.balance--
  await assert.rejects(check('unused'),/未核实/)
  info.balance++
  player.status.finished++
  await assert.rejects(check('unused'),/未核实/)
  assert.equal(saved().pending,'letter')
})

test('两次菜单间出现正常战斗帧，不能判为整点退出',async t=>{
  const {clock,info,check,saved,player,FarmGame}=setup(t)
  const Player=Function(readFileSync(new URL('../src/game/controls.js',import.meta.url),'utf8')+'\nreturn Player')()
  const farm=new FarmGame(player)
  const frames=['menu','defending','menu','vote']
  player.wait=Player.prototype.wait
  player.read=()=>{player.videoTime=4-frames.length;return frames.shift()}
  await check('verified')
  info.pendingLetter=true
  await check('letter')
  farm.finishOne=async()=>{
    clock.time=boundary
    await player.wait(['defending'])
    await player.wait(['vote'])
    player.status.finished++
  }
  farm.letters=async()=>({shop:true,owned:0,letters:0})
  await farm.settleLetter(info,'扼守')
  assert.equal(saved().finished,1)
  assert.equal(saved().rounds,1)
  assert.equal(player.watchReturn,undefined)
})

test('整点落在记录意图和实际点击之间，复核后才释放额度',async t=>{
  for(const [action,field] of [['purchase','pendingPurchase'],['refill','pendingRefill'],['letter','pendingLetter']]){
    const {clock,info,check,saved,job,player,FarmGame,RotationExpired}=setup(t,{...mod,refill:true})
    const farm=new FarmGame(player)
    if(action==='purchase')info.letters=0
    await check('verified')
    clock.time=boundary+10
    info[field]=true
    await check(action)
    assert.equal(saved().pending,action)
    farm.letters=async()=>({target,shop:true,owned:0,letters:info.letters})
    farm.details=async()=>({level:-1,unit:10,balance:100})
    await assert.rejects(farm.verifyUnused(info,field),RotationExpired)
    assert.equal(saved().pending,undefined)
    const next=job.report(select())
    assert.equal(next.maxRounds,99)
    assert.equal(next.maxClues,20)
  }
})

test('跨点重新读取本次授权的类别，原目标优先，换武器前检查缺口，无法确认时不降级',t=>{
  const seen=[]
  const {job,clock,renewRoute,saved}=setup(t,{...mod,routes:[mod,weapon],verifyRenewal:r=>seen.push(r.target)})
  job.report(select(mod,0,boundary))
  clock.time=boundary+1
  const fresh=select(weapon,1)
  assert.deepEqual(renewRoute([mod,weapon],fresh.rotations,0),{index:1,action:'letter'})
  assert.deepEqual(renewRoute([mod,weapon],select().rotations,1),{index:1,action:'letter'})
  assert.deepEqual(renewRoute([mod],fresh.rotations,0),{index:0,action:'rotation'})
  assert.deepEqual(renewRoute([{...mod,refill:true}],fresh.rotations,0),{index:0,action:'wing'})
  assert.throws(()=>renewRoute([mod],{魔之楔:{...list(),rows:['','','']}},0),/未读清/)
  assert.throws(()=>job.report({...fresh,index:0}),/计划内/)
  const choice=job.report(fresh)
  assert.equal(choice.target,weapon.target)
  assert.equal(choice.maxRounds,1)
  assert.deepEqual(seen,[weapon.target])
  assert.equal(saved().target,weapon.target)
  assert.equal(saved().rotation.previousTarget,target)
})

test('同一会话重读列表后恢复，余量用尽或本小时无玩法即结束，不循环刷新',async t=>{
  for(const end of ['limit','rotation','expired']){
    const {clock,player,ModGame,EnhancementGame,runLetterPlan,RotationExpired}=setup(t)
    const calls=[]
    EnhancementGame.prototype.run=async function(o){
      assert.equal(this.p,player)
      calls.push(o.rotationUntil)
      if(calls.length===1){
        clock.time=boundary+50
        player.status.mod={rounds:end==='limit'?99:1}
        if(end==='expired')throw new RotationExpired()
      }
      player.status.mod={rounds:0,...player.status.mod,outcome:'rotation'}
    }
    ModGame.prototype.survey=async function(kinds,renew){
      assert.equal(renew,true)
      assert.equal(this.p,player)
      assert.deepEqual(kinds,['魔之楔'])
      assert.equal(player.status.previousUntil,boundary)
      assert.equal(calls.length,1)
      return {...mod,rotationUntil:boundary+hour,maxRounds:98}
    }
    await runLetterPlan(player,mod)
    assert.deepEqual(calls,end==='limit'?[boundary]:[boundary,boundary+hour])
    assert.equal(player.status.mod.outcome,end==='limit'?'limit':'rotation')
  }
})

test('99 场执行器在原标签页内交接两段，第二段拿到落盘后的剩余场次',async t=>{
  const request={...mod,routes:[mod,weapon]}
  const {job,clock,saved}=setup(t,request)
  const src=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8')
  class Clock extends Date { static now(){return clock.time} }
  const run=Function('Date','setTimeout','return ('+src('runner.js')+')')(Clock,resolve=>queueMicrotask(resolve))
  const first=select(mod,0,boundary).rotations
  const fresh=select().rotations
  const frames=[
    ['route',{rotations:first}],
    ['verified',{mod:stock}],
    ['letter',{mod:{...stock,pendingLetter:true}}],
    ['verified',{mod:{...stock,letters:0,rounds:1},finished:1}],
    ['renew',{rotations:fresh,previousUntil:boundary,finished:1}],
    ['verified',{mod:{...stock,letters:0,validUntil:boundary+hour},finished:1}],
    [null,{done:true,finished:1,mod:{...stock,letters:0,validUntil:boundary+hour,outcome:'budget'}}]
  ]
  const ok=value=>({structuredContent:{value}})
  let opens=0,boots=0,closes=0,i=0,frame
  const browser={}
  const handoffs=[]
  const tools={
    dnaRecognize:()=>assert.fail('不应发起 OCR'),
    exec_command:async({cmd})=>({exit_code:0,output:cmd==='cat src/game/leave.js'?'async()=>true':src(cmd.slice(4))}),
    mcp__t3_code__preview_status:async()=>({structuredContent:{available:true}}),
    mcp__t3_code__preview_open:async()=>({structuredContent:{tabId:'tab'+(++opens)}}),
    mcp__t3_code__preview_resize:async()=>ok(true),
    mcp__t3_code__preview_navigate:async()=>ok(true),
    mcp__t3_code__t3_preview_close:async()=>ok(++closes),
    mcp__t3_code__preview_evaluate:async({expression:s,tabId})=>{
      assert.equal(tabId,'tab1')
      if(s.includes('function readLobby('))return ok('ready')
      if(s.startsWith('window.dnaMarks = ')){
        assert.ok(Buffer.byteLength(s)<65536)
        Function('window',s)(browser)
        assert.ok(new browser.dnaScreen(browser.dnaMarks).marks.autoAgain)
      }
      if(s.includes('window.dnaClasses={')){
        assert.ok(Buffer.byteLength(s)<65536)
        Function('window','return '+s)(browser)
        assert.equal(browser.dnaClasses.roleBatch(0,9,10),3)
        assert.equal(browser.dnaClasses.letterBatch({...stock,letters:12},mod),10)
      }
      if(s.includes('const status = window.dnaRun')){
        Function(s)
        assert.ok(Buffer.byteLength(s)<65536)
        boots++
        return ok(true)
      }
      if(s.includes('delete s.checkpoint')){
        const ack=Function('window','return '+s)({dnaRun:frame})
        if(frame.choice)handoffs.push([frame.choice.maxRounds,saved().rounds,frame.choice.rotationUntil])
        return ok(ack)
      }
      if(s.includes('const s = window.dnaRun;')){
        assert.match(s,/await new Promise/)
        const [action,body]=frames[i++]
        if(i===4)clock.time=boundary+1
        frame={events:[],finished:0,...body,...action&&{checkpoint:{action,id:i}}}
        return ok(frame)
      }
      return ok(true)
    }}
  const result=await run(tools,{...job.options,routes:job.routes},update=>job.report(update))
  assert.equal(result.error,undefined)
  assert.deepEqual(handoffs,[[99,0,boundary],[98,1,boundary+hour]])
  assert.deepEqual([opens,boots,closes],[1,1,1])
  job.finish(result)
  assert.equal(job.result.mod.rounds,1)
  assert.equal(saved().rotation.count,1)
})

test('整点强制返回时按实际扣函数结算，不补回已使用的批次额度',async t=>{
  const {clock,job,player,info,check,saved,FarmGame}=setup(t)
  const farm=new FarmGame(player)
  info.letters=20
  await check('verified')
  Object.assign(info,{batchSize:8,pendingLetter:true})
  await check('letter')
  assert.equal(saved().pendingCount,8)
  assert.equal(saved().remainingRounds,null)
  farm.finishOne=async(mode,n)=>{
    assert.deepEqual([mode,n],['扼守',8])
    clock.time=boundary
    player.videoTime=1
    player.watchReturn('menu')
    player.videoTime=2
    player.watchReturn('menu')
  }
  farm.letters=async()=>({letters:17,owned:1,level:0,shop:true})
  await farm.settleLetter(info,'扼守')
  assert.deepEqual([saved().pendingCount,saved().rounds,saved().letters,saved().drops],[undefined,3,17,1])
  assert.equal(job.report(select()).maxRounds,96)
})
