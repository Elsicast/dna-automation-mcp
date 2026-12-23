import test from 'node:test'
import assert from 'node:assert/strict'
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,statSync,writeFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {randomUUID} from 'node:crypto'
import {RunProgress,latestProgress,progressStatus,reconcile,pendingBattle,failure} from './progress.mjs'

test('选函与属性识别失败保留具体原因，其他未知文本仍使用通用说明',()=>{
  for(const message of ['无法确认密函选择面板','未确认适用属性','无法核对魔之楔适用类型','未找到对应属性，已停止'])
    assert.equal(failure(message,'只读复查仍无法核实'),message)
  assert.equal(failure('未确认适用属性 + 未知内容','只读复查仍无法核实'),'只读复查仍无法核实')
  for(const message of ['用户已接管浏览器','已停止','后台任务已停止'])
    assert.equal(failure(message),message)
})
import {BrowserJob} from './bridge.mjs'
import {loadObservation,applyBalance} from './observations.mjs'

const src=name=>readFileSync(new URL(name,import.meta.url),'utf8')
const target='羽蛇之昂扬',character='贝蕾妮卡'
const options={mode:'mod',element:'暗',target,character,execute:true,maxRounds:3,maxClues:20}
const stock={target,element:'暗',category:'角色',shop:true,unit:10,letters:0,owned:0,level:-1,
  balance:100,rounds:0,spent:0,upgrades:0}
function setup(t){
  const base=mkdtempSync(join(tmpdir(),'dna-job-'))
  t.after(()=>rmSync(base,{recursive:true,force:true}))
  let now=Date.now()
  const storage={dir:join(base,'runs'),observations:join(base,'stock'),clock:()=>now}
  return {base,storage,advance(ms){now+=ms},start:(o=options)=>new RunProgress(randomUUID(),o,storage),
    status:job=>progressStatus({job},storage.dir,now)}
}
const point=(checkpoint,info)=>({checkpoint,info,finished:info.rounds,stage:'核对库存'})

test('只升级账本拒绝出战、超支及不符合等级的素材件数',t=>{
  const cap={material:4500,coins:22500}
  const job=setup(t).start({...options,maxClues:0,upgradeOnly:{...cap,ampMaterial:3000,ampCoins:15000}})
  const info={...stock,owned:10,letters:1,level:0}
  job.update(point('verified',info))
  assert.throws(()=>job.update(point('letter',{...info,pendingLetter:true})),/只升级/)
  const pendingUpgrade={from:0,to:5,materials:0}
  for(const cost of [null,{...cap,coins:22501},{...cap,material:4501}])
    assert.throws(()=>job.update(point('upgrade',{...info,pendingUpgrade,baseCost:cost})),/只升级/)
  job.update(point('upgrade',{...info,pendingUpgrade,baseCost:cap}))
  job.update(point('verified',{...info,level:5,upgrades:1}))
  assert.throws(()=>job.update(point('upgrade',{...info,level:5,pendingUpgrade:{from:5,to:6,materials:2}})),/只升级/)
  const u={...info,level:5,pendingUpgrade:{from:5,to:6,materials:1}}
  const fee={from:5,to:6,material:3000,coins:15000}
  for(const cost of [undefined,{...fee,material:3001},{...fee,coins:15001}])
    assert.throws(()=>job.update(point('upgrade',{...u,amplifyPreview:cost})),/增幅材料或金币/)
  job.update(point('upgrade',{...u,amplifyPreview:fee}))
  job.update(point('verified',{...info,level:6,upgrades:2,owned:9}))
  assert.deepEqual(job.view.baseCost,cap)
  assert.deepEqual([job.view.ampMaterial,job.view.ampCoins],[3000,15000])
  assert.throws(()=>job.update(point('upgrade',{...info,level:6,owned:9,pendingUpgrade:{from:6,to:7,materials:1},
    amplifyPreview:{...fee,from:6,to:7}})),/增幅材料或金币/)
})

test('增幅中断后只读核对，等级和扣件一致才计一次费用，未变化时不记账',t=>{
  for(const changed of [true,false]){
    const {start,storage}=setup(t)
    const info={...stock,level:9,owned:4,letters:29}
    const job=start({...options,maxClues:0,upgradeOnly:{material:0,coins:0,ampMaterial:9000,ampCoins:45000}})
    job.update(point('verified',info))
    job.update(point('upgrade',{...info,pendingUpgrade:{from:9,to:10,materials:3},
      amplifyPreview:{from:9,to:10,material:9000,coins:45000}}))
    assert.equal(job.finish({ok:false}).state,'review')
    const check=delta=>reconcile({...options,execute:false},{...info,outcome:'inspect',...delta},storage.dir,storage.clock())
    assert.equal(check({level:10,owned:2}).pending,'upgrade')
    assert.equal(check({level:10,owned:1,balance:99}).pending,'upgrade')
    const delta=changed?{level:10,owned:1}:{}
    const receipt=check(delta)
    assert.equal(receipt.state,'checked')
    assert.equal(receipt.ampIntent,undefined)
    assert.deepEqual([receipt.ampMaterial??0,receipt.ampCoins??0,receipt.upgrades],changed?[9000,45000,1]:[0,0,0])
    assert.equal(check(delta),undefined)
  }
})

test('只读接回需同目标、同属性、已启动的多波待核密函，核销按实扣数量',t=>{
  const {start,storage}=setup(t)
  const task=start({...options,maxRounds:100})
  const before={...stock,letters:100,stage:{mode:'探险'}}
  const read={...options,execute:false,maxClues:0}
  const lookup=o=>pendingBattle(o,storage.dir,storage.clock())
  task.update(point('verified',before))
  task.update(point('letter',{...before,pendingLetter:true,batchSize:100}))
  assert.equal(lookup(read),undefined)
  task.finish({ok:false,error:'密函自动轮次长时间未见战斗恢复或结算',
    navigation:{mode:'探险',phase:'已启动',moves:8,recoveries:0,history:[]}})
  for(const o of [options,{...read,element:'火'},{...read,target:'狮鹫之虚无·燎原'}])
    assert.equal(lookup(o),undefined)
  assert.deepEqual(lookup(read),{mode:'探险',waves:100})
  const after={...before,letters:82,owned:1,level:0,balance:110,outcome:'inspect'}
  const checked=reconcile(read,after,storage.dir,storage.clock())
  assert.deepEqual([checked.rounds,checked.state,checked.drops,checked.pending],[18,'checked',1,undefined])
  assert.equal(lookup(read),undefined)
})

test('缺首件才允许逐封购买，核对扣款，买过一封不能重复买或转去增幅',t=>{
  const {start}=setup(t)
  const task=start({...options,firstCopy:true,onlyMode:'驱离',maxClues:10,maxRounds:1})
  const info={...stock,stage:{mode:'驱离'}}
  task.update(point('verified',info))
  for(const patch of [{owned:1},{letters:1},{stage:{mode:'探险'}}])
    assert.throws(()=>task.update(point('purchase',{...info,...patch,pendingPurchase:true})),/首件模式/)
  task.update(point('purchase',{...info,pendingPurchase:true}))
  assert.throws(()=>task.update(point('verified',{...info,spent:10,letters:1})),/不一致/)
  Object.assign(info,{letters:1,spent:10,balance:90})
  task.update(point('verified',info))
  assert.throws(()=>task.update(point('purchase',{...info,pendingPurchase:true})),/首件模式/)
  task.update(point('letter',{...info,pendingLetter:true}))
  Object.assign(info,{owned:1,level:0,letters:0,rounds:1})
  task.update(point('verified',info))
  assert.throws(()=>task.update(point('upgrade',{...info,pendingUpgrade:{from:0,to:5,materials:0}})),/首件模式/)
  task.finish({ok:true,mod:{outcome:'farmed'}})
  assert.deepEqual([task.view.remainingClues,task.view.remainingRounds,task.view.upgrades],[0,0,0])
})

test('首件分两次执行，确认报酬后失联，复查补计一场并保留先前的购买账单',t=>{
  const {start,status,storage,advance}=setup(t)
  const first={...options,firstCopy:true,onlyMode:'驱离',maxClues:10,maxRounds:1}
  const buy=start(first), info={...stock,stage:{mode:'驱离'}}
  buy.update(point('verified',info))
  buy.update(point('purchase',{...info,pendingPurchase:true}))
  Object.assign(info,{letters:1,spent:10,balance:90})
  buy.update(point('verified',info))
  buy.finish({ok:false,error:'出战前未能核对目标密函'})
  advance(1000)
  const play=start({...first,stockOnly:true,maxClues:0})
  info.spent=0
  play.update(point('verified',info))
  play.update(point('letter',{...info,pendingLetter:true}))
  play.update({finished:1,stage:'驱离已结算 1/1',reward:{checks:[100,3,2],bars:[251,0,0],attempt:2,selected:0,confirmed:true}})
  play.finish({ok:false,error:'客户端中断'})
  assert.equal(status().progress.remainingRounds,null)
  advance(5000)
  const check=()=>reconcile({...options,execute:false},{...info,letters:0,balance:93,outcome:'inspect'},storage.dir,storage.clock())
  assert.equal(check().state,'checked')
  assert.equal(check(),undefined)
  const p=status().progress
  assert.deepEqual([p.rounds,p.remainingRounds,p.drops,p.owned,p.spent,p.previousAttempts[0].spent],[1,0,0,0,0,10])
  assert.deepEqual(status(p.job).progress,p)
  assert.equal(status(p.previousAttempts[0].job).progress.previousAttempts,undefined)
  assert.equal(p.verifiedAt,p.updatedAt)
  assert.match(p.summary,/已确认第一项报酬.*尚未获得首件.*购买已花 10 线索/)
  assert.match(p.next,/本次场次已用完/)
  assert.deepEqual(p.nextCheck,{character,flexible:true,execute:false})
})

test('整套补首件无适合密函时，补一场未满级金羽翼只记线索和副本场次',t=>{
  const {start}=setup(t)
  const task=start({...options,firstCopy:true,refill:true,maxClues:0,maxRounds:1})
  const info={...stock,stage:null,refillReason:'rotation',wing:{element:'暗',target:'海妖之羽翼·鼓舞·盛怒',
    mode:'扼守',stageLevel:75,level:0,presetVerified:true}}
  task.update(point('verified',info))
  for(const extra of [{level:10},{presetVerified:false},{mode:'驱逐'}])
    assert.throws(()=>task.update(point('refill',{...info,pendingRefill:true,wing:{...info.wing,...extra}})),/金羽翼/)
  task.update(point('refill',{...info,pendingRefill:true}))
  const after={...info,rounds:1,balance:112,refillRounds:1}
  assert.throws(()=>task.update(point('verified',{...after,balance:99})),/不一致/)
  task.update(point('verified',after))
  const p=task.finish({ok:true,mod:{outcome:'refilled'}})
  assert.deepEqual([p.remainingRounds,p.refillRounds,p.spent,p.cluesGained],[0,1,0,12])
  assert.match(p.summary,/密函 0 场，补得 12 线索/)
  assert.doesNotMatch(p.summary,/尚未获得首件/)
})

test('退回夜航手册时中断，复核未扣函且线索到账才记一次补刷',t=>{
  const {start,storage,advance,status}=setup(t)
  const task=start({...options,refill:true,firstCopy:true,maxClues:0,maxRounds:1})
  const info={...stock,wing:{target:'海妖之羽翼·鼓舞·盛怒',element:'暗',stageLevel:75,level:0,
    mode:'扼守',presetVerified:true},refillReason:'rotation'}
  task.update(point('verified',info))
  task.update(point('refill',{...info,pendingRefill:true}))
  task.update({finished:1,stage:'扼守已完成 1/1 波'})
  task.finish({ok:false,error:'无法确认委托结算返回'})
  advance(1200)
  const review=patch=>reconcile({...options,execute:false},{...info,outcome:'inspect',balance:111,...patch},storage.dir,storage.clock())
  assert.equal(review({letters:1}).state,'review')
  assert.equal(review({balance:99}).state,'review')
  const p=review()
  assert.equal(p.state,'checked')
  assert.deepEqual([p.rounds,p.refillRounds,p.cluesGained,p.spent],[1,1,11,0])
  assert.match(p.summary,/金羽翼.*盛怒.*扼守/)
  assert.equal(review(),undefined)
  advance(1200)
  const next=start()
  assert.equal(status().progress.previousAttempts[0].cluesGained,11)
  next.finish({ok:false})
})

test('只刷库存模式在写入前拒绝越权操作，复查不覆盖中断原因和选奖分数',t=>{
  const {start,status,storage,advance}=setup(t)
  const task=start({...options,stockOnly:true,onlyMode:'驱离',maxClues:0})
  const info={...stock,letters:3,stage:{mode:'驱离'}}
  task.update(point('verified',info))
  for(const action of ['upgrade','purchase','refill'])assert.throws(()=>task.update(point(action,info)),/库存密函/)
  assert.throws(()=>task.update(point('letter',{...info,pendingLetter:true,stage:{mode:'探险'}})),/指定玩法/)
  task.update(point('letter',{...info,pendingLetter:true}))
  task.update({stage:'正在退出云游戏'})
  task.finish({ok:false,error:'密函报酬选择未能连续核实第一项，未点击 PRIVATE',
    reward:{checks:[65,5,2],bars:[230,3,1],selected:-1,confirmed:false,attempt:12,frame:'PRIVATE'}})
  advance(2000)
  const checked=reconcile({...options,execute:false},{...info,outcome:'inspect'},storage.dir,storage.clock())
  assert.equal(checked.state,'checked')
  assert.equal(checked.remainingRounds,3)
  assert.match(checked.summary,/驱离.*报酬/)
  assert.deepEqual(checked.reward.checks,[65,5,2])
  assert.ok(!JSON.stringify(checked).includes('PRIVATE'))
  advance(1000)
  const next=start()
  next.update(point('letter',{...info,stage:{mode:'探险'},pendingLetter:true}))
  next.finish({ok:false,error:'未等到 exploring，当前为 puzzle',navigation:{mode:'探险',phase:'快速破解',
    moves:2,recoveries:0,quickAttempts:2,history:[]}})
  const last=status().progress
  assert.match(last.summary,/快速破解后仍停在连线页/)
  assert.equal(last.navigation.quickAttempts,2)
  assert.equal(last.previousAttempts[0].failure,checked.failure)
  assert.equal(last.remainingRounds,null)
})

test('其他连接能查机关定位轨迹，退出和库存复查后仍保留，不存画面和识别原文',t=>{
  const {start,status,storage}=setup(t)
  const task=start()
  const job=task.view.job
  task.update(point('letter',{...stock,letters:7,pendingLetter:true}))
  const step={phase:'过桥',action:'w',ms:2030,goal:[305,237,98],source:'label',
    mini:[115,134,87],heading:90,word:0,key:0,images:['PRIVATE']}
  const navigation={mode:'探险',phase:'过桥',moves:3,recoveries:0,
    history:[...Array(6).fill(step),{...step,action:'wait',plinth:52,source:'PRIVATE'}],frame:'PRIVATE'}
  task.update({stage:'探险机关，过桥',navigation})
  task.update({stage:'探险机关，过桥',navigation:{...navigation,moves:4}})
  const get=()=>status(job).progress
  assert.equal(get().navigation.moves,4)
  assert.equal(get().navigation.history.length,5)
  assert.deepEqual(get().navigation.history[0].mini,[115,134,87])
  assert.equal(get().navigation.history.at(-1).plinth,52)
  assert.ok(!JSON.stringify(get()).includes('PRIVATE'))
  task.update({stage:'正在退出云游戏'})
  task.finish({ok:false,navigation:{...navigation,phase:'台阶路线未确认'}})
  assert.match(get().stage,/台阶路线未确认/)
  assert.equal(get().pending,'letter')
  assert.equal(get().remainingRounds,null)
  reconcile({...options,execute:false},{...stock,letters:7,outcome:'inspect',unit:10,shop:true},storage.dir,storage.clock())
  assert.equal(get().state,'checked')
  assert.equal(get().rounds,0)
  assert.equal(get().navigation.phase,'台阶路线未确认')
})

test('普通委托 99 波逐波存盘，状态不变也有心跳，可按任务编号回查',t=>{
  const {start,advance,status,storage}=setup(t)
  const task=start({mode:'扼守',waves:99})
  const job=task.view.job
  const get=()=>status(job).progress
  task.update({stage:'等待结算',finished:0})
  const before=get()
  advance(15001)
  task.update({stage:'等待结算',finished:0})
  assert.equal(get().changedAt,before.changedAt)
  assert.notEqual(get().updatedAt,before.updatedAt)
  assert.throws(()=>start(),/已有/)
  for(let i=1;i<=99;i++){
    advance(20000)
    task.update({stage:'已结算',finished:i,checkpoint:'wave'})
    assert.equal(get().remainingRounds,99-i)
  }
  task.finish({ok:true})
  assert.equal(get().state,'completed')
  assert.equal(get().rounds,99)
  advance(1000)
  const daily=start({mode:'daily',waves:1})
  daily.update({stage:'等待结算',finished:2,checkpoint:'wave'})
  daily.finish({ok:true,dailyComplete:true})
  assert.equal(status().progress.maxRounds,3)
  assert.equal(status().progress.dailyComplete,true)
  assert.equal(get().rounds,99)
  assert.equal(statSync(join(storage.dir,job+'.json')).mode&0o077,0)
  assert.throws(()=>status('../abc'),/编号/)
})

test('连接消失后保留待核对的购买，不能重复、跨属性解除或把预算清零',t=>{
  const {start,status,advance,storage}=setup(t)
  const task=start()
  const intent={...stock,pendingPurchase:true,images:['PRIVATE'],labels:['PRIVATE']}
  task.update(point('purchase',intent))
  assert.equal(status().progress.remainingClues,null)
  assert.throws(()=>task.update(point('verified',stock)),/不一致/)
  advance(91000)
  assert.equal(status().running,false)
  assert.equal(status().progress.state,'review')
  assert.throws(()=>start(),/只读/)
  const inspect={...options,execute:false}
  const result={...stock,outcome:'inspect',letters:1,balance:90}
  const check=x=>reconcile(inspect,x,storage.dir,storage.clock())
  assert.equal(check({...result,element:'光'}),undefined)
  assert.equal(check({...result,balance:70}).state,'review')
  assert.equal(reconcile(options,result,storage.dir),undefined)
  assert.throws(()=>start(),/只读/)
  const reviewed=check(result)
  assert.equal(reviewed.state,'checked')
  assert.equal(reviewed.spent,10)
  assert.equal(reviewed.remainingClues,10)
  assert.equal(check(result),undefined)
  const raw=readFileSync(join(storage.dir,task.view.job+'.json'),'utf8')
  assert.doesNotMatch(raw,/PRIVATE|images|labels/)
  advance(100)
  const other=start()
  assert.throws(()=>task.update({stage:'过期'}),/切换|超时/)
  other.finish({ok:false})
})

test('密函结算尚未确认扣函时，区分完成画面和核实数，确认后只扣一次',t=>{
  const {start,status,storage}=setup(t)
  const task=start()
  const before={...stock,letters:3,owned:2,level:5}
  task.update(point('letter',{...before,pendingLetter:true}))
  task.update({finished:1,stage:'已退出委托'})
  assert.equal(status().progress.finished,1)
  assert.equal(status().progress.rounds,0)
  assert.equal(status().progress.remainingRounds,null)
  task.finish({ok:false,error:'中断'})
  const check=x=>reconcile({...options,execute:false},{...before,outcome:'inspect',...x},storage.dir)
  assert.equal(check({}).state,'review')
  const p=check({letters:2,owned:3})
  assert.equal(p.rounds,1)
  assert.equal(p.remainingRounds,2)
  assert.equal(check({letters:2,owned:3}),undefined)
})

test('已核实的增幅与补线索不重复计入，场次、预算和目标不允许越界',t=>{
  const {start}=setup(t)
  const task=start()
  const info={...stock,level:7,owned:5}
  const send=(type,data)=>task.update(point(type,data))
  send('verified',info)
  for(const change of [{spent:30},{rounds:4},{element:'光'},{target:'其他'},{balance:null}])
    assert.throws(()=>send('verified',{...info,...change}))
  send('upgrade',{...info,pendingUpgrade:{from:7,to:8,materials:2}})
  assert.throws(()=>send('verified',{...info,owned:3,level:9}),/不一致/)
  Object.assign(info,{level:8,owned:3,upgrades:1})
  send('verified',info)
  send('refill',{...info,pendingRefill:true})
  Object.assign(info,{rounds:1,refillRounds:1,balance:110})
  send('verified',info)
  assert.equal(task.view.upgrades,1)
  assert.equal(task.view.remainingRounds,2)
  assert.equal(task.view.refillRounds,1)
  task.finish({ok:false,mod:{outcome:'rotation'}})
  assert.equal(task.view.state,'paused')
  assert.match(task.view.stage,/轮换/)
})

test('购买、扣函和升级之间立即更新私有库存，断开与重复结束不会覆盖已存进度',async t=>{
  const {storage,status}=setup(t)
  let refreshes=0
  const job=new BrowserJob({...options,refreshPlan:()=>refreshes++},storage)
  t.after(()=>job.expire())
  const first=await job.next()
  assert.equal(first.name,'preview_status')
  const send=(key,info)=>job.report(point(key,info))
  send('verified',stock)
  send('purchase',{...stock,pendingPurchase:true})
  const bought={...stock,letters:1,spent:10,balance:90}
  send('verified',bought)
  assert.equal(applyBalance({},storage.observations).clues,90)
  send('letter',{...bought,pendingLetter:true})
  const won={...bought,letters:0,rounds:1,owned:1,level:null,drops:1}
  send('verified',won)
  const get=()=>loadObservation(stock,storage.observations).inventory
  assert.equal(get().owned,1)
  assert.equal(get().letters,0)
  assert.equal(get().highestLevel,null)
  send('verified',{...won,level:0})
  assert.equal(get().highestLevel,0)
  send('upgrade',{...won,level:0,pendingUpgrade:{from:0,to:5,materials:0}})
  job.expire()
  job.finish({ok:true})
  await new Promise(resolve=>setImmediate(resolve))
  const p=status(job.id).progress
  assert.equal(job.result.ok,false)
  assert.equal(p.state,'review')
  assert.equal(p.remainingRounds,2)
  assert.equal(p.spent,10)
  assert.equal(p.drops,1)
  assert.equal(refreshes,8)
  assert.throws(()=>new BrowserJob(options,storage),/只读/)
  assert.equal(reconcile({...options,execute:false},{...won,level:5,outcome:'inspect'},storage.dir).upgrades,1)
})

test('实际切换到武器后，MCP 只接收该武器的账目，不能因换目标重复领取预算',t=>{
  const {storage,status}=setup(t)
  const weapon='万古的诀别'
  const selected={target:weapon,mode:'asset',kind:'武器',maxClues:10,maxRounds:1,execute:true,
    gap:{name:'设计稿·'+weapon,owned:0,need:1}}
  const job=new BrowserJob({...options,routes:[options,selected]},storage)
  try{
    assert.throws(()=>job.report(point('verified',stock)),/尚未确定/)
    const choice={stage:'选择武器',selection:{target:weapon,kind:'武器',action:'letter'},index:1}
    job.report(choice)
    assert.equal(job.options.target,weapon)
    assert.throws(()=>job.report(choice),/不在本次计划/)
    assert.throws(()=>job.report(point('verified',stock)),/不符/)
    const item={target:weapon,kind:'武器',rounds:0,spent:0,letters:0,balance:70,owned:0,unit:10,shop:true,
      reward:'设计稿'+weapon}
    job.report(point('verified',item))
    job.report(point('purchase',{...item,pendingPurchase:true}))
    job.report(point('verified',{...item,letters:1,spent:10,balance:60}))
    const p=status(job.id).progress
    assert.equal(p.target,weapon)
    assert.equal(p.remainingClues,0)
    assert.equal(p.maxRounds,1)
    assert.equal(loadObservation(stock,storage.observations),null)
  }finally{job.expire()}
})

test('角色和武器密函与同名魔之楔分开，确认前不能误记扣款',t=>{
  const {start,storage}=setup(t)
  for(const kind of ['角色','武器']){
    const o={...options,mode:'asset',kind,element:undefined,maxRounds:1,maxClues:10}
    const s={...stock,kind,level:undefined,element:undefined}
    const task=start(o)
    task.update(point('purchase',{...s,pendingPurchase:true}))
    task.finish({ok:false})
    assert.equal(reconcile({...options,execute:false},{...stock,outcome:'inspect'},storage.dir),undefined)
    const done=reconcile({...o,execute:false},{...s,outcome:'inspect'},storage.dir)
    assert.equal(done.state,'checked')
    assert.equal(done.spent,0)
  }
})

test('跨进程模拟强制退出，新 MCP 和离线毕业计划保留同一断点，真实账号文件不参与',t=>{
  const {base}=setup(t)
  const root=new URL('.',import.meta.url)
  for(const name of readdirSync(root).filter(n=>/\.(?:m?js)$/.test(n)&&!n.includes('test')))
    copyFileSync(new URL(name,root),join(base,name))
  mkdirSync(join(base,'data'));mkdirSync(join(base,'docs'))
  for(const name of ['builds','mods','guide'])copyFileSync(new URL('data/'+name+'.json',root),join(base,'data',name+'.json'))
  writeFileSync(join(base,'dark.json'),JSON.stringify({checked:'2026-01-01',element:'暗',cost:10,noStore:[],shop:[]}))
  const node=(args,input)=>{
    const r=spawnSync(process.execPath,args,{cwd:base,input,encoding:'utf8',timeout:5000})
    assert.equal(r.status,0,r.stderr)
    return r.stdout.trim()
  }
  const code="import {BrowserJob} from './bridge.mjs';const j=new BrowserJob("+JSON.stringify(options)+
    ");j.report("+JSON.stringify(point('purchase',{...stock,pendingPurchase:true}))+");process.exit(0)"
  node(['--input-type=module','-e',code])
  const p=JSON.parse(node(['progress.mjs'])).progress
  assert.equal(p.state,'review')
  const calls=[['status',{}],['status',{job:p.job}],['graduation_plan',{character:'贝雷',refresh:false,save:true}],
    ['gold_mod',{target,execute:true,element:'暗'}],['status',{job:'../wrong'}]]
  const messages=calls.map(([name,args],id)=>JSON.stringify({method:'tools/call',id,params:{name,arguments:args}})).join('\n')+'\n'
  const out=node(['server.mjs'],messages).split('\n').map(x=>JSON.parse(x)).sort((x,y)=>x.id-y.id).map(x=>x.result)
  for(const result of out.slice(0,3))assert.equal(result.structuredContent.progress.job,p.job)
  assert.ok(out[3].isError&&out[4].isError)
  const plan=out[2].structuredContent
  assert.equal(plan.policy.maxClues,0)
  assert.match(readFileSync(plan.file,'utf8'),/兑换密函待核实/)
  assert.ok(!existsSync(join(base,'data','observations.local')))
})

test('切换只允许在每次任务首次核对前发生，进度记录实际目标和轮换，未决目标被阻止',t=>{
  const {start,status,storage}=setup(t)
  const route={mode:'asset',kind:'角色',target:character,execute:true,maxClues:10,maxRounds:1}
  const selection={target:character,preferred:target,action:'letter'}
  const rotations={角色:{rows:['驱逐','追缉','驱离']}}
  const choice={route,selection,rotations}
  const task=start()
  task.update(choice)
  const p=status(task.view.job).progress
  assert.deepEqual(p.rotations,rotations)
  assert.equal(p.maxClues,10)
  assert.equal(p.target,character)
  assert.equal(p.element,undefined)
  assert.throws(()=>task.update(choice),/不能切换/)
  const info={...stock,kind:'角色',target:character,element:undefined}
  task.update(point('verified',info))
  task.update(point('purchase',{...info,pendingPurchase:true}))
  task.finish({ok:false})
  const another=start()
  assert.throws(()=>another.update(choice),/未确认/)
  another.update(point('verified',stock))
  assert.throws(()=>another.update(choice),/不能切换/)
  another.finish({ok:false})
  assert.equal(latestProgress({job:p.job},storage.dir).state,'review')
})

test('只对明确的云游戏启动失败重试两次，登录、接管和时长不足不重试，未进游戏不找退出菜单',async()=>{
  const runner=Function('setTimeout','return ('+src('runner.js')+')')(resolve=>queueMicrotask(resolve))
  for(const state of ['游戏启动失败','需要本人在官网完成登录或验证','需要检查云游戏占用或时长','接管']){
    let launches=0,checks=0,closed=0,leave=0
    const tools={
      dnaRecognize:()=>assert.fail(),
      exec_command:async({cmd})=>({exit_code:0,output:src(cmd.slice(4))}),
      mcp__t3_code__preview_status:async({tabId})=>({structuredContent:{available:true,control:{owner:tabId&&state==='接管'?'human':'agent'}}}),
      mcp__t3_code__preview_open:async()=>({structuredContent:{tabId:'test'}}),
      mcp__t3_code__preview_resize:async()=>({structuredContent:{}}),
      mcp__t3_code__preview_navigate:async()=>({structuredContent:{n:++launches}}),
      mcp__t3_code__t3_preview_close:async()=>({structuredContent:{n:++closed}}),
      mcp__t3_code__preview_evaluate:async({expression})=>{
        if(!expression.includes('function readLobby('))leave++
        checks++
        return {structuredContent:{value:state}}
      }
    }
    const r=await runner(tools,options)
    assert.equal(r.failedAt,'launch')
    assert.equal(r.started,false)
    assert.equal(r.ended,null)
    assert.equal(leave,0)
    assert.equal(launches,state==='游戏启动失败'?3:1)
    assert.equal(closed,state==='接管'?0:1)
    assert.equal(r.launchRetries,launches-1)
    if(launches===3)assert.equal(checks,39)
  }
})

test('云端退出等待菜单加载，可用文本和控件引用，接管后不得点击',async()=>{
  const leave=Function('return ('+src('leave.js')+')')()
  for(const owner of ['agent','human']){
    const clicks=[]
    let images=0
    const call=async(name,a)=>{
      if(name==='preview_status')return {control:{owner}}
      if(name==='preview_snapshot')return {accessibilityTree:clicks.length===2?'button "返回主界面" [ref=e8]':''}
      if(name==='preview_act'){clicks.push(a.locator??a.x);return {}}
      assert.fail(name)
    }
    const ui=async expression=>{
      Function(expression)
      if(expression.startsWith('!!document'))return clicks.length<3
      if(expression.includes('const label="退出游戏"'))return clicks.length===1?{x:120,y:21}:null
      if(expression.includes('document.images'))return ++images>=2?{x:8,y:70}:null
      return false
    }
    const run=()=>leave(call,'tab',async()=>{},ui)
    if(owner==='human'){
      await assert.rejects(run(),/已接管/)
      assert.deepEqual(clicks,[])
    }else{
      assert.equal(await run(),true)
      assert.deepEqual(clicks,[8,120,'aria-ref=e8'])
    }
  }
})

test('退出读菜单超时仅重读一次，接管即停，不重放点击',async()=>{
  const leave=Function('return ('+src('leave.js')+')')()
  for(const mode of ['ok','human','timeout','lostClick']){
    let scans=0,actions=0
    const call=async name=>{
      if(name==='preview_status')return {control:{owner:mode==='human'?'human':'agent'}}
      if(name==='preview_snapshot'){
        if(++scans===1||mode==='timeout')throw Error('preview_snapshot 操作失败')
        return {accessibilityTree:'- generic [ref=exit]: 退出游戏'}
      }
      assert.equal(name,'preview_act')
      actions++
      if(mode==='lostClick')throw Error('preview_act 操作失败')
    }
    const run=leave(call,'tab',async()=>{},async s=>s.startsWith('!!document')&&!actions)
    if(mode==='ok')assert.equal(await run,true)
    else await assert.rejects(run,/已接管|操作失败/)
    assert.deepEqual([scans,actions],mode==='human'?[0,0]:mode==='timeout'?[2,0]:[3,1])
  }
})

test('多次搜索后逐层取消云端输入框，超过五层也能退出，不匹配或未减少时停止',async()=>{
  const leave=Function('return ('+src('leave.js')+')')()
  for(const mode of ['ok','stuck','foreign']){
    let count=mode==='ok'?9:1,ended=false
    const clicks=[],reports=[]
    const call=async(name,a)=>{
      if(name==='preview_status')return {}
      if(name==='preview_snapshot'){
        const dialogs=Array.from({length:count},(_,i)=>
          '- textbox "请点击输入" [ref=i'+i+']\n- generic [ref=c'+i+']: 取消')
        if(mode==='foreign')dialogs.push('- generic [ref=unrelated]: 取消')
        if(!count)dialogs.push('- generic [ref=exit]: 退出游戏')
        return {accessibilityTree:dialogs.join('\n')}
      }
      assert.equal(name,'preview_act')
      clicks.push(a.locator)
      if(a.locator==='aria-ref=exit')ended=true
      else if(mode==='ok')count--
      return {}
    }
    const run=()=>leave(call,'tab',async()=>{},async s=>s.startsWith('!!document')&&!ended,p=>reports.push(p.stage))
    if(mode==='ok'){
      assert.equal(await run(),true)
      assert.match(reports[0],/9 个搜索框/)
      assert.equal(clicks.length,10)
      assert.equal(clicks[0],'aria-ref=c8')
      assert.equal(clicks.at(-1),'aria-ref=exit')
    }else{
      await assert.rejects(run(),/搜索框/)
      assert.equal(clicks.length,mode==='foreign'?0:1)
    }
  }
})

test('浏览器等待本机保存后才继续，保存失败绝不确认',async()=>{
  const runner=Function('setTimeout','return ('+src('runner.js')+')')(resolve=>queueMicrotask(resolve))
  for(const fail of [true,false]){
    const order=[]
    const ok=value=>({structuredContent:{value}})
    const tools={
      dnaRecognize:()=>assert.fail('没有 OCR 任务'),
      exec_command:async({cmd})=>({exit_code:0,output:cmd==='cat leave.js'?'async()=>true':src(cmd.slice(4))}),
      mcp__t3_code__preview_status:async()=>({structuredContent:{available:true}}),
      mcp__t3_code__preview_open:async()=>({structuredContent:{tabId:'test'}}),
      mcp__t3_code__preview_resize:async()=>ok(true),
      mcp__t3_code__preview_navigate:async()=>ok(true),
      mcp__t3_code__t3_preview_close:async()=>ok(true),
      mcp__t3_code__preview_evaluate:async({expression:s})=>{
        if(s.includes('function readLobby('))return ok('ready')
        if(s.includes('const status = window.dnaRun')){
          Function(s)
          assert.ok(Buffer.byteLength(s)<65536)
          assert.ok(s.includes('track:true'))
        }
        if(s.includes('delete s.checkpoint')){order.push('ack');return ok(true)}
        if(s.includes('const s = window.dnaRun;')){
          if(!order.length)return ok({checkpoint:{id:7,action:'purchase'},mod:{...stock,pendingPurchase:true},events:[],finished:0})
          return ok({done:true,events:[],mod:{outcome:'budget'}})
        }
        return ok(true)
      }
    }
    const r=await runner(tools,options,async event=>{
      if(!event.checkpoint)return
      assert.equal(event.checkpoint,'purchase')
      order.push('write')
      if(fail)throw Error('模拟未能写入')
    })
    assert.deepEqual(order,fail?['write']:['write','ack'])
    assert.equal(r.closed,true)
    if(fail)assert.match(r.error,/未能写入/)
  }
})

test('控制端没有回执时游戏流程保持等待，断开后不继续点击',async()=>{
  const Player=Function(src('controls.js')+'\nreturn Player')()
  for(const interrupted of [true,false]){
    const p=Object.create(Player.prototype)
    p.status={track:true}
    const actions=[]
    p.check=()=>{if(p.status.cancelled)throw Error('客户端中断')}
    p.sleep=async()=>{
      assert.equal(p.status.checkpoint.action,'purchase')
      assert.equal(actions.length,0)
      if(interrupted)p.status.cancelled=true
      delete p.status.checkpoint
    }
    const submit=async()=>{await p.checkpoint('purchase');actions.push('点击')}
    if(interrupted)await assert.rejects(submit(),/中断/)
    else await submit()
    assert.equal(actions.length,interrupted?0:1)
  }
})

test('同一阶段出现新结算或经过一分钟，仍会发出进度，不用反复启动工具',async()=>{
  let now=100000,index=0
  const client=Function('Date','return ('+src('client.js')+')')({now:()=>now})
  const updates=[]
  const message=finished=>({done:false,name:'preview_status',job:'a',seq:++index,args:{},
    progress:{stage:'结算',finished}})
  const result=await client({
    mcp__t3_code__preview_status:async()=>({structuredContent:{available:true}}),
    mcp__dna__browser_step:async()=>{
      now+=20000
      return {structuredContent:index===5?{done:true,result:{ok:true}}:message(index===4?2:1)}
    }
  },'commission',{},p=>updates.push([now,p.finished]),message(1))
  assert.ok(result.ok)
  assert.deepEqual(updates,[[100000,1],[160000,1],[180000,2]])
})

test('批量购买和扣函按出战前的数量记账，拒绝超支、超库存、少到账和超批次',t=>{
  const {start}=setup(t)
  const task=start()
  task.update(point('verified',stock))
  const buy={...stock,batchSize:2,pendingPurchase:true}
  for(const n of [0,-1,1.2,3,100])
    assert.throws(()=>task.update(point('purchase',{...buy,batchSize:n})))
  const intent=task.update(point('purchase',buy))
  assert.equal(intent.pendingCount,2)
  assert.equal(intent.remainingClues,null)
  const bought={...stock,letters:2,balance:80,spent:20}
  for(const mismatch of [{letters:1},{spent:10},{balance:90},{owned:1}])
    assert.throws(()=>task.update(point('verified',{...bought,...mismatch})),/不一致/)
  task.update(point('verified',bought))
  const letter={...bought,pendingLetter:true,batchSize:2}
  assert.throws(()=>task.update(point('letter',{...letter,batchSize:3})))
  task.update(point('letter',letter))
  assert.throws(()=>task.update(point('verified',{...bought,rounds:1,letters:1})),/不一致/)
  task.update(point('verified',{...bought,rounds:2,letters:0,owned:1,drops:1}))
  const p=task.finish({ok:true})
  assert.deepEqual([p.pending,p.pendingCount,p.remainingRounds,p.remainingClues,p.rounds,p.drops],[undefined,undefined,1,0,2,1])
})

test('购买后断线只核销整笔，进本后断线只核销实际扣函，不重复入账',t=>{
  const {start,storage,advance}=setup(t)
  const check=info=>reconcile({...options,execute:false},{...info,outcome:'inspect'},storage.dir,storage.clock())
  const buy=start()
  buy.update(point('verified',stock))
  buy.update(point('purchase',{...stock,batchSize:2,pendingPurchase:true}))
  buy.finish({ok:false,error:'断线'})
  advance(3000)
  assert.equal(check({...stock,letters:1,balance:90}).state,'review')
  const owned={...stock,letters:2,balance:80}
  assert.equal(check(owned).spent,20)
  assert.equal(check(owned),undefined)
  advance(3000)
  const run=start()
  run.update(point('verified',owned))
  run.update(point('letter',{...owned,batchSize:2,pendingLetter:true}))
  run.finish({ok:false,error:'断线'})
  advance(3000)
  const receipt=check({...owned,letters:1,owned:1,level:0})
  assert.deepEqual([receipt.rounds,receipt.remainingRounds,receipt.spent,receipt.drops],[1,2,0,1])
  assert.equal(check(owned),undefined)
})

test('缺少金羽翼与配队证据时不接受低收益，密函不变，补刷计入总场次',t=>{
  const {start}=setup(t)
  const task=start({...options,refill:true})
  const info={...stock,letters:2}
  task.update(point('verified',info))
  task.update(point('refill',{...info,batchSize:3,pendingRefill:true}))
  const done={...info,balance:134,rounds:3,refillRounds:3}
  for(const patch of [{balance:129},{refillRounds:2},{letters:1}])
    assert.throws(()=>task.update(point('verified',{...done,...patch})),/不一致/)
  const p=task.update(point('verified',done))
  assert.deepEqual([p.rounds,p.refillRounds,p.cluesGained,p.remainingRounds],[3,3,34,0])
  task.finish({ok:true})
})

test('场内退出先释放鼠标，两次点击无效只触发可见悬浮按钮，接管即停',async()=>{
  const leave=Function('return ('+src('leave.js')+')')()
  for(const takeover of [false,true]){
    const actions=[]
    let open=false,ended=false
    const img={parentElement:{classList:{contains:n=>n==='icon'},contains:x=>x===img},
      getBoundingClientRect:()=>({x:-20,y:112,width:40,height:40,right:20,bottom:152}),
      click(){actions.push('handle');open=true}}
    const document={pointerLockElement:{},exitPointerLock(){actions.push('unlock')},
      querySelector:()=>ended?null:{videoWidth:1280},querySelectorAll:()=>[],images:[img],elementFromPoint:()=>img}
    const ui=expr=>Function('window','document','innerWidth','innerHeight','return '+expr)({},document,640,360)
    const call=async(name,a)=>{
      if(name==='preview_status')return {control:{ownedByCaller:!(takeover&&actions.length>=3)}}
      if(name==='preview_snapshot')return {accessibilityTree:open?'button "退出游戏" [ref=exit]':''}
      assert.equal(name,'preview_act')
      actions.push(a.locator??a.x)
      if(a.locator==='aria-ref=exit')ended=true
    }
    const run=leave(call,'tab',async()=>{},ui)
    if(takeover)await assert.rejects(run,/接管/)
    else assert.equal(await run,true)
    assert.deepEqual(actions,['unlock',10,10,...(takeover?[]:['handle','aria-ref=exit'])])
  }
})

test('已完整结算的金羽翼十波实得 98，在线与中断后的只读核账都只记一次',t=>{
  for(const path of ['live','review','partial']){
    const {start,storage}=setup(t)
    const task=start({...options,refill:true,maxRounds:100})
    const info={...stock,balance:5000,owned:7,level:0,letters:1,wing:{element:'暗',target:'海妖之羽翼·鼓舞·盛怒',
      mode:'扼守',stageLevel:75,level:0,presetVerified:true},refillReason:'rotation'}
    task.update(point('verified',info))
    task.update(point('refill',{...info,pendingRefill:true,batchSize:10}))
    const after={...info,balance:5098,rounds:10,refillRounds:10}
    let q
    if(path==='live'){
      for(const patch of [{balance:4999},{letters:2},{owned:6},{level:1},{unit:12},{refillRounds:9}])
        assert.throws(()=>task.update(point('verified',{...after,...patch})),/不一致/)
      assert.throws(()=>task.update({...point('verified',after),finished:9}),/不一致/)
      task.update(point('verified',after))
      q=task.finish({ok:true,mod:{outcome:'refilled'}})
    }else{
      task.update({finished:path==='review'?10:9,stage:'扼守自动轮次已结算'})
      task.finish({ok:false,error:'金羽翼补刷结算或线索增量未核实，需只读复查'})
      const check=patch=>reconcile({...options,execute:false},{...info,balance:5098,outcome:'inspect',...patch},
        storage.dir,storage.clock())
      for(const patch of [{letters:2},{owned:6},{level:1},{balance:4999}])
        assert.equal(check(patch).state,'review')
      assert.equal(check({balance:null}),undefined)
      if(path==='partial'){
        assert.equal(check({balance:5089}).state,'review')
        continue
      }
      q=check()
      assert.equal(q.state,'checked')
      assert.equal(check(),undefined)
    }
    assert.deepEqual([q.rounds,q.refillRounds,q.cluesGained,q.balance,q.pending,q.spent],[10,10,98,5098,undefined,0])
  }
})

test('退出中菜单快照两次超时，只允许点击当前可见的精确文字，不重复开菜单',async()=>{
  const leave=Function('return ('+src('leave.js')+')')()
  for(const mode of ['visible','hidden','human','missing']){
    let scans=0,ended=false
    const actions=[]
    const call=async(name,a)=>{
      if(name==='preview_status')return {control:{owner:mode==='human'&&scans>=4?'human':'agent'}}
      if(name==='preview_snapshot'){
        if(++scans>=3)throw Error('preview_snapshot 操作失败')
        return {accessibilityTree:''}
      }
      assert.equal(name,'preview_act')
      actions.push(a.x)
      if(a.x===130)ended=true
    }
    const el={innerText:'退出游戏',getBoundingClientRect:()=>({x:110,y:90,width:40,height:22})}
    const document={querySelector:()=>ended?null:{videoWidth:1280},
      querySelectorAll:()=>actions.length&&mode!=='missing'?[el]:[],
      elementFromPoint:()=>mode==='hidden'?{innerText:'按钮'}:el}
    const ui=expr=>expr.includes('document.images')?{x:10,y:132}:Function('window','document','return '+expr)({},document)
    const run=leave(call,'tab',async()=>{},ui)
    if(mode==='visible')assert.equal(await run,true)
    else await assert.rejects(run,mode==='human'?/接管/:/preview_snapshot/)
    assert.equal(scans,4)
    assert.deepEqual(actions,mode==='visible'?[10,130]:[10])
  }
})

test('云端已明确空闲断开时保留驱离结算值，只关闭原标签，不再尝试点击退出菜单',async()=>{
  const runner=Function('setTimeout','return ('+src('runner.js')+')')(resolve=>queueMicrotask(resolve))
  for(const idle of [false,true]){
    let booted=false,closed=0,leave=0
    const reason='云游戏因长时间未操作断开连接'
    const original='自动轮次未等到驱离结算'
    const ok=value=>({structuredContent:{value}})
    const tools={
      dnaRecognize:()=>assert.fail(),
      exec_command:async({cmd})=>({exit_code:0,output:src(cmd.slice(4))}),
      mcp__t3_code__preview_status:async()=>({structuredContent:{available:true,control:{owner:'agent'}}}),
      mcp__t3_code__preview_open:async()=>({structuredContent:{tabId:'test'}}),
      mcp__t3_code__preview_resize:async()=>ok(true),
      mcp__t3_code__preview_navigate:async()=>ok(true),
      mcp__t3_code__t3_preview_close:async()=>ok(++closed),
      mcp__t3_code__preview_evaluate:async({expression:s})=>{
        if(s.includes('function readLobby('))return ok(booted&&idle?reason:'ready')
        if(s.includes('const status = window.dnaRun'))booted=true
        if(s.includes('const s = window.dnaRun;'))return ok({events:['等待结算'],done:true,finished:71,
          mod:{pendingLetter:true},error:original,screen:'unknown'})
        if(s==="!!document.querySelector('video')"){leave++;return ok(false)}
        return ok(true)
      }
    }
    const out=await runner(tools,{...options,maxRounds:100})
    assert.equal(out.error,idle?reason:original)
    assert.deepEqual([out.failedAt,out.finished,out.closed,out.ended,closed,leave],['game',71,true,true,1,idle?0:1])
    assert.equal(!!out.idleDisconnected,idle)
  }
})

test('补刷单波净增 2、零收益和多波低收益均按实记一次，库存不符仍待核',t=>{
  for(const size of [1,3])for(const gain of [0,2,12*size])for(const live of [true,false]){
    const {start,storage}=setup(t)
    const task=start({...options,refill:true})
    const info={...stock,balance:4000,letters:1,wing:{target:'海妖之羽翼·鼓舞·盛怒',
      element:'暗',mode:'扼守',level:0,presetVerified:true}}
    task.update(point('verified',info))
    task.update(point('refill',{...info,pendingRefill:true,batchSize:size}))
    const after={...info,rounds:size,refillRounds:size,balance:4000+gain,outcome:'inspect'}
    const check=patch=>reconcile({...options,execute:false},{...after,...patch},storage.dir,storage.clock())
    if(live){
      task.update(point('verified',after))
      task.finish({ok:true,mod:{outcome:'refilled'}})
    }else{
      task.update({finished:size})
      task.finish({ok:false})
      for(const patch of [{balance:3999},{owned:1},{letters:0}])assert.equal(check(patch).state,'review')
      assert.equal(check().state,'checked')
    }
    assert.equal(check(),undefined)
    const p=progressStatus({job:task.view.job},storage.dir,storage.clock()).progress
    assert.deepEqual([p.rounds,p.refillRounds,p.cluesGained,p.pending,p.spent],[size,size,gain,undefined,0])
  }
})
