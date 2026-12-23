// Shared by all cloud operations. Only the public queue counters leave the page.
function cloudLaunch(){
  const queueMinutes={type:'integer',minimum:1,maximum:240,default:60,
    description:'云游戏排队上限，单位为分钟。默认 60。原标签页等候，不买加速，进游戏后另算任务时限。'}
  function limit(value=queueMinutes.default){
    if(!Number.isInteger(value)||value<queueMinutes.minimum||value>queueMinutes.maximum)
      throw Error('maxQueueMinutes 须为 1 至 240 的整数')
    return value
  }

  // This function is serialized into the T3 tab. A loading video may play behind
  // a queue or account dialog. Read visible text nodes in order, including spans.
  function readLobby(){
    if(location.origin!=='https://dna.yingxiong.com')return '离开官网'
    const words=[]
    const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT)
    for(let node; (node=walker.nextNode());){
      const el=node.parentElement
      if(!el||!node.data.trim()||/^(SCRIPT|STYLE|NOSCRIPT)$/.test(el.tagName))continue
      const b=el.getBoundingClientRect()
      if(!b.width||!b.height||b.right<=0||b.x>=innerWidth||b.bottom<=0||b.y>=innerHeight)continue
      if(el.checkVisibility&&!el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))continue
      words.push(node.data.normalize('NFKC').replace(/\s/g,''))
    }
    const text=words.join('')
    if(/验证码登录|获取验证码|拖动滑块|安全验证|用户协议与隐私保护|请重新登录|登录已失效/.test(text))return '需要本人在官网完成登录或验证'
    if(/强制登录|其他设备正在|时长不足|时长已用完/.test(text))return '需要检查云游戏占用或时长'
    if(/由于您长时间未操作,?连接已断开/.test(text))return '云游戏因长时间未操作断开连接'
    if(/排队已(?:失败|超时|过期|取消|失效)|已(?:退出|取消)排队|已(?:经)?过号|排队资格已失效/.test(text)||
      words.some(w=>/^排队(?:失败|超时|过期|失效)(?:$|[!,。])/.test(w)))return '云游戏排队已中止'
    const admitted=/排队(?:已)?(?:完成|成功|结束)(?!后|时)|已(?:经)?排到|轮到[您你]|成功分配(?:到)?(?:云机|设备)|已[为给][您你]分配/.test(text)
    const join=words.find(w=>/^(?:免费|普通|加入|开始|确认|继续)排队$/.test(w))
    const enter=words.find(w=>/^(?:立即进入|进入游戏|确认进入|立即进入游戏|开始游戏)$/.test(w))
    const number=m=>m&&/^\d[\d,]*$/.test(m[1])?Number(m[1].replace(/,/g,'')):null
    const ahead=number(text.match(/(?:前方|前面|前边)(?:排队人数|排队|等待)?(?:尚有|还有|还剩|剩余|有|共)?[:约为]*([\d,]{1,9})(?:人|位|名)/))
    const position=number(text.match(/(?:排在|排队位置|排队序号|排队排名|当前排名|当前位于|当前排队第|队列位置)[:为第]*([\d,]{1,9})/))
    const eta=text.match(/(?:预计|预估)(?:还需|需|剩余)?(?:等待|排队)?(?:时长|时间)?[:约为需]*((?:少于|小于|大于|超过|[<>])?(?:\d{1,3}:\d{2}(?::\d{2})?|(?:\d{1,4}(?:-\d{1,4})?(?:小时|分钟|分|秒)){1,3}))/)?.[1]??null
    const waiting=/正在排队|排队中|排队等待|排队人数|排队进度|排队位置|当前排队|排队序号|取消排队|退出排队|等待排队|等待分配(?:云机|设备)|队列中|队列位置|正在为[您你]排队/.test(text)||
      ahead!==null||position!==null||eta!==null&&/排队|等待/.test(text)
    const video=document.querySelector('video')
    const streaming=video&&video.readyState>=2&&!video.paused&&video.videoWidth
    if((!admitted&&waiting)||join||(admitted&&(!streaming||enter))){
      // Never infer consent to buy a pass, pay for priority or accept a generic dialog.
      const button=admitted?enter:join
      const paid=/购买|付费|扣除|扣费|支付|充值|开通|消耗|使用加速|极速通道/.test(text)
      const safe=button&&(!paid||button==='免费排队'&&!/扣除|扣费|支付|消耗/.test(text))
      return {phase:admitted?'admit':join?'join':'queue',ahead,position,eta,button:safe?button:null}
    }
    if(streaming)return 'ready'
    if(/购买时长/.test(text))return '需要检查云游戏占用或时长'
    if(/游戏启动失败[，,。!]*请重试/.test(text))return '游戏启动失败'
    return 'waiting'
  }

  const expression='('+readLobby.toString()+')()'
  async function wait({call,ui,sleep,progress,tabId,url,result,maxQueueMinutes,checkOwner}){
    const minutes=limit(maxQueueMinutes)
    const actions=new Set()
    let since,deadline,lastReport=0,lastPhase,failedTicks=0,bootTicks=0
    const read=()=>ui(expression)
    const report=async(state,stage,details={})=>{
      const now=Date.now()
      result.queue={state,startedAt:new Date(since).toISOString(),waitedSeconds:Math.floor((now-since)/1000),
        limitMinutes:minutes,...details}
      if(state===lastPhase&&now-lastReport<15000)return
      await progress({stage,queue:result.queue})
      lastReport=now
      lastPhase=state
    }
    async function respond(page){
      if(!page.button||actions.has(page.phase))return
      const {accessibilityTree}=await call('preview_snapshot',{tabId,includeImage:false})
      const matches=accessibilityTree.split('\n').filter(row=>row.includes('[ref=')&&
        (row.trim().endsWith(': '+page.button)||row.includes('"'+page.button+'"')))
      const ref=matches.length===1&&matches[0].match(/\[ref=([^\]]+)\]/)?.[1]
      if(!ref)return
      await checkOwner()
      const fresh=await read()
      if(fresh?.phase!==page.phase||fresh.button!==page.button||Date.now()>=deadline)return
      actions.add(page.phase)
      await call('preview_act',{tabId,action:'click',locator:'aria-ref='+ref,timeoutMs:4000})
    }

    await progress({stage:'等待云游戏画面'})
    while(bootTicks<100){
      await sleep(lastPhase==='waiting'?3000:1000)
      await checkOwner()
      let page=await read()
      // Do not mistake a single flicker of the queue overlay for admission.
      if(page==='ready'&&since!==undefined){
        await sleep(1000)
        await checkOwner()
        page=await read()
      }
      const now=Date.now()
      if(page==='ready'){
        result.started=true
        result.ended=false
        if(since!==undefined)await report('entered','排队结束，已收到云游戏画面')
        return
      }
      if(['queue','admit','join'].includes(page?.phase)){
        if(since===undefined){since=now;deadline=since+minutes*60000}
        bootTicks=failedTicks=0
        if(now>=deadline){
          await report('timeout','排队达到 '+minutes+' 分钟上限，未进游戏')
          throw Error('云游戏排队达到等待上限，未进游戏')
        }
        const {ahead,position,eta}=page
        const state=page.phase==='admit'?'admitting':'waiting'
        const stage=[state==='admitting'?'已排到，等待云游戏进入':'云游戏排队中',
          '已等 '+Math.floor((now-since)/60000)+' 分钟',
          ahead!=null?'前方 '+ahead+' 人':position!=null?'第 '+position+' 位':null,
          eta?'预计等待 '+eta:null].filter(Boolean).join('，')
        await report(state,stage,{ahead,position,eta})
        await respond(page)
        continue
      }
      if(page==='云游戏排队已中止'){
        since??=now
        await report('ended',page)
        throw Error(page)
      }
      if(page!=='waiting'&&page!=='游戏启动失败')throw Error(page||'未识别云游戏启动状态')
      bootTicks++
      if(since!==undefined){
        // Allow the stream to connect after the queue vanishes. A brief blank
        // frame must not renew the queue budget or cause a reload.
        await report('loading','排队后等待云游戏画面')
        if(page==='游戏启动失败'&&++failedTicks>12)throw Error('排队后云游戏启动失败，未重新排队')
        if(page==='waiting')failedTicks=0
        continue
      }
      if(page==='游戏启动失败'){
        const delay=[12,24][result.launchRetries]
        if(!delay)throw Error('云游戏连续启动失败，尚未进入游戏，请稍后再试')
        if(!failedTicks)await progress({stage:'云游戏启动失败，等待 '+delay+' 秒后重试'})
        if(++failedTicks>delay){
          result.launchRetries++
          failedTicks=0
          await call('preview_navigate',{tabId,url,timeoutMs:18000})
        }
      }else{
        failedTicks=0
        if(bootTicks%15===0)await progress({stage:'等待云游戏画面'})
      }
    }
    throw Error('未等到云游戏视频，尚未进入游戏')
  }
  return {queueMinutes,limit,readLobby,wait}
}
