// Cordis adapter for the local dsh ACP profile. Preserve dsh tool permissions,
// caller scope, abort and the normal MCP / preview tool dispatch path.
import { readFileSync } from 'node:fs'
const run = Function('return (' + readFileSync(new URL('client.js',import.meta.url),'utf8') + ')')()
export const name='automation-dna'
export const inject=['tools']

function receipt(first,result) {
  const content=[{type:'text',text:JSON.stringify(result)}]
  return {...first,content,value:{content,structuredContent:result}}
}

// Keep the completion small enough to deliver inline. The full report stays
// on the DNA job. Only the session that started the job gets a settlement.
function settlement(job,result,killed) {
  const p=result?.progress??{}
  const status=killed?'killed':p.pending?'failed':result?.ok||p.state==='paused'?'completed':'failed'
  const detail=killed?'已停止':p.stage??(result?.ok?'已结束':'连接中断，请核对进度')
  const output={job,state:p.state,summary:p.summary,rounds:p.rounds,finished:p.finished,
    remainingRounds:p.remainingRounds,spent:p.spent,remainingClues:p.remainingClues,pending:p.pending,
    rotation:p.rotation,unusedAfterRefresh:p.unusedAfterRefresh,ended:result?.ended,closed:result?.closed,
    next:'查 dna.status 的原任务编号，按实报账。待核实时禁止重复出战或购买。'}
  return {status,detail,result:JSON.stringify(output)}
}

export function apply(ctx) {
  ctx.on('tools/execute',async (exec,next)=>{
    if (!['mcp__dna__gold_mod','mcp__dna__commission','mcp__dna__graduation_step','mcp__dna__graduation_run'].includes(exec.name)) return next()
    if(exec.name==='mcp__dna__graduation_run'&&exec.arguments.execute!==true)return next()
    const available=ctx.tools.definitions(exec.agent,exec.toolSet).map(t=>t.name)
    const t3=available.find(n=>/^mcp__t3[-_]code__preview_status$/.test(n))
    if (!t3 || !available.includes('mcp__dna__browser_step'))
      throw new Error('本会话没有 T3 共享浏览器或 DNA MCP 接口，请在 T3 dsh 中运行。')
    const first=await next()
    if (first.isError || first.value?.structuredContent?.done!==false) return first
    let sub=0,handle,cancelled=false,signal=exec.signal
    const invoke=async (tool,args)=>{
      const called=tool.replace(/^mcp__t3_code__/,t3.slice(0,-'preview_status'.length))
      if (!available.includes(called)) throw new Error('缺少工具 '+called)
      const batch=await ctx.tools.execute({
        calls:[{type:'tool-call',id:exec.callId+':dna:'+(++sub),name:called,arguments:JSON.stringify(args)}],
        agent:exec.agent,toolSet:exec.toolSet,signal
      })
      const result=batch.results[0]?.result
      if (!result || result.isError) throw new Error(result?.error?.message || '工具调用中断')
      return result.value
    }
    const tools=new Proxy({}, {get:(_,key)=>args=>invoke(key,args)})
    let lastLog=0,lastQueue
    const progress=p=>{
      if(handle)handle.updateProgress(p.summary||p.stage)
      if((p.summary||p.queue)&&(Date.now()-lastLog>=60000||p.queue&&p.queue.state!==lastQueue)){
        lastLog=Date.now()
        lastQueue=p.queue?.state
        ctx.logger?.info?.(p.summary||p.stage)
      }
    }
    const initial=first.value.structuredContent, name=exec.name.slice('mcp__dna__'.length)
    const start=onFinish=>run(tools,name,exec.arguments,progress,initial,{cancelled:()=>cancelled,onFinish})
    const long=name==='commission'?exec.arguments.waves>1||exec.arguments.mode==='角色突破'&&!!exec.arguments.need:
      exec.arguments.execute===true&&(name==='graduation_run'||exec.arguments.maxRounds>1)
    if(long&&ctx.get?.('acpAppStartup')?.accepted){
      // T3 Code owns the ACP prompt and the shared tab. Keep that one tool
      // open so the result belongs to its original turn even on an idle host.
      // Internal calls have no session log and never request a model step.
      const stop=()=>{
        cancelled=true
        // Allow only cancellation acknowledgement and cleanup after Stop.
        signal=new AbortController().signal
      }
      if(exec.signal?.aborted)stop()
      else exec.signal?.addEventListener('abort',stop,{once:true})
      try{
        const result=await start((r,error)=>{
          ctx.logger?.info?.(r?.progress?.summary??(error?'DNA 控制端中断，按原任务核对':'DNA 任务结束'))
        })
        return receipt(first,result)
      }finally{
        exec.signal?.removeEventListener('abort',stop)
      }
    }
    const jobs=long&&exec.agent?.id&&ctx.get?.('jobs')
    if(jobs&&available.includes('job_output')){
      let started=false
      try {
        const jobId=jobs.start({
          kind:'dna',owner:exec.agent.id,label:'二重螺旋 '+(name==='graduation_run'?exec.arguments.character+'毕业':
            name==='commission'?exec.arguments.mode+(exec.arguments.waves?' '+exec.arguments.waves+' 波':'按库存补齐'):'密函最多 '+exec.arguments.maxRounds+' 场'),
          toolCall:{callId:exec.callId,rootCallId:exec.rootCallId??exec.callId},
          run(job){
            started=true
            handle=job
            // The registry owns cancellation once the invoking tool returns.
            // Keep the relay alive through the final acknowledgement and cleanup.
            signal=new AbortController().signal
            // Register before the first browser call. On cancellation the next
            // relay acknowledgement asks the runner to unwind and close its tab.
            const done=Promise.resolve().then(start).then(
              result=>settlement(initial.job,result,cancelled),
              ()=>settlement(initial.job,null,cancelled))
            return {done,cancel(){cancelled=true}}
          }
        })
        return receipt(first,{background:true,job:initial.job,jobId,
          message:'已交给 dsh 后台运行。请保留本会话，结束或中断时自动通知。无需轮询、等待或重新启动。'})
      }catch(e){
        // A controller can decline admission before run(). Fall back to this
        // exact pending request. Never dispatch it a second time.
        if(started)throw e
        ctx.logger?.warn?.('无法登记后台任务，保持一次工具调用等待结果')
      }
    }
    return receipt(first,await start())
  })
}
