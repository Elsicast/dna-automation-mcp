// One normalized frame per decision. The cloud player's CSS size may be smaller.
class Player {
  constructor(video, marks, status) {
    this.video = video
    this.screen = new GameScreen(marks)
    this.status = status
    const canvas = document.createElement('canvas')
    canvas.width = 1280
    canvas.height = 720
    this.context = canvas.getContext('2d', { willReadFrequently: true })
    this.held = new Set()
    this.onInput=event=>{
      if (event.isTrusted && !this.status.done) {
        this.status.cancelled = true
        this.release()
      }
    }
    for (const type of ['pointerdown', 'keydown'])window.addEventListener(type,this.onInput,true)
  }

  dispose(){
    this.release()
    for (const type of ['pointerdown', 'keydown'])window.removeEventListener(type,this.onInput,true)
  }

  log(message) {
    this.status.events.push(message)
    if (this.status.events.length > 30) this.status.events.shift()
  }

  // The controller acknowledges only after the checkpoint reached disk.
  async checkpoint(action) {
    const s=this.status
    if(!s.track)return
    this.check()
    if(s.checkpoint)throw Error('上一次进度尚未保存')
    const id=this.seq=(this.seq||0)+1
    s.checkpoint={id,action}
    const end=Date.now()+20000
    while(s.checkpoint){
      await this.sleep(80)
      if(Date.now()>end)throw Error('未收到进度保存确认，停止执行')
    }
    this.check()
  }

  check() {
    if (this.status.cancelled) throw new Error('已停止')
    if (Date.now() - this.status.heartbeat > 30000) throw new Error('浏览器控制端已断开')
    if (Date.now() > this.status.deadline) throw new Error('超过本次运行时限')
    if (!this.video.isConnected) throw new Error('云游戏连接已结束')
    if (location.origin !== 'https://dna.yingxiong.com') throw new Error('已离开云游戏页面')
  }

  async sleep(ms) {
    await new Promise(resolve => setTimeout(resolve, ms))
    this.check()
  }

  // Follow the existing game loop. No background timer can fire during
  // queueing, navigation, inventory checks or after control changes hands.
  startBattle(mode){
    this.battle={state:mode==='驱离'?'banishing':mode==='扼守'?'defending':'exploring',
      next:Date.now()+600000}
  }

  async battleAction(state){
    const b=this.battle
    if(!b||state!==b.state||Date.now()<b.next||this.status.checkpoint||this.status.ocr||
       this.held.size||this.firing||this.status.done)return
    const frame=this.videoTime
    await this.sleep(320)
    if(this.read()!==state||!(this.videoTime>frame)||this.screen.has('autoAgain',.51)||
       this.screen.has('autoNext',.38)||document.activeElement?.matches?.('input,textarea,[contenteditable=true]'))return
    const box=this.video.getBoundingClientRect()
    if(!box.width||!box.height||document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)!==this.video)return
    await this.press(' ',100,0)
    b.next=Date.now()+600000
    this.log('已核实战斗画面，原地跳跃一次，继续自动轮次')
  }

  read() {
    this.check()
    const video = this.video
    if (video.readyState < 2 || video.paused) return 'unknown'
    const t = video.currentTime
    if (this.videoTime !== t) {
      this.videoTime = t
      this.lastFrame = Date.now()
    }
    if (Date.now() - this.lastFrame > 12000) throw new Error('视频帧停止更新')
    this.context.drawImage(video, 0, 0, 1280, 720)
    this.screen.read(this.context.getImageData(0, 0, 1280, 720).data)
    const state = this.screen.screen()
    this.status.screen = state
    this.status.resolution = [video.videoWidth, video.videoHeight]
    return state
  }

  async wait(states, timeout = 12000, watchBattle = false) {
    const end = Date.now() + timeout
    let state
    do {
      state = this.read()
      const matched=states.includes(state)
      this.watchReturn?.(state,matched)
      if (matched) return state
      if(watchBattle)await this.battleAction(state)
      await this.sleep(350)
    } while (Date.now() < end)
    throw new Error('未等到 ' + states.join('/') + '，当前为 ' + state)
  }

  // Only small named label crops leave the browser, via the owning T3 tools.
  async labels(regions) {
    this.read()
    const canvas = document.createElement('canvas')
    const images = regions.map(([x,y,w,h]) => {
      canvas.width = w
      canvas.height = h
      canvas.getContext('2d').drawImage(this.context.canvas, x,y,w,h,0,0,w,h)
      return canvas.toDataURL('image/jpeg', 0.92).split(',')[1]
    })
    if (images.join('').length > 51000) {
      if (regions.length === 1) throw new Error('识别区域过大')
      const mid = Math.floor(regions.length / 2)
      return [...await this.labels(regions.slice(0,mid)), ...await this.labels(regions.slice(mid))]
    }
    const id = (this.seq = (this.seq || 0) + 1)
    this.status.ocr = {id, images}
    const end = Date.now() + 24000
    while (this.status.ocr?.id === id) {
      await this.sleep(90)
      if (Date.now() > end) throw new Error('本地文字识别超时')
    }
    const data = this.status.labels
    delete this.status.labels
    if (!data || data.length !== regions.length) throw new Error('无法识别标签')
    return data
  }

  // The cloud UI can leave its search keyboard mounted after submission.
  // It intercepts Escape after a battle. Only dismiss our own submitted inputs.
  async dismissSearch() {
    if (!this.submittedInputs?.size) return
    // A single submission can create several cloud keyboards. The top
    // one can remount its siblings, so re-read the stack after every click.
    // The stack must shrink and must not include a pre-existing dialog.
    const active = () => [...(this.priorKeyboards ? this.searchKeyboards() : this.submittedInputs)]
      .filter(input=>input.isConnected && !this.priorKeyboards?.has(input))
    let inputs=active()
    while (inputs.length) {
      this.check()
      const buttons=inputs.map(input=>{
        const dialog = input.closest('.KeyboardInputDialog')
        const button = dialog?.querySelector('.btn.cancel')
        if (input.type !== 'text' || input.placeholder !== '请点击输入' ||
            dialog?.querySelectorAll('input').length !== 1 ||
            dialog.querySelector('.btn.confirm')?.innerText.trim() !== '确定' ||
            button?.innerText.trim() !== '取消' || !button.getBoundingClientRect().width)
          throw Error('云端搜索框已变化，未点击')
        return button
      })
      buttons.at(-1).click()
      const before=inputs.length
      for (let i=0; i<8; i++) {
        inputs=active()
        if (inputs.length<before) break
        await this.sleep(160)
      }
      if (inputs.length>=before) throw Error('云端搜索框仍遮挡返回操作')
      this.log('已关闭云端搜索框')
    }
    this.submittedInputs.clear()
    delete this.priorKeyboards
  }

  searchKeyboards() {
    return document.querySelectorAll('.KeyboardInputDialog input[placeholder="请点击输入"]')
  }

  async search(x, y, value, submit = true) {
    this.priorKeyboards ??= new Set(this.searchKeyboards())
    await this.mouse(x,y)
    let input
    for(let i=0;i<12;i++){
      await this.sleep(i?180:320)
      const field=document.activeElement
      if(field?.tagName==='INPUT'&&field.type==='text'&&field.placeholder==='请点击输入'&&
        !this.priorKeyboards.has(field)){
        input=field
        break
      }
    }
    if(!input)throw new Error('云端搜索框没有获得焦点')
    const confirm = Array.from(input.parentElement.parentElement.querySelectorAll('div,button'))
      .find(e => !e.childElementCount && e.innerText.trim() === '确定' && e.getBoundingClientRect().width)
    if (!confirm) throw new Error('未找到输入框的确定按钮')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new InputEvent('input',{bubbles:true, data:value, inputType:'insertText'}))
    await this.sleep(230)
    if (input.closest('.KeyboardInputDialog')) (this.submittedInputs ??= new Set()).add(input)
    confirm.click()
    await this.sleep(950)
    if (!submit) return
    this.video.focus({preventScroll:true})
    for (const type of ['keydown','keyup']) {
      this.video.dispatchEvent(new KeyboardEvent(type,{bubbles:true,cancelable:true,key:'Enter',code:'Enter',keyCode:13,which:13}))
      await this.sleep(100)
    }
    await this.sleep(880)
  }

  key(key, down) {
    const code = key === 'Escape' ? 'Escape' : key === ' ' ? 'Space' : 'Key' + key.toUpperCase()
    const keyCode = key === 'Escape' ? 27 : key.toUpperCase().charCodeAt(0)
    if (down) this.held.add(key)
    else this.held.delete(key)
    this.video.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', {
      key, code, keyCode, which: keyCode, bubbles: true, cancelable: true
    }))
  }

  release() {
    for (const key of this.held) this.key(key, false)
    if (this.firing) {
      this.firing = false
      this.relative('mouseup', 0, 0, 2, 0)
    }
  }

  // Cloud combat reads relative CSS pixels. Left click is a melee dash.
  relative(type, dx, dy, button = 0, buttons = 0) {
    const r = this.video.getBoundingClientRect()
    if (type !== 'mouseup') {
      this.check()
      if (!r.width || !r.height) throw Error('游戏画面不可见')
      this.video.focus({preventScroll:true})
    }
    this.video.dispatchEvent(new MouseEvent(type, {
      view:window, bubbles:true, cancelable:true, button, buttons,
      clientX:Math.round(r.x+r.width/2)+dx, clientY:Math.round(r.y+r.height/2)+dy,
      movementX:dx, movementY:dy
    }))
  }

  async shoot() {
    this.check()
    try {
      this.firing = true
      this.relative('mousedown',0,0,2,2)
      await this.sleep(670)
    } finally {
      this.release()
    }
    await this.sleep(850)
  }

  async press(keys, ms = 100, settle = 600, jump = false) {
    this.check()
    this.video.focus({ preventScroll: true })
    try {
      for (const key of keys === 'Escape' ? [keys] : keys) this.key(key, true)
      if (jump && ms >= 700) {
        await this.sleep(350)
        this.key(' ', true)
        await this.sleep(170)
        this.key(' ', false)
        ms -= 520
      }
      await this.sleep(ms)
    } finally {
      this.release()
    }
    await this.sleep(settle)
  }

  async mouse(x, y, dx = 0, dy = 0) {
    this.check()
    const video = this.video
    const rect = video.getBoundingClientRect()
    if (!rect.width || !rect.height) throw new Error('游戏画面不可见')
    video.focus({ preventScroll: true })
    let lastX, lastY
    const emit = (type, fraction, buttons) => {
      const clientX = Math.round(rect.x + (x + dx * fraction) * rect.width / 1280)
      const clientY = Math.round(rect.y + (y + dy * fraction) * rect.height / 720)
      video.dispatchEvent(new MouseEvent(type, {
        view: window, bubbles: true, cancelable: true, button: 0, buttons, clientX, clientY,
        movementX: clientX - (lastX ?? clientX), movementY: clientY - (lastY ?? clientY)
      }))
      lastX = clientX
      lastY = clientY
    }
    emit('mousemove', 0, 0)
    await this.sleep(85)
    emit('mousedown', 0, 1)
    let progress = 0
    try {
      await this.sleep(94)
      if (dx || dy) {
        for (let i = 1; i <= 20; i++) {
          progress = i / 20
          emit('mousemove', progress, 1)
          await this.sleep(22)
        }
        await this.sleep(250)
      }
    } finally {
      emit('mouseup', progress, 0)
    }
    if (!dx && !dy) emit('click', 0, 0)
    await this.sleep(dx || dy ? 810 : 510)
  }
}
