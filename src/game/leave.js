async function leaveSession(call,tabId,sleep,ui,progress) {
  const checkControl=async()=>{
    const {control}=await call('preview_status',{tabId})
    if(control?.owner==='human'||control?.ownedByCaller===false)throw Error('用户已接管浏览器')
  }
  const snapshotFailed=error=>/preview_snapshot 操作失败|snapshot timed out/.test(error.message)
  const snapshot=async()=>{
    try{return await call('preview_snapshot',{tabId,includeImage:false})}
    catch(error){
      if(!snapshotFailed(error))throw error
      await sleep(800)
      await checkControl()
      return call('preview_snapshot',{tabId,includeImage:false})
    }
  }
  const click = async target => {
    await checkControl()
    return call('preview_act', {tabId,action:'click',timeoutMs:4000,...target})
  }
  async function findLabel(label) {
    let failed
    try{
      const {accessibilityTree} = await snapshot()
      const line = accessibilityTree.split('\n').find(row => row.includes('[ref=') &&
        (row.trim().endsWith(': ' + label)||row.includes('"'+label+'"')))
      const ref = line?.match(/\[ref=([^\]]+)\]/)?.[1]
      if(ref)return {locator:'aria-ref='+ref}
    }catch(error){
      if(!snapshotFailed(error))throw error
      await checkControl()
      failed=error
    }
    // A visible menu label can be plain text without an accessibility reference.
    const target=await ui(`(() => {
      const label=${JSON.stringify(label)}
      for(const el of document.querySelectorAll('body *')){
        if(el.childElementCount || el.innerText?.trim()!==label)continue
        const b=el.getBoundingClientRect(),x=Math.round(b.x+b.width/2),y=Math.round(b.y+b.height/2)
        if(b.width && b.height && document.elementFromPoint(x,y)?.innerText?.trim()===label)return {x,y}
      }
      return null
    })()`)
    // A timeout does not mean the menu is missing. Never toggle it again
    // on a failed read. Only an exact visible label may advance the exit.
    if(!target&&failed)throw failed
    return target
  }

  async function leaveCloud() {
    const playing = () => ui("!!document.querySelector('video')")
    if (!await playing()) return true
    // The launcher creates an empty video tag even on failed launches.
    if(await ui("!document.querySelector('video')?.videoWidth && /游戏启动失败/.test(document.body.innerText)"))return null
    await checkControl()
    await ui(`(() => {
      if (window.dnaRun) window.dnaRun.cancelled = true
      if (document.pointerLockElement) document.exitPointerLock?.()
      return true
    })()`)
    await sleep(450)
    // Searches can stack a separate cloud keyboard on every visit. Keep closing
    // identified keyboards while their count drops, never a generic dialog.
    let previous=Infinity,stalled=0,reported=0
    while(true){
      const {accessibilityTree}=await snapshot()
      const rows=accessibilityTree.split('\n')
      const count=rows.filter(x=>x.includes('textbox "请点击输入"')).length
      if(!count)break
      if(count>=previous){
        if(++stalled>=4)throw Error('云端搜索框仍遮挡退出菜单')
        await sleep(500)
        continue
      }
      const cancels=rows.filter(x=>x.trim().endsWith(': 取消'))
      const ref=cancels.at(-1)?.match(/\[ref=([^\]]+)\]/)?.[1]
      if(!ref||cancels.length!==count||rows.indexOf(cancels.at(-1))<rows.findLastIndex(x=>x.includes('textbox "请点击输入"')))
        throw Error('未能确认云端搜索框的取消按钮')
      previous=count
      stalled=0
      if(progress && Date.now()-reported>=15000){
        reported=Date.now()
        await progress({stage:'正在退出云游戏，剩余 '+count+' 个搜索框'})
      }
      await click({locator:'aria-ref='+ref})
      await sleep(420)
    }
    let exit,menuClicks=0
    for (let attempt = 0; attempt < 5; attempt++) {
      if(!await playing())return true
      exit=await findLabel('退出游戏')
      if(exit)break
      // During combat the video may reclaim pointer lock. Only the visible
      // cloud toolbar handle can use this fallback, never exit or confirm.
      if(menuClicks===2)await checkControl()
      const button = await ui(`(() => {
        const img = Array.from(document.images).find(img => {
          const b = img.getBoundingClientRect()
          return img.parentElement?.classList.contains('icon') && b.width > 10 && b.right > 0 &&
            b.x < innerWidth && b.y < innerHeight && b.bottom > 0
        })
        if (!img) return null
        const b = img.getBoundingClientRect()
        const x=Math.floor((Math.max(0,b.x)+Math.min(innerWidth,b.right))/2)
        const y=Math.floor((Math.max(0,b.y)+Math.min(innerHeight,b.bottom))/2)
        if(!img.parentElement.contains(document.elementFromPoint(x,y)))return null
        if(${menuClicks===2} && x<=40 && b.width<=80 && b.height<=80){
          img.click()
          return {opened:true}
        }
        return {x,y}
      })()`)
      if(button){
        if(!button.opened)await click(button)
        menuClicks++
      }
      await sleep(750)
    }
    exit??=await findLabel('退出游戏')
    if(!exit)throw Error('找不到云游戏菜单「退出游戏」')
    await click(exit)
    for(let i=0;i<6;i++){
      await sleep(450)
      if(!await playing())return true
      const back=await findLabel('返回主界面')
      if(back){await click(back);break}
    }
    for (let i = 0; i < 8; i++) {
      await sleep(650)
      if (!await playing()) return true
    }
    return false
  }

  return leaveCloud()
}
