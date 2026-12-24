// T3 interactive visual inspection. One UI action per request.
async function operator(action='frame',crop=[0,0,1280,720]) {
  const call=async (name,args={})=>{
    const r=await tools['mcp__t3_code__'+name](args)
    if(r.isError||!r.structuredContent)throw Error(name+' 失败')
    return r.structuredContent
  }
  const read=async file=>{
    const r=await tools.exec_command({cmd:'cat '+file,max_output_tokens:65000})
    if(r.exit_code!==0)throw Error('无法读取 '+file)
    return r.output
  }
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
  const url='https://dna.yingxiong.com/cloudgame/'
  let tabId=load('dnaOperatorTab')
  const status=await call('preview_status',tabId?{tabId}:{})
  if(!status.available||status.control?.owner==='human')throw Error('浏览器不可用或用户操作中')
  if(action==='open') {
    if(tabId||[status,...(status.tabs||[])].some(t=>t.url?.startsWith(url)))throw Error('已存在游戏标签页')
    tabId=(await call('preview_open',{profileId:'default',open:false,reuseExistingTab:false})).tabId
    if(!tabId)throw Error('未能创建标签页')
    store('dnaOperatorTab',tabId)
    await call('preview_resize',{tabId,mode:'freeform',width:640,height:360,timeoutMs:6000})
    await call('preview_navigate',{tabId,url,timeoutMs:18000})
    text('已打开云游戏，请用 frame 查看启动状态')
    return
  }
  if(!tabId)throw Error('请先 open')
  const ui=async expression=>(await call('preview_evaluate',{tabId,expression})).value
  if(action==='close'){
    try {
      const leave=eval('('+await read('src/game/leave.js')+')')
      if(await ui('location.href.startsWith('+JSON.stringify(url)+')')) text({ended:await leave(call,tabId,sleep,ui)})
    } finally {
      await call('t3_preview_close',{tabId})
      store('dnaOperatorTab',null)
    }
    return
  }
  if(!await ui('location.href.startsWith('+JSON.stringify(url)+')'))throw Error('已离开云游戏')
  if(!await ui("document.querySelector('video')?.readyState>=2")) {
    const tree=(await call('preview_snapshot',{tabId,includeImage:false})).accessibilityTree
    text(tree.split('\n').filter(x=>!/\[box=-?\d+,-/.test(x)&&/协议|验证|排队|启动|时长|其他设备|登录/.test(x)).slice(0,7))
    return
  }
  if(action==='menu') {
    if(await ui('!!window.dnaOp'))throw Error('已启动，请检查画面')
    for(const file of ['assets/marks.json','assets/modmarks.json'])await ui('window.dnaMarks=Object.assign(window.dnaMarks||{},'+JSON.stringify(JSON.parse(await read(file)))+');true')
    const code=(await Promise.all(['src/game/vision.js','src/game/controls.js','src/game/game.js'].map(read))).join('\n')
    await ui('(()=>{'+code+'\nconst p=window.dnaOp=new Player(document.querySelector("video"),dnaMarks,{events:[],heartbeat:Date.now(),deadline:Date.now()+1200000});new Game(p).openJournal(true).catch(e=>p.status.error=e.message);return true})()')
  } else if(action!=='frame') {
    const point=a=>Array.isArray(a)&&a.length===2&&a.every((n,i)=>Number.isInteger(n)&&n>=0&&n<[1280,720][i])
    let cmd
    if(action==='esc')cmd='p.press("Escape")'
    else if(point(action))cmd='p.mouse('+action.join(',')+')'
    else if(point(action?.at)&&Object.keys(action).length===2){
      const [x,y]=action.at
      if(Number.isInteger(action.dy)&&Math.abs(action.dy)>=20&&point([x,y+action.dy]))
        cmd='p.mouse('+[x,y,0,action.dy].join(',')+')'
      else if(typeof action.search==='string'&&/^[\p{Script=Han}·]{1,24}$/u.test(action.search))
        cmd='p.search('+x+','+y+','+JSON.stringify(action.search)+',false)'
    }
    if(!cmd)throw Error('只接受单点、纵向拖动、名称搜索或 esc')
    await ui('(async()=>{const p=window.dnaOp;p.status.heartbeat=Date.now();p.read();await '+cmd+';return true})()')
  }
  if(action!=='frame')await sleep(990)
  const [x,y,w,h]=crop
  const size=await ui(`(()=>{
    const p=window.dnaOp
    if(p)p.status.heartbeat=Date.now()
    const [x,y,w,h]=${JSON.stringify([x,y,w,h])}
    const v=document.querySelector('video'),c=document.createElement('canvas')
    c.width=Math.min(960,w);c.height=Math.round(h*c.width/w)
    c.getContext('2d').drawImage(v,x*v.videoWidth/1280,y*v.videoHeight/720,w*v.videoWidth/1280,h*v.videoHeight/720,0,0,c.width,c.height)
    window.dnaFrame=c.toDataURL('image/jpeg',.8)
    return window.dnaFrame.length
  })()`)
  let frame=''
  for(let i=0;i<size;i+=58000)frame+=await ui('window.dnaFrame.slice('+i+','+(i+58000)+')')
  image(frame)
}
