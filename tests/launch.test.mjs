import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {BrowserJob,launch} from '../src/runtime/bridge.mjs'
import {RunProgress,latestProgress,progressStatus} from '../src/runtime/progress.mjs'

const src=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8')
const ready={readyState:3,paused:false,videoWidth:1280}
const waiting=['排队中','您前方还有','１，２３４','位玩家','预计等待时间：','约 12 分钟','取消排队']
const admitted=['排队成功','请在 20 秒内进入游戏','立即进入']
function render(words=[],video=null,source='('+launch.readLobby.toString()+')()'){
  const walker=words.map(w=>({data:typeof w==='string'?w:w.text,parentElement:{
    tagName:'SPAN',getBoundingClientRect:()=>({width:50,height:20,x:w.x??0,y:20,right:50,bottom:40}),
    checkVisibility:()=>!w.hidden
  }}))
  const document={createTreeWalker:()=>({nextNode:()=>walker.shift()}),querySelector:()=>video}
  return Function('location','document','NodeFilter','innerWidth','innerHeight','return '+source)(
    {origin:'https://dna.yingxiong.com'},document,{SHOW_TEXT:4},640,360)
}

test('队列覆盖加载视频，读出人数、排位、预估时间，不发送页面原文或隐藏文字',()=>{
  assert.deepEqual(render([...waiting,'账号 99999999999',{text:'时长不足',hidden:true}],ready),
    {phase:'queue',button:null,ahead:1234,position:null,eta:'12分钟'})
  assert.deepEqual(render(['当前排队位置：第 8 位','预计排队 00:03:20']),
    {phase:'queue',button:null,ahead:null,position:8,eta:'00:03:20'})
  assert.equal(render(['前面还有0人','预计等待1小时15分钟']).ahead,0)
  assert.equal(render(['前面还有0人','预计等待1小时15分钟']).eta,'1小时15分钟')
  assert.equal(render(['查看免排队特权',{text:'取消排队',x:700}],ready),'ready')
  assert.equal(render(['游戏启动失败，请重试']),'游戏启动失败')
  assert.equal(render(['游戏启动失败，请重试',...waiting]).phase,'queue')
  assert.equal(render(['等待分配云机']).phase,'queue')
  assert.equal(render(['取消排队']).button,null)
  assert.equal(render(['正在排队','购买加速','提前进入']).button,null)
  assert.equal(render(['排队成功','立即进入','需扣除点券']).button,null)
  assert.match(render(['时长不足',...waiting]),/时长/)
  assert.match(render(['拖动滑块',...waiting],ready),/本人/)
  assert.match(render(['强制登录',...waiting]),/占用/)
  assert.equal(render(['排队已超时']),'云游戏排队已中止')
  assert.equal(render(['正在为您排队','排队成功后请及时进入，避免过号']).phase,'queue')
})

const setup=(t,mode='daily')=>{
  const dir=mkdtempSync(join(tmpdir(),'dna-queue-'))
  t.after(()=>rmSync(dir,{force:true,recursive:true}))
  const start=Date.parse('2026-12-16T17:55:00+08:00')
  let now=start
  class Clock extends Date {static now(){return now}}
  const clock=()=>now
  const advance=ms=>{now+=ms}
  const policy=Function('Date','return ('+src('src/game/launch.js')+')()')(Clock)
  const result={started:false,launchRetries:0,ended:null}
  const calls=[],events=[]
  const job=randomUUID()
  const task=new RunProgress(job,{mode,waves:1},{dir,clock})
  const progress=p=>{
    events.push({time:now,...p})
    task.update(p)
  }
  const run=(page,extra={})=>policy.wait({
    call:async(name,a)=>{
      calls.push({name,...a})
      if(name==='preview_snapshot')return {accessibilityTree:'- button "免费排队" [ref=join]\n- generic [ref=enter]: 立即进入\n- button "取消排队" [ref=cancel]'}
      if(name!=='preview_act')assert.fail('排队期间不允许 '+name)
    },
    ui:async()=>page(now-start),sleep:advance,progress,result,tabId:'test',url:'cloud',checkOwner:async()=>{},
    ...extra
  })
  return {run,clock,advance,dir,job,result,task,events,calls}
}

test('排队跨整点超过原启动上限，持续保存心跳，不刷新、不重置额度，只在明确到号后点一次',async t=>{
  const {run,clock,dir,job,task,calls,result,events}=setup(t)
  const join=render(['当前需要排队','免费排队','购买加速'])
  const queue=render(waiting,ready)
  const admit=render(admitted)
  await run(ms=>{
    if(ms<=8000)return join
    if(ms<38*60000){
      if(ms>=15000)assert.equal(progressStatus({job},dir,clock()).running,true)
      if(ms>=20000&&ms<23500)return 'waiting'
      if(ms>=35000&&ms<44000)return '游戏启动失败'
      return queue
    }
    if(ms<38*60000+5000)return admit
    return 'ready'
  })
  assert.deepEqual(calls.filter(c=>c.name==='preview_act').map(c=>c.locator),['aria-ref=join','aria-ref=enter'])
  assert.ok(events.some(e=>e.queue?.ahead===1234&&e.stage.includes('12分钟')))
  for(let i=1;i<events.length;i++)assert.ok(events[i].time-events[i-1].time<=18000)
  assert.ok(result.queue.waitedSeconds>=38*60)
  assert.equal(result.queue.state,'entered')
  assert.equal(result.launchRetries,0)
  assert.equal(result.started,true)
  assert.equal(task.view.rounds,0)
  assert.equal(task.view.remainingRounds,3)
  assert.equal(task.view.spent,0)
  task.finish({...result,ok:true})
})

test('排队上限按实际时钟计算，界面闪烁和人数变化不续期，超时单独暂停',async t=>{
  const {run,result,task,calls}=setup(t)
  const queue=render(waiting)
  await assert.rejects(run(ms=>ms>14000&&ms<20000?'waiting':{...queue,ahead:100-Math.floor(ms/1000)},
    {maxQueueMinutes:1}),/排队达到/)
  assert.ok(result.queue.waitedSeconds>=60&&result.queue.waitedSeconds<64)
  assert.equal(result.queue.state,'timeout')
  assert.equal(result.started,false)
  assert.equal(result.ended,null)
  assert.equal(calls.length,0)
  const p=task.finish({...result,ok:false,error:'云游戏排队达到等待上限'})
  assert.equal(p.state,'paused')
  assert.match(p.stage,/排队/)
  assert.equal(p.pending,undefined)
})

test('排队期间的中止、接管、验证、按钮变更和不唯一都不能触发重进或多点',async t=>{
  const q=render(waiting),admit=render(admitted)
  for(const next of ['云游戏排队已中止','需要本人在官网完成登录或验证','需要检查云游戏占用或时长']){
    const {run,calls,task}=setup(t)
    await assert.rejects(run(ms=>ms<5000?q:next),new RegExp(next))
    assert.equal(calls.length,0)
    task.finish({ok:false,error:next})
  }
  for(const flag of ['接管','变更','歧义']){
    const {run,task,calls}=setup(t)
    let tick=0
    const work=()=>run(()=>++tick===1?admit:'ready',{
      checkOwner:()=>{if(tick===1&&flag==='接管')throw Error('已接管')},
      ...(flag==='歧义'?{call:async name=>{
        assert.equal(name,'preview_snapshot')
        return {accessibilityTree:'- button "立即进入" [ref=a]\n- button "立即进入" [ref=b]'}
      }}:{})
    })
    if(flag==='接管')await assert.rejects(work(),/接管/)
    else await work()
    assert.ok(!calls.some(c=>c.name==='preview_act'))
    task.finish({ok:true})
  }
})

test('跨 MCP 连接查询只读队列，结束和断开均保留上次执行进度',t=>{
  for(const entered of [true,false]){
    const {dir,clock,job,task}=setup(t)
    task.finish({ok:true})
    const check=new BrowserJob({mode:'mod',target:'羽蛇之昂扬',execute:false},{dir,clock:()=>clock()+100})
    try{
      const queue={state:'waiting',startedAt:new Date(clock()).toISOString(),ahead:25,waitedSeconds:0}
      check.report({stage:'云游戏排队中，前方 25 人',queue})
      const p=progressStatus({},dir,clock()+100)
      assert.ok(p.running&&p.progress.readOnly)
      assert.equal(p.progress.queue.ahead,25)
      assert.equal(latestProgress({},dir,clock()+100).job,job)
      if(entered)check.report({stage:'已进入',queue:{...queue,state:'entered'}})
    }finally{check.expire()}
    assert.equal(progressStatus({},dir,clock()+100).progress.job,job)
  }
})

test('四个云游戏工具共享排队时限，错误参数在打开浏览器或查询攻略前拒绝',()=>{
  const tools=['commission','gold_mod','graduation_step','graduation_run']
  const messages=[{method:'tools/list',id:0},...tools.map((name,i)=>({method:'tools/call',id:i+1,
    params:{name,arguments:{maxQueueMinutes:0,...[{mode:'daily'},{target:'羽蛇之昂扬'},{character:'贝雷'},{character:'贝雷'}][i]}}}))]
  const p=spawnSync(process.execPath,['server.mjs'],{cwd:new URL('../',import.meta.url),encoding:'utf8',timeout:5000,
    input:messages.map(x=>JSON.stringify(x)).join('\n')+'\n'})
  assert.equal(p.status,0,p.stderr)
  const [list,...errors]=p.stdout.trim().split('\n').map(x=>JSON.parse(x)).sort((a,b)=>a.id-b.id).map(x=>x.result)
  for(const t of list.tools)assert.equal(!!t.inputSchema.properties.maxQueueMinutes,tools.includes(t.name))
  for(const x of errors)assert.ok(x.isError&&x.content[0].text.includes('maxQueueMinutes'))
  assert.equal(launch.limit(),60)
  assert.equal(launch.limit(240),240)
  for(const x of [0,-5,241,1.5,'60',null])assert.throws(()=>launch.limit(x))
})

test('完整启动流程区分排队超时、本人接管和成功进入，等待不占日常时限',async()=>{
  for(const mode of ['timeout','human','enter']){
    const start=Date.parse('2026-12-16T17:59:00+08:00')
    let now=start,opens=0,launches=0,sideEffects=0,closes=0,boot=0
    class Clock extends Date {static now(){return now}}
    const timeout=(resolve,ms)=>{now+=ms;queueMicrotask(resolve)}
    const runner=Function('Date','setTimeout','return ('+src('runner.js')+')')(Clock,timeout)
    const ok=value=>({structuredContent:{value}})
    const tools={
      exec_command:async({cmd})=>({exit_code:0,output:cmd==='cat src/game/leave.js'?'async()=>true':src(cmd.slice(4))}),
      mcp__t3_code__preview_status:async()=>({structuredContent:{available:true,
        control:{owner:mode==='human'&&now>start+3000?'human':'agent'}}}),
      mcp__t3_code__preview_open:async()=>({structuredContent:{tabId:'tab'+(++opens)}}),
      mcp__t3_code__preview_resize:async()=>ok(true),
      mcp__t3_code__preview_navigate:async()=>ok(++launches),
      mcp__t3_code__t3_preview_close:async()=>ok(++closes),
      mcp__t3_code__preview_evaluate:async({expression:s})=>{
        if(s.includes('function readLobby(')){
          // The placeholder video briefly appears even though the queue remains.
          const flicker=now-start===4000
          const entered=mode==='enter'&&now-start>=21*60000
          return ok(render(flicker||entered?[]:waiting,ready,s))
        }
        sideEffects++
        if(s.includes('const status = window.dnaRun')){
          boot++
          assert.equal(Number(s.match(/deadline: (\d+)/)[1]),now+15*60000)
        }
        if(s.includes('const s = window.dnaRun;'))return ok({events:[],done:true,dailyComplete:true,finished:3})
        return ok(true)
      }
    }
    const r=await runner(tools,{mode:'daily',maxQueueMinutes:mode==='enter'?30:1})
    assert.equal(opens,1)
    assert.equal(launches,1)
    assert.equal(closes,mode==='human'?0:1)
    assert.equal(r.launchRetries,0)
    if(mode==='enter'){
      assert.ok(r.started&&r.ok&&r.closed&&r.ended)
      assert.equal(boot,1)
      assert.equal(r.queue.state,'entered')
      assert.ok(r.queue.waitedSeconds>=21*60)
    }else{
      assert.equal(sideEffects,0)
      assert.equal(r.failedAt,'queue')
      assert.equal(r.ended,null)
      assert.equal(r.queue.state,mode==='human'?'interrupted':'timeout')
    }
  }
})

test('排队后复核失败时不提交游戏操作，队列不会产生虚假待确认交易',t=>{
  const {dir,clock,task}=setup(t)
  task.finish({ok:true})
  const j=new BrowserJob({mode:'mod',target:'羽蛇之昂扬',element:'暗',execute:true,maxClues:20,
    verifyAfterQueue(){throw Error('排队期间毕业目标已变化')}},{dir,clock})
  try{
    j.report({stage:'云游戏排队中',queue:{state:'waiting',waitedSeconds:10}})
    assert.throws(()=>j.report({stage:'排队结束',queue:{state:'entered',waitedSeconds:20}}),/已变化/)
    assert.equal(j.progress.remainingClues,20)
    assert.equal(j.progress.rounds,0)
    assert.equal(j.progress.pending,undefined)
  }finally{j.expire()}
})

test('只有可见的空闲断开提示才确认断线，倒计时、隐藏弹窗和登录状态不能混用',()=>{
  const msg='由于您长时间未操作，连接已断开'
  assert.equal(render(['连接中断',msg],ready),'云游戏因长时间未操作断开连接')
  assert.equal(render(['由于您长时间未操作,','连接已断开'],ready),'云游戏因长时间未操作断开连接')
  assert.equal(render(['由于您长时间未操作,将在0s后退出游戏,进行任意操作后可继续游戏'],ready),'ready')
  assert.equal(render([{text:msg,hidden:true}],ready),'ready')
  assert.match(render([msg,'请重新登录'],ready),/登录/)
  assert.match(render([msg,'时长不足'],ready),/时长/)
})
