// Entry point for T3 Code's functions.exec. Each run owns one new preview tab.
async function runDna(tools, request = {mode: 'daily'}, progress) {
  // Direct T3 calls (including the existing daily schedule) use the same writer as dsh.
  if(!tools.dnaRecognize && typeof tools.mcp__dna__commission==='function' && !['mod','asset'].includes(request.mode)){
    const r=await tools.exec_command({cmd:'cat client.js',max_output_tokens:6000})
    if(r.exit_code!==0)throw Error('无法读取 DNA 客户端')
    return eval('('+r.output+')')(tools,'commission',request,progress)
  }
  progress??=()=>{}
  const url = 'https://dna.yingxiong.com/cloudgame/'
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
  let cleaning=false
  const call = async (name, args) => {
    if(!cleaning&&tools.dnaCancelled?.())throw new Error('后台任务已停止')
    const out = await tools['mcp__t3_code__' + name](args)
    if(!cleaning&&out.isError&&tools.dnaCancelled?.())throw new Error('后台任务已停止')
    if (out.isError || !out.structuredContent) throw new Error(name + ' 操作失败')
    return out.structuredContent
  }
  // The in-memory session is provided only by the local graduation controller.
  // A tab id is never accepted from the tool arguments or a saved checkpoint.
  const session=tools.dnaSession, reuse=session?.tabId
  const status = await call('preview_status', reuse?{tabId:reuse}:{})
  if(tools.dnaCancelled?.())return {ok:false,started:false,ended:null,closed:false,error:'后台任务已停止'}
  if (!status.available) throw new Error('T3 浏览器不可用')
  if(reuse&&(status.control?.owner==='human'||status.control?.ownedByCaller===false)){
    delete session.close
    throw Error('用户已接管浏览器')
  }
  const tabs = status.tabs ?? [status]
  if (!reuse&&tabs.some(t => t.url?.startsWith(url))) throw new Error('已有云游戏页面，未新开游戏')
  const read = async name => {
    const r = await tools.exec_command({cmd:'cat ' + name, max_output_tokens:64000})
    if (r.exit_code !== 0 || !r.output) throw new Error('读取失败 ' + name)
    return r.output
  }
  const unlock=request.mode==='unlock'
  const asset = request.mode === 'asset'
  const mod = request.mode === 'mod' || asset || unlock
  const material=request.mode==='调停'||request.mode==='角色突破'
  const routes=request.routes
  const [vision, controls, game, marks, extras] = await Promise.all(
    ['src/game/vision.js', 'src/game/controls.js', 'src/game/game.js', 'assets/marks.json', 'assets/modmarks.json'].map(read))
  const breakthrough=material ? await read('src/game/breakthrough.js') : ''
  const plan = mod||material ? await read('src/game/mod-plan.js') : ''
  const routing=mod ? eval('(() => {' + plan + '\nreturn {chooseRoute,renewRoute}})()') : null
  // Mixed routes send both controllers in one expression. Keep line breaks
  // for automatic semicolon insertion and preserve any multi-line literals.
  const modGame = mod ? (await Promise.all(['src/game/mod-game.js',...(unlock?['src/game/unlock.js']:['src/game/mod-actions.js',
    ...(routes?['src/game/asset.js','src/game/enhance.js']:[asset?'src/game/asset.js':'src/game/enhance.js'])])].map(read)))
    .map(src=>src.includes('`') ? src : src.replace(/^[ \t]+/gm,'')).join('\n') : ''
  const options = mod ? eval('(() => {' + plan + '\nreturn '+(unlock?'unlockOptions':asset?'assetOptions':'modOptions')+'})()')(request)
    : eval('(() => {' + game + '\nreturn optionsFor})()')(request)
  const leave=eval('('+await read('src/game/leave.js')+')')
  const launch=eval('('+await read('src/game/launch.js')+')')()
  const maxQueueMinutes=launch.limit(request.maxQueueMinutes)
  const regions = JSON.stringify(JSON.parse(marks))
  const tab = reuse?{tabId:reuse}:await call('preview_open', {profileId:'default', open:false, reuseExistingTab:false})
  const tabId = tab.tabId
  if (!tabId) throw new Error('云游戏标签页未建立')
  const ui = async expression => (await call('preview_evaluate', {tabId,expression})).value

  let last, human = false
  const result = {mode:options.mode, waves:options.waves, ok:false, started:false, launchRetries:0, ended:null, closed:false}
  const close=async()=>{
    cleaning=true
    if(session){delete session.tabId;delete session.close}
    if(human)return result
    if(result.started){
      try {
        if(session){
          const control=(await call('preview_status',{tabId})).control
          if(control?.owner==='human'||control?.ownedByCaller===false)throw Error('用户已接管浏览器')
        }
        result.ended=result.idleDisconnected===true||await leave(call,tabId,sleep,ui,session?undefined:progress)
      }catch (e) {
        result.exitError=e.message
        if(e.message==='用户已接管浏览器')return result
      }
    }
    try {
      const out=await tools.mcp__t3_code__t3_preview_close({tabId})
      result.closed=!out.isError
    }catch{result.closed=false}
    return result
  }
  try {
    if(reuse){
      if(!await ui("location.href.startsWith('https://dna.yingxiong.com/cloudgame/') && !!window.dnaRun?.reusable && !!document.querySelector('video')")){
        human=true
        throw Error('云游戏页面已切换')
      }
      result.started=true
    }else{
      await call('preview_resize', {tabId,mode:'freeform',width:640,height:360,timeoutMs:6000})
      await call('preview_navigate', {tabId,url,timeoutMs:18000})
      await launch.wait({call,ui,sleep,progress,tabId,url,result,maxQueueMinutes,checkOwner:async()=>{
      if((await call('preview_status',{tabId})).control?.owner==='human'){
        human=true
        throw new Error('用户已接管浏览器')
      }
      }})
    }
    if(mod&&!routes&&!options.execute&&tools.dnaBattle){
      options.resumeBattle=tools.dnaBattle
      options.minutes+=tools.dnaBattle.waves*6
    }
    const deadline = Date.now() + (routes ? Math.max(...routes.map(r=>r.minutes))+3 : options.minutes) * 60000
    // Send visual descriptors separately to keep both expressions below the tool's input limit.
    await ui('window.dnaMarks = ' + regions + '; window.dnaScreen=(()=>{\n'+vision+'\nreturn GameScreen})(); true')
    await ui('Object.assign(window.dnaMarks,' + JSON.stringify(JSON.parse(extras)) + '); true')
    if(material){
      const items=Object.entries(JSON.parse(await read('assets/breakthrough-marks.json')))
      for(let i=0;i<items.length;i+=10)
        await ui('Object.assign(window.dnaMarks,'+JSON.stringify(Object.fromEntries(items.slice(i,i+10)))+'); true')
    }
    // Keep the planner and controller in the first bundle. Export the
    // shared readers and policy functions needed by stage-specific code.
    const shared='Game,Player,ObjectiveRoute,roleBatch'+(mod?
      ',allowed,elements,cleanLabel,cleanName,exactName,need,pickStage,nextRotation,currentRotation,RotationExpired,requireRotation,completeRows,assetAllowed,decide,enoughCopies,letterBatch,canConsume,validMaterials,gearLevel,materialCount,readLabel,numberLabel,countLabel,verifiedQuote':
      material?',cleanLabel,readLabel,numberLabel,countLabel':'')
    await ui(`(() => {
      const GameScreen=window.dnaScreen
      delete window.dnaScreen
      ${controls}
      ${game}
      ${plan}
      window.dnaClasses={${shared}}
      return true
    })()`)
    const kinds=routes && (options.execute?[...new Set(routes.map(r=>r.kind??'魔之楔'))]:['魔之楔','角色','武器'])
    const bootstrap = `(() => {
      const {${shared}}=window.dnaClasses
      delete window.dnaClasses
      ${modGame}
      ${breakthrough}
      const options = ${JSON.stringify(options)}
      const status = window.dnaRun = {events: [], finished: 0, deadline: ${deadline}, done: false, heartbeat: Date.now(),track:${!!tools.dnaRecognize}}
      const player = new Player(document.querySelector('video'), window.dnaMarks, status)
      delete window.dnaMarks
      const leaving=() => { status.cancelled = true; player.release() }
      window.addEventListener('pagehide', leaving, {once:true})
      const start=async()=>{
        let selected=${routes?'await new ModGame(player).survey('+JSON.stringify(kinds)+',false,options.onlyMode)':'options'}
        ${unlock?'await new UnlockGame(player).run(selected)':mod?'selected=await runLetterPlan(player,selected,'+JSON.stringify(kinds??null)+')':material?'await new BreakthroughGame(player).run(selected)':'await new Game(player).run(selected)'}
        if(!selected.execute && selected.suggestion==='wing'){
          const info=status.mod??status.asset
          const farm=new FarmGame(player)
          farm.options=selected
          if(info.outcome==='inspect'&&!info.stage&&currentRotation(info)&&completeRows(info.rows)){
            try{
              if(!await farm.wing(info))info.wingCheck='no_wing'
            }catch(e){
              player.check()
              info.wingCheck=e.message
              player.log('金羽翼待核实，'+e.message)
            }
          }
        }
      }
      start().then(async()=>{
        if(${!!session}){
          await new Game(player).menu()
          status.reusable=true
        }
      }).catch(e => {status.error = e.message}).finally(() => {
        window.removeEventListener('pagehide',leaving)
        player.dispose()
        status.done = true
      })
      return true
    })()`
    await ui(bootstrap)
    let previous = '',lastReport=0, previousMove, activeIndex=0, nextLobbyCheck
    // Long runs wait inside the page between events. Return promptly for
    // inventory checkpoints, OCR, changes of stage, settlement or failure.
    const long=!!session||!!options.resumeBattle||!!options.upgradeOnly||options.waves>1||routes?.some(r=>r.waves>1)
    const monitor=long?`(async () => {
      const s = window.dnaRun; if (!s) return null
      s.heartbeat=Date.now()
      const event=s.events.at(-1), moves=s.navigation?.moves
      const until=Date.now()+6000
      while(!s.done&&!s.cancelled&&!s.checkpoint&&!s.ocr&&s.events.at(-1)===event&&
          s.navigation?.moves===moves&&Date.now()<until)
        await new Promise(resolve=>setTimeout(resolve,150))
      return s
    })()`:'(() => {const s = window.dnaRun; if (!s) return null; s.heartbeat = Date.now(); return s})()'
    while (Date.now() <= deadline + 5000) {
      await sleep(long ? 100 : mod ? 490 : 1100)
      const current = await call('preview_status', {tabId})
      if (current.control?.owner === 'human'||current.control?.ownedByCaller===false) {
        human = true
        throw new Error('用户已接管浏览器')
      }
      last = await ui(monitor)
      if (!last) throw new Error('云游戏页面已重载')
      // An idle disconnect can leave an apparently playing video behind
      // the public disconnect dialog. A timer or a lost HUD is not proof.
      if((last.mod??last.asset)?.pendingLetter&&!last.cancelled&&!last.checkpoint&&!last.ocr&&
          (last.screen==='unknown'||last.error)){
        nextLobbyCheck??=Date.now()+15000
        if(last.error||Date.now()>=nextLobbyCheck){
          nextLobbyCheck=Date.now()+15000
          const page=await ui('('+launch.readLobby.toString()+')()')
          if(page==='云游戏因长时间未操作断开连接'){
            result.idleDisconnected=true
            throw Error(page)
          }
        }
      }else nextLobbyCheck=undefined
      const point=last.checkpoint
      const stage=last.events.at(-1)||'正在进入游戏'
      let choice
      if(point?.action==='route'||point?.action==='renew'){
        const renew=point.action==='renew'
        if(!mod||!renew&&(!routes||result.selection)||renew&&!options.execute)throw Error('重复或无效的毕业目标选择')
        const candidates=routes??[options]
        const {index,action}=renew?routing.renewRoute(candidates,last.rotations,activeIndex):
          routing.chooseRoute(candidates,last.rotations)
        const target=candidates[index],kind=target.kind??'魔之楔'
        const selection={kind,target:target.target,action,preferred:candidates[0].target,validUntil:last.rotations[kind].validUntil}
        const confirmed=await progress({stage:(renew?'整点已刷新，':'本小时')+
          (action==='wing'?'检查金羽翼':action==='rotation'?'等待轮换':'选择'+kind+'密函 '+target.target),
          index,selection,rotations:last.rotations,renew,previousUntil:last.previousUntil})
        if(renew&&!confirmed)throw Error('未核实跨整点剩余额度')
        choice={...(renew?confirmed:target),suggestion:action,rotationUntil:selection.validUntil}
        activeIndex=index
        Object.assign(result,{selection,mode:choice.mode,waves:choice.waves})
      }else if(point||stage!==previous||last.navigation?.moves!==previousMove||Date.now()-lastReport>=15000||last.done){
        await progress({stage,finished:last.finished,resolution:last.resolution,checkpoint:point?.action,
          navigation:last.navigation,reward:last.reward,material:last.material,info:point?(last.mod??last.asset??last.unlock):undefined})
        previousMove=last.navigation?.moves
        previous=stage
        lastReport=Date.now()
      }
      if(point){
        if(!Number.isSafeInteger(point.id)||!await ui('(() => {const s=window.dnaRun;if(!s||s.done||s.cancelled||s.checkpoint?.id!=='+
          point.id+')return false;'+(choice?'s.choice='+JSON.stringify(choice)+';':'')+
          'delete s.checkpoint;return true})()'))throw Error('进度确认已失效，停止执行')
        continue
      }
      if ((mod||material) && last.ocr) {
        const {id,images} = last.ocr
        if (!Number.isInteger(id) || !tools.dnaRecognize) throw new Error('请通过 DNA MCP 运行库存识别')
        const labels = await tools.dnaRecognize(images)
        await ui('(() => {const s=window.dnaRun; if(s.ocr?.id!==' + id + ')return false; s.labels=' +
          JSON.stringify(labels) + ';delete s.ocr;return true})()')
        continue
      }
      if (last.done) break
    }
    if (!last?.done) throw new Error('本轮运行超时')
    if(last.attributeDiagnostics?.length&&tools.dnaDiagnostic)
      result.diagnostic=await tools.dnaDiagnostic(last.attributeDiagnostics)
    if (last.error) throw new Error(last.error)
    result.ok = unlock ? !!last.unlock&&(!options.execute||last.unlock.submitted===true) : mod ? ['complete','inspect','refilled','farmed'].includes((last.mod??last.asset)?.outcome)
      : options.mode === 'daily' ? last.dailyComplete === true : last.finished === options.waves ||
        material && !!options.material && last.material?.enough===true
  } catch (error) {
    result.failedAt=result.started?'game':result.queue?'queue':'launch'
    if(!result.started&&result.queue&&!['timeout','ended'].includes(result.queue.state))
      result.queue={...result.queue,state:'interrupted'}
    result.error = error.message
  } finally {
    cleaning=true
    if (last) Object.assign(result, {finished:last.finished, screen:last.screen, resolution:last.resolution, navigation:last.navigation,
      reward:last.reward,material:last.material,dailyComplete:last.dailyComplete, mod:last.mod, asset:last.asset,unlock:last.unlock, rotations:last.rotations, events:last.events})
    if(session&&last?.done&&last.reusable&&!result.error&&!human&&!tools.dnaCancelled?.())
      Object.assign(session,{tabId,close})
    else await close()
  }
  return result
}
