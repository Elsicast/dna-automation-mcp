// T3 functions.exec or the local dsh adapter. Only relay standard T3 preview tools.
async function dnaClient(tools,name,args={},progress,initial,{onFinish,cancelled}={}) {
  // A single awaited call owns the relay. Progress is local during multi-wave
  // runs. The terminal callback runs once, outside the browser-step loop.
  let result, error, local
  try {
    // Test capabilities before issuing an action. Never change transports
    // after a job has started. dsh already owns its initial MCP response.
    const campaign=name==='graduation_run'||name==='graduation_stop'
    const material=name==='commission'&&['调停','角色突破'].includes(args.mode)
    const batch=name==='commission'?args.waves>1:['gold_mod','graduation_step'].includes(name)&&(args.maxRounds>1||args.previewBase||args.previewAmplify||args.upgradeOnly)
    if(!initial && (campaign||material||batch||name==='gold_mod'||args.stockOnly || args.firstCopy || args.onlyMode || name==='status' || name==='graduation_plan' || name==='graduation_step') &&
        tools.mcp__dna__status && tools.exec_command && tools.write_stdin){
      const status=await tools.mcp__dna__status(name==='status'?args:{})
      // Older status readers reject the graduation 'blocked' state. The
      // current reader still validates the same receipt, without resuming it.
      const version=status.structuredContent?.version
      if((campaign||name==='gold_mod'||name==='graduation_step')&&!status.isError&&status.structuredContent?.running===false)
        local=await freshConnection()
      else if(name==='status'&&status.isError&&status.content?.[0]?.text==='任务进度不完整，请核对记录')
        local=await freshConnection()
      else if((campaign||material||batch||name==='graduation_plan')&&
          (!tools['mcp__dna__'+name]||!version||/^(?:1\.|2\.[012]\.|2\.3\.(?:\d|1\d|2[012])$)/.test(version)))
        local=await freshConnection()
      else if(!status.isError && status.structuredContent?.running===false &&
          (!status.structuredContent.version || args.firstCopy&&status.structuredContent.version==='1.9.0' ||
           (name==='graduation_step'||name==='graduation_plan')&&/^(?:1\.9\.[01]|2\.3\.(?:\d|1\d|2[012]))$/.test(status.structuredContent.version)))
        local=await freshConnection()
      else if(name==='status')initial=status.structuredContent
    }
    result=await relay()
  } catch(e) {
    error=e
  } finally {
    if(local)await local.close().catch(()=>{})
  }
  if(onFinish)await onFinish(result,error)
  if(error)throw error
  return result

  // Older T3 sessions may still have the previous MCP schema in memory.
  // Use the unmodified local entry point and the same browser relay and lock.
  async function freshConnection(){
    const {session_id}=await tools.exec_command({
      cmd:'exec node server.mjs --client-tty',tty:true,yield_time_ms:400})
    if(!session_id)throw Error('无法加载新版 DNA MCP，未发起任务')
    let id=0
    const send=(chars,wait=250)=>tools.write_stdin({session_id,chars,yield_time_ms:wait,max_output_tokens:64000})
    return {
      async call(name,args){
        const request={jsonrpc:'2.0',id:++id,method:'tools/call',params:{name,arguments:args}}
        // Allow the browser poll interval or OCR to finish in this read.
        // Otherwise an empty PTY poll can add five seconds per game frame.
        const step=args.value?.structuredContent?.value
        const wait=name!=='browser_step'?1800:step?.ocr?1300:step?.events?750:
          step==='waiting'||step==='游戏启动失败'?1150:250
        let response=await send(JSON.stringify(request)+'\n',wait),line=response.output
        const end=Date.now()+60000
        while(!line.includes('\n') && response.session_id && Date.now()<end){
          response=await send('')
          line+=response.output
        }
        const message=JSON.parse(line)
        if(message.id!==id || !message.result)throw Error('本地 DNA 服务回执异常，先核对进度')
        return message.result
      },
      close:()=>send('\n')
    }
  }

  async function relay() {
    const long=name==='commission'?args.waves>1||args.mode==='角色突破'&&!!args.need:args.execute===true&&(name==='graduation_run'||args.maxRounds>1)
    const supported=['preview_status','preview_open','preview_resize','preview_navigate','preview_evaluate',
      'preview_snapshot','preview_act','t3_preview_close']
    if (!['mod_info','game_info','commission','gold_mod','graduation_plan','graduation_step','graduation_run','graduation_stop','status'].includes(name)) throw new Error('不支持的 DNA 工具')
    const rpc = async (key,input)=>{
      const response=local?await local.call(key,input):await tools['mcp__dna__'+key](input)
      if (response.isError || !response.structuredContent) throw new Error(response.content?.[0]?.text || 'DNA 未连接')
      return response.structuredContent
    }
    let msg=initial ?? await rpc(name,args)
    if (msg.done===undefined) return msg
    const {job,run}=msg
    const step=data=>rpc('browser_step',{job,...(run&&{run}),...data})
    let tabId,lastProgress,lastQueue,lastNotice=0,seq=0,cancelSent=false
    while (!msg.done) {
      if (msg.job!==job || msg.run!==run || msg.seq!==++seq) throw new Error('控制请求无效')
      if(msg.name==='dna_wait'&&name==='graduation_run'&&!tabId){
        const ms=msg.args?.ms
        if(!Number.isInteger(ms)||ms<1||ms>15000)throw Error('等待时间无效')
        const end=Date.now()+ms
        while(!cancelled?.()&&Date.now()<end)await new Promise(r=>setTimeout(r,Math.min(500,end-Date.now())))
        msg=await step({seq,value:{},cancel:!!cancelled?.()})
        continue
      }
      if (!supported.includes(msg.name)) throw new Error('控制请求无效')
      if (msg.name==='preview_open' && (tabId || msg.args.reuseExistingTab!==false || msg.args.url)) throw new Error('只允许新建空白标签')
      if (msg.name==='preview_navigate' && msg.args.url!=='https://dna.yingxiong.com/cloudgame/') throw new Error('非云游戏地址')
      if (!['preview_open','preview_status'].includes(msg.name) && (!tabId || msg.args.tabId!==tabId))
        throw new Error('不得操作已有标签页')
      if(msg.progress?.stage){
        const p=msg.progress
        const key=JSON.stringify([p.stage,p.finished,p.rounds,p.spent,p.upgrades,p.pending])
        const due=Date.now()-lastNotice>=60000||p.queue&&p.queue.state!==lastQueue
        if(key!==lastProgress||due){
          if(progress)progress(p)
          else if(!long&&due&&typeof notify==='function')notify(p.summary||p.stage)
          if(due)lastNotice=Date.now()
          lastQueue=p.queue?.state
          lastProgress=key
        }
      }
      if(!cancelSent&&cancelled?.()&&msg.name!=='t3_preview_close'){
        cancelSent=true
        msg=await step({seq,cancel:true,value:{isError:true,structuredContent:{}}})
        continue
      }
      let out
      try {out=await tools['mcp__t3_code__'+msg.name](msg.args)}
      catch {out={isError:true}}
      const raw=out.structuredContent
      if (msg.name==='preview_open') tabId=raw?.tabId
      if (msg.name==='t3_preview_close'&&!out.isError&&name==='graduation_run')tabId=null
      // Pass only the required response fields to the local MCP server.
      let data={}
      if (msg.name==='preview_status') data={available:raw?.available,control:raw?.control,
        tabs:[raw,...(raw?.tabs??[])].filter(t=>t?.url?.startsWith('https://dna.yingxiong.com/cloudgame/'))
          .map(()=>({url:'https://dna.yingxiong.com/cloudgame/'}))}
      if (msg.name==='preview_open') data={tabId}
      if (msg.name==='preview_evaluate') data={value:raw?.value}
      if (msg.name==='preview_snapshot') data={accessibilityTree:(raw?.accessibilityTree||'').split('\n')
        .filter(line=>/退出游戏|返回主界面|textbox "请点击输入"|: 取消$|(?:免费|普通|加入|开始|确认|继续)排队|立即进入|进入游戏|确认进入|开始游戏/.test(line)).join('\n')}
      const value={isError:!!out.isError,structuredContent:data}
      const cancel=!cancelSent&&cancelled?.()
      if(cancel)cancelSent=true
      msg=await step({seq,value,...(cancel?{cancel:true}:{})})
    }
    // A controller stall can outlive the server's deadline. Never replay
    // the operation. Only release the tab opened by this relay, if still ours.
    if(msg.result?.expired && tabId && !msg.result.closed){
      try{
        const status=(await tools.mcp__t3_code__preview_status({tabId})).structuredContent
        const tab=[status,...(status?.tabs??[])].find(t=>t?.tabId===tabId && t.url?.startsWith('https://dna.yingxiong.com/cloudgame/'))
        if(tab && status.control?.owner==='agent' && status.control.ownedByCaller===true){
          const closed=await tools.mcp__t3_code__t3_preview_close({tabId})
          msg.result.closed=!closed.isError
        }
      }catch{msg.result.closed=false}
    }
    return msg.result
  }
}
