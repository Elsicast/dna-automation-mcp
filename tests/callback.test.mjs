import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,readFileSync,mkdtempSync,realpathSync,rmSync} from 'node:fs'
import {createRequire} from 'node:module'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {apply} from '../dsh-adapter.mjs'
import {BrowserJob} from '../src/runtime/bridge.mjs'

const source=readFileSync(new URL('../client.js',import.meta.url),'utf8')
const tool=data=>({structuredContent:data})
const step=(n,extra={})=>({job:'test',done:false,seq:n,name:'preview_status',args:{},
  progress:{summary:'已结算 '+(n-1),stage:'等待结算',finished:n-1},...extra})
const final={ok:true,ended:true,closed:true,progress:{state:'completed',finished:99,rounds:99,
  remainingRounds:0,summary:'扼守已完成，已核实 99/99 波'}}
test('旧 MCP 连接只在任务启动前选择新版进程，保留库存限制，错误不重放',async()=>{
  const client=Function('return ('+source+')')()
  for(const error of [false,true]){
    const calls=[]
    const tools={
      mcp__dna__status:async()=>tool({running:false}),
      mcp__dna__gold_mod:async()=>assert.fail('不能把受限请求交给旧连接'),
      exec_command:async({cmd})=>{assert.equal(cmd,'exec node server.mjs --client-tty');return {session_id:7}},
      write_stdin:async({session_id,chars})=>{
        assert.equal(session_id,7)
        if(chars==='\n'){calls.push('close');return {exit_code:0}}
        const {id,params}=JSON.parse(chars)
        calls.push(params.name)
        assert.equal(params.arguments.stockOnly,true)
        assert.equal(params.arguments.onlyMode,'驱离')
        return {output:JSON.stringify({id,result:error?{isError:true,content:[{text:'已停止'}]}:tool({done:true,result:final})})+'\n'}
      }
    }
    const run=client(tools,'gold_mod',{stockOnly:true,onlyMode:'驱离'})
    if(error)await assert.rejects(run,/已停止/)
    else assert.deepEqual(await run,final)
    assert.deepEqual(calls,['gold_mod','close'])
  }
})
test('旧版首件模式不支持补刷时，整套请求原样交给新版一次，不能删掉备选限制',async()=>{
  const client=Function('return ('+source+')')()
  const args={character:'贝雷',target:'羽蛇之昂扬',firstCopy:true,flexible:true,refill:true,execute:false}
  const calls=[]
  const tools={
    mcp__dna__status:async()=>tool({running:false,version:'1.9.1'}),
    mcp__dna__graduation_step:async()=>assert.fail('不能用旧版整套规划'),
    exec_command:async()=>({session_id:42}),
    write_stdin:async({chars})=>{
      if(chars==='\n')return {exit_code:0}
      const {id,params}=JSON.parse(chars)
      calls.push(params)
      return {output:JSON.stringify({id,result:tool({done:true,result:{ok:true}})})+'\n'}
    }
  }
  assert.equal((await client(tools,'graduation_step',args)).ok,true)
  assert.deepEqual(calls,[{name:'graduation_step',arguments:args}])
})

test('已有 1.9 连接、正在运行的任务和 dsh 回执都使用原连接',async()=>{
  const client=Function('return ('+source+')')()
  const tools={exec_command:()=>assert.fail('不可另开服务'),write_stdin:()=>assert.fail(),
    mcp__dna__status:async()=>tool({running:false,version:'1.9.0'})}
  assert.equal((await client(tools,'status')).version,'1.9.0')
  tools.mcp__dna__status=async()=>tool({running:true})
  assert.equal((await client(tools,'status')).running,true)
  assert.deepEqual(await client(tools,'gold_mod',{stockOnly:true},null,{done:true,result:final}),final)
})
function installedDsh(t){
  const bin=process.env.PATH.split(':').map(d=>join(d,'dsh')).find(existsSync)
  if(!bin){t.skip('未安装 dsh');return}
  return createRequire(realpathSync(bin))
}

test('T3 的 99 波只回调一次，局中不向模型推送，异常也能交还控制权',async()=>{
  for(const fail of [false,true]){
    const calls=[],notices=[]
    let now=0
    const client=Function('notify','Date','return ('+source+')')(x=>notices.push(x),{now:()=>now+=61000})
    const rpc={
      mcp__dna__commission:async()=>tool(step(1)),
      mcp__t3_code__preview_status:async()=>tool({available:true}),
      mcp__dna__browser_step:async({seq})=>{
        if(fail&&seq===32)throw Error('中断')
        return tool(seq<99?step(seq+1):{done:true,result:final})
      }
    }
    const task=client(rpc,'commission',{mode:'扼守',waves:99},undefined,undefined,
      {onFinish:(r,e)=>calls.push([r?.progress.rounds,e?.message])})
    if(fail)await assert.rejects(task,/中断/)
    else assert.equal(await task,final)
    assert.deepEqual(calls,[fail?[undefined,'中断']:[99,undefined]])
    assert.deepEqual(notices,[])
  }
})

test('dsh 按原会话登记 99 波，立即交还编号，只有结束或中断才交付一份结果',async()=>{
  for(const kind of ['normal','failure','cancel','refuse','short']){
    const agent={id:'owner'},toolSet={},signal=new AbortController().signal
    let hook,hooks,starts=0,registers=0,checkpoints=0,lastProgress
    const gate=Promise.withResolvers()
    const jobs={start(spec){
      registers++
      assert.equal(spec.owner,agent.id)
      if(kind==='refuse')throw Error('busy')
      hooks=spec.run({updateProgress:p=>{lastProgress=p}})
      return 'dna-local'
    }}
    const names=['mcp__t3_code__preview_status','mcp__dna__browser_step','job_output']
    apply({on:(k,h)=>{hook=h},get:k=>k==='jobs'?jobs:null,tools:{
      definitions:()=>names.map(name=>({name})),
      execute:async input=>{
        assert.equal(input.agent,agent)
        assert.equal(input.toolSet,toolSet)
        const call=input.calls[0]
        let data
        if(call.name===names[0]){
          await gate.promise
          data={available:true}
        }else{
          const a=JSON.parse(call.arguments)
          checkpoints++
          assert.equal(!!a.cancel,kind==='cancel')
          if(kind==='failure')throw Error('失联')
          data=checkpoints===99||a.cancel?{done:true,result:a.cancel?{ok:false}:final}:step(checkpoints+1)
        }
        return {results:[{result:{value:tool(data)}}]}
      }
    }})
    const isMod=kind==='failure'
    const exec={name:isMod?'mcp__dna__gold_mod':'mcp__dna__commission',callId:'abc',
      arguments:isMod?{execute:true,maxRounds:99}:{mode:'扼守',waves:kind==='short'?1:99},agent,signal,toolSet}
    if(['short','refuse'].includes(kind))gate.resolve()
    const answer=await hook(exec,async()=>{starts++;return {value:tool(step(1))}})
    const data=answer.value.structuredContent
    if(hooks){
      assert.equal(data.background,true)
      assert.equal(data.job,'test')
      assert.equal(data.jobId,'dna-local')
      assert.equal(checkpoints,0)
      if(kind==='cancel')hooks.cancel()
      gate.resolve()
      const output=await hooks.done
      assert.equal(output.status,kind==='normal'?'completed':kind==='failure'?'failed':'killed')
      assert.equal(JSON.parse(output.result).job,'test')
      if(kind==='normal'){
        assert.equal(JSON.parse(output.result).rounds,99)
        assert.equal(lastProgress,'已结算 98')
      }
    }else assert.equal(data,final)
    assert.equal(registers,kind==='short'?0:1)
    assert.equal(starts,1)
    assert.equal(checkpoints,['cancel','failure'].includes(kind)?1:99)
  }
})

test('服务超时后仅允许原步骤取回一次中断记录，迟交的响应不会继续执行',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'dna-stale-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const job=new BrowserJob({mode:'驱离',waves:1},{dir})
  const request=await job.next()
  job.expire()
  await assert.rejects(job.next({seq:request.seq+1,value:tool({available:true})}),/过期/)
  const reply={seq:request.seq,value:tool({available:true})}
  const msg=await job.next(reply)
  assert.equal(msg.done,true)
  assert.equal(msg.result.expired,true)
  assert.equal(msg.result.progress.state,'interrupted')
  assert.equal(msg.result.progress.rounds,0)
  assert.equal(job.sequence,request.seq)
  await assert.rejects(job.next(reply),/过期/)
})

test('过期回执只回收本客户端打开且仍由自己控制的云游戏标签',async()=>{
  const client=Function('return ('+source+')')()
  for(const who of ['self','human','other','moved']){
    const closed=[],calls=[]
    const initial=step(1,{name:'preview_open',args:{reuseExistingTab:false}})
    const tools={
      mcp__t3_code__preview_open:async()=>tool({tabId:'mine'}),
      mcp__t3_code__preview_status:async()=>tool({control:{owner:who==='human'?'human':'agent',ownedByCaller:who!=='other'},
        tabs:[{tabId:'mine',url:who==='moved'?'about:blank':'https://dna.yingxiong.com/cloudgame/'}]}),
      mcp__t3_code__t3_preview_close:async a=>{closed.push(a.tabId);return tool({})},
      mcp__dna__browser_step:async a=>{calls.push(a.seq);return tool({done:true,result:{ok:false,expired:true}})}
    }
    const result=await client(tools,'gold_mod',{},undefined,initial)
    assert.equal(result.ok,false)
    assert.deepEqual(calls,[1])
    assert.deepEqual(closed,who==='self'?['mine']:[])
  }
})

test('取消后不再申请开游戏，原进度按中断处理',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'dna-cancel-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const job=new BrowserJob({mode:'探险',waves:99},{dir})
  const first=await job.next()
  const msg=await job.next({seq:first.seq,cancel:true,value:tool({available:true})})
  assert.equal(msg.done,true)
  assert.equal(msg.result.started,false)
  assert.match(msg.result.error,/已停止/)
  assert.equal(msg.result.progress.state,'interrupted')
})

test('T3 Code 的 dsh ACP 只记录原始调用和终态，停止时原任务收到一次取消',async t=>{
  const local=installedDsh(t)
  if(!local)return
  const {Context}=local('@deepseek-ai/cordis')
  const {ToolsService}=local('@deepseek-ai/dsh-tools')
  const native=local('@deepseek-ai/dsh-tool-executor-native')
  const {ACP_APP_STARTUP_SERVICE}=local('@deepseek-ai/dsh-acp-app')
  for(const mode of ['commission','graduation_step','graduation_run','stop']){
    const ctx=new Context(),events=[],turn=new AbortController()
    const entered=Promise.withResolvers(),release=Promise.withResolvers()
    ctx.provide('systemPrompt',{tools(){}})
    ctx.provide(ACP_APP_STARTUP_SERVICE,{accepted:true})
    let backgrounds=0,starts=0,acks=0,stops=0
    ctx.provide('jobs',{start(){backgrounds++;throw Error('ACP 不另开后台任务')}})
    const tools=new ToolsService(ctx)
    native.apply(ctx)
    apply(ctx)
    const name='mcp__dna__'+(mode==='stop'?'commission':mode)
    const definitions={
      [name]:()=>{starts++;return step(1)},
      job_output:()=>assert.fail('不轮询'),
      'mcp__t3-code__preview_status':async()=>{
        if(acks===3){entered.resolve();await release.promise}
        return {available:true}
      },
      mcp__dna__browser_step:({cancel,seq})=>{
        acks++
        if(cancel){stops++;return {done:true,result:{ok:false,closed:true}}}
        return seq===99?{done:true,result:final}:step(seq+1)
      }}
    for(const [toolName,execute] of Object.entries(definitions)){
      tools.register({name:toolName,description:'test',parameters:{type:'object'},
        output:{schema:{type:'object'},render:(_,v)=>v.content},
        execute:async a=>({content:[{type:'text',text:'ok'}],structuredContent:await execute(a)})})
    }
    const args=mode==='graduation_run'?{character:'贝雷',execute:true}:
      mode==='graduation_step'?{character:'贝雷',execute:true,maxRounds:99}:{mode:'扼守',waves:99}
    const agent={id:'test',ctx,session:{append:name=>{events.push(name);return {seq:events.length}}}}
    const task=tools.execute({agent,calls:[{type:'tool-call',id:'main',name,arguments:JSON.stringify(args)}],
      log:{turn:1,step:1},signal:turn.signal})
    await entered.promise
    assert.deepEqual(events,['tool/call'])
    if(mode==='stop')turn.abort()
    release.resolve()
    const batch=await task
    assert.equal(starts,1)
    assert.equal(backgrounds,0)
    assert.deepEqual(events,['tool/call','tool/result'])
    assert.equal(acks,mode==='stop'?4:99)
    assert.equal(stops,mode==='stop'?1:0)
    if(mode!=='stop')assert.deepEqual(batch.results[0].result.value.structuredContent,final)
  }
})

test('本机 dsh 任务服务只在结算时唤醒原会话一次，忙时只投递一次',async t=>{
  const local=installedDsh(t)
  if(!local)return
  const {Context}=local('@deepseek-ai/cordis')
  const Registry=local('@deepseek-ai/dsh-jobs-local').default
  const controller=local('@deepseek-ai/dsh-tool-jobs')
  for(const status of ['idle','running']){
    const events=[],notices=[],registered=[],ctx=new Context()
    const agent={id:'test',status,ctx,session:{append:name=>events.push(name)},
      followup:m=>notices.push(['wake',m]),inject:m=>notices.push(['inject',m])}
    ctx.provide('agents')
    ctx.set('agents',{get:id=>id===agent.id?agent:undefined})
    const jobs=new Registry(ctx,Registry.Config({}))
    let hook
    const gate=Promise.withResolvers(),turn=new AbortController()
    const adapter={jobs,get:key=>key==='jobs'?jobs:ctx.get(key),
      on:(name,fn)=>{if(name==='tools/execute')hook=fn},
      systemPrompt:{section(){},getSectionOrder(){}},
      tools:{register:t=>registered.push(t.name),
        definitions:()=>[...registered,'mcp__dna__browser_step','mcp__t3_code__preview_status'].map(name=>({name})),
        execute:async({calls,signal})=>{
          await gate.promise
          signal.throwIfAborted()
          const seq=JSON.parse(calls[0].arguments).seq
          const data=!seq?{available:true}:seq===99?{done:true,result:final}:step(seq+1)
          return {results:[{result:{value:tool(data)}}]}
        }}}
    controller.apply(adapter,{})
    apply(adapter)
    const receipt=await hook({name:'mcp__dna__commission',arguments:{mode:'扼守',waves:99},
      agent,toolSet:{},signal:turn.signal,callId:'origin'},async()=>({value:tool(step(1))}))
    turn.abort()
    const {jobId}=receipt.value.structuredContent
    assert.equal(jobs.list(agent.id)[0].id,jobId)
    assert.equal(notices.length,0)
    gate.resolve()
    await new Promise(resolve=>setImmediate(resolve))
    assert.deepEqual(events,['job/registered','job/settled'])
    assert.equal(notices.length,1)
    assert.equal(notices[0][0],status==='idle'?'wake':'inject')
    assert.match(notices[0][1].content[0].text,/99\/99/)
    assert.equal(jobs.list(agent.id)[0].status,'completed')
  }
})

for(const version of ['2.2.1','2.3.0','2.3.1','2.3.2','2.3.3','2.3.4','2.3.5','2.3.6','2.3.7','2.3.8','2.3.9','2.3.10','2.3.11','2.3.12','2.3.13','2.3.14','2.3.15','2.3.16','2.3.17','2.3.18','2.3.19','2.3.20','2.3.21','2.3.22']) test('旧连接仅重读原编号，'+version+' 续跑请求只转发给修复版一次',async()=>{
  const client=Function('return ('+source+')')()
  const calls=[]
  const tools={
    mcp__dna__status:async()=>({isError:true,content:[{text:'任务进度不完整，请核对记录'}]}),
    mcp__dna__graduation_run:async()=>assert.fail('旧版会把补刷失败算在密函上'),
    exec_command:async()=>({session_id:41}),
    write_stdin:async({chars})=>{
      if(chars==='\n')return {exit_code:0}
      const {id,params}=JSON.parse(chars)
      calls.push(params)
      const out=params.name==='status'?{running:false,version:'2.3.12',progress:{state:'blocked'}}:{done:true,result:final}
      return {output:JSON.stringify({id,result:tool(out)})+'\n'}
    }
  }
  assert.equal((await client(tools,'status',{job:'prior'})).progress.state,'blocked')
  tools.mcp__dna__status=async()=>tool({running:false,version})
  const args={character:'贝雷',execute:true,waves:100,resume:'prior'}
  assert.deepEqual(await client(tools,'graduation_run',args),final)
  assert.deepEqual(calls,[{name:'status',arguments:{job:'prior'}},{name:'graduation_run',arguments:args}])
})
