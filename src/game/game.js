const missions = { 驱离: 4, 探险: 7, 扼守: 5 }

// Slot order in the ordinary commission rewards, verified in the client.
const roleParts = {
  水:['净水装置','保水剂','蔚蓝珍珠'], 火:['淬焰镣铐','永明火','火蜥鳞片'],
  风:['渡海蝶','收束气流','枯桑枝干'], 雷:['金羊毛','雷夜陨玉','引雷针'],
  光:['《圣歌》印本','花叶金冕','启迪透镜'], 暗:['暗月仪典','黑曜匙','锈痕匕首']
}
const weaponParts = ['高级','中级','初级'].flatMap(tier=>
  ['握柄','刀刃','饰物','枪管','枪机','枪身'].map(part=>tier+'武器部件·'+part))

// The VII reward preview shows the first four waves separately. Use its
// largest displayed yield for later estimates, then re-read actual stock.
function roleBatch(slot,missing,limit){
  if(!Number.isSafeInteger(missing)||missing<1||![0,1,2].includes(slot))return 1
  const drops=[[3,3,3,4],[2,2,3,4],[6,7,7,8]][slot]
  let waves=0
  while(missing>0&&waves<limit)missing-=drops[Math.min(waves++,3)]
  return waves
}

function optionsFor({ mode, waves, element, material, need }) {
  const infer=waves===undefined&&mode==='角色突破'&&material!==undefined
  if(waves===undefined)waves=1
  if(mode==='角色突破'||mode==='调停'){
    const role=mode==='角色突破'
    if(role?typeof element!=='string'||!Object.hasOwn(roleParts,element):element!==undefined)
      throw Error('角色突破须指定六种属性之一，调停不接受属性')
    if(!Number.isInteger(waves)||waves<1||waves>99)throw Error('请指定 1 到 99 的整数轮次')
    const slot=(role?roleParts[element]:weaponParts).indexOf(material)
    if((material!==undefined||need!==undefined)&&(slot<0||!Number.isSafeInteger(need)||need<1))
      throw Error('请同时指定该关卡的突破材料全名与所需库存总数')
    if(infer)waves=roleBatch(slot,need,98)
    return {mode,waves,minutes:6+waves*5,element,material,need,slot}
  }
  if(element!==undefined||material!==undefined||need!==undefined)throw Error('只允许在突破材料委托中指定属性或材料')
  if (mode === 'daily' && waves === 1) return { mode, waves, minutes: 15 }
  if (!Object.hasOwn(missions, mode) || !Number.isInteger(waves) || waves < 1 || waves > 99)
    throw new Error('请选择 daily，或指定驱离、扼守、探险、角色突破、调停及 1 到 99 的整数轮次')
  return { mode, waves, minutes: 6 + waves * 4 }
}

// One controller per entry. A movement is always followed by a new decoded frame.
class ObjectiveRoute {
  constructor(mode) {
    this.mode = mode
    this.status = {mode, phase:'定位', moves:0, recoveries:0, history:[]}
    this.stalled = 0
    this.stairs = null
  }

  // In the elevated exploration room, the left-hand marker is across the void.
  // Stay on the centreline until the bridge exit is visible. The map is north-up.
  stairsMove(s, goal, mini, camera) {
    const x = mini?.x - 96, y = mini?.y - 101
    const onAxis = x >= 7 && x <= 32
    const approach = onAxis && y >= 40 && y <= 64
    const high = goal && goal.x > 300 && goal.x < 495 && goal.y > 355 && goal.y < 478
    const bridge = goal && goal.x > 208 && goal.x < 385 && goal.y > 185 && goal.y < 320
    if (!this.stairs && !this.status.moves) {
      const bridgeMap = onAxis && y > 12 && y < 40
      if (approach || (high && !mini)) this.stairs = '台阶'
      else if (bridge ? !mini || bridgeMap : !goal && camera?.y > 0.9 && bridgeMap) this.stairs = '过桥'
    }
    if (!this.stairs) return
    this.status.phase = this.stairs
    if (camera && camera.y < 0.9) return null
    if (this.stairs === '台阶') {
      if (!approach || (goal ? !high : !camera)) return null
      if (y > 49) return ['w', Math.min(900, (y - 46) * 150)]
      this.stairs = '落地'
      return ['w', 2600, true]
    }
    // A jump timer expiring is not evidence of landing. Require visible displacement.
    if (this.stairs === '落地') {
      if (!bridge || !onAxis || y >= 40 || y < 12) return null
      this.stairs = '过桥'
      this.status.phase = '过桥'
    }
    if (onAxis && y > 21 && y < 40 && (bridge || !goal && camera)) {
      return ['w', Math.min(2030, (y - 19) * 145)]
    }
    if (!bridge || goal.x > 320 || (mini && (!onAxis || y < 10 || y > 21)) || !s.atTurn()) return null
    this.status.phase = '左转'
    this.stairs = '转弯中'
    return ['wa', 2120, true]
  }

  next(s, goal, mini, camera) {
    const prev = this.previous
    const distance = (a,b) => Math.hypot(a.x - b.x, a.y - b.y)
    const range = mini && Math.hypot(mini.x - 96, mini.y - 101)
    if (prev && (goal || mini)) {
      const stuck = mini && prev.mini ? distance(mini, prev.mini) < 2 :
        goal && prev.goal && distance(goal, prev.goal) < 12
      // A stream can deliver a new frame before the previous input takes effect.
      // Reobserve, rather than stepping past the edge or trying a lateral escape.
      if (this.stairs && stuck) return null
      this.stalled = stuck ? this.stalled + 1 : 0
      this.previous = null
    }
    const status = this.status
    // On the west-facing high-marker map, steering directly at the label
    // from spawn pins the player along the right wall near (49,92).
    const west=this.mode==='扼守'&&camera?.x<-.95&&mini?.score>=.72&&
      goal?.source==='label'&&goal.score>=.8
    if(!status.moves&&west&&Math.abs(mini.x-42)<=3&&Math.abs(mini.y-81)<=3&&
        Math.abs(goal.x-863)<=40&&Math.abs(goal.y-182)<=15)this.westEntry=true
    if(this.westEntry){
      if(!west){status.phase='重定位';return null}
      if(mini.x<37||mini.y<75||mini.y>101){status.phase='受阻';return null}
      if(mini.x>=69||mini.y>=98||goal.x<720)this.westEntry=false
      else if(this.stalled<2){
        status.phase='接近机关'
        return mini.x<61?['w',1200]:['wd',960]
      }
    }
    // On the north-facing approach a straight correction draws the player
    // back into the same wall. Hold the detour until the map shows progress.
    const north=this.mode==='扼守'&&camera?.y<-.95&&mini?.score>=.72&&
      goal?.source==='label'&&goal.score>=.8
    if(this.flank){
      if(!north)return null
      const f=this.flank
      if(mini.y>=f.y+4){
        this.flank=null
        this.stalled=0
      }else{
        status.phase='绕障'
        if(this.stalled>=2||mini.y<f.y-3||++f.steps>6){status.phase='受阻';return null}
        const offset=f.x-mini.x
        if(offset< -2||offset>26){status.phase='受阻';return null}
        if(offset<f.width)return ['d',Math.min(1000,(f.width-offset)*130)]
        if(status.recoveries>=3){status.phase='受阻';return null}
        status.recoveries++
        f.width+=6
        return ['w',1550,true]
      }
    }
    if (!goal) {
      // Never guess that north is forward. Require a stable target and camera
      // even when using the map to fill a gap in the approach to the stairs.
      const last = this.mapOnly
      this.mapOnly = mini && camera && mini.score >= 0.72 ? {mini,camera} : null
      if (!last || !this.mapOnly || distance(last.mini,mini) > 2 ||
          distance(last.camera,camera) > 0.4 || this.stalled >= 2) {
        if (!this.stairs) status.phase = '重定位'
        return null
      }
    }
    this.mapOnly = null
    if (this.mode === '探险') {
      if (this.stairs === '转弯中') {
        // Do not repeat the diagonal jump on a delayed frame.
        if (!(mini && mini.y <= 114 || goal && goal.y > 295)) return null
        this.stairs = null
      }
      const step = this.stairsMove(s,goal,mini,camera)
      if (step !== undefined) return step
    }
    if (!goal) {
      const x = mini.x - 96, y = mini.y - 101
      const forward = (x * camera.x + y * camera.y) / range
      const side = (y * camera.x - x * camera.y) / range
      const keys = (forward > 0.42 ? 'w' : forward < -0.42 ? 's' : '') +
        (side > 0.42 ? 'd' : side < -0.42 ? 'a' : '')
      status.phase = '小地图引导'
      return [keys, Math.min(650, Math.round(range * 36))]
    }
    const dx = goal.x - 640
    const side = dx < 0 ? 'a' : 'd'
    if (this.stalled >= 2) {
      if(north&&!status.recoveries&&Math.abs(mini.x-96)<=5&&Math.abs(mini.y-71)<=3&&
          Math.abs(dx)<90&&goal.y>=140&&goal.y<=185){
        // Left reached a dead end at (108,70) on this approach. Probe
        // the right side, still requiring map progress before advancing.
        this.flank={x:mini.x,y:mini.y,width:12,steps:0}
        this.stalled=0
        status.recoveries++
        status.phase='绕障'
        return ['d',1450]
      }
      if (status.recoveries >= 3) {
        status.phase = '受阻'
        return null
      }
      const away = status.recoveries++ % 2 ? (side === 'a' ? 'd' : 'a') : side
      this.stalled = 0
      status.phase = '绕障'
      return range > 16 ? ['w' + away, 760, true] : [away, 240]
    }
    status.phase = '接近机关'
    if (this.mode === '扼守') {
      if (Math.abs(dx) > 90) return [side, Math.abs(dx) > 240 ? 470 : 215]
      return ['w', range ? Math.min(2800, Math.max(540, (range - 3) * 143)) : 720]
    }
    if (range > 12) {
      const keys = Math.abs(dx) < 130 ? 'w' : 'w' + side
      return [keys, Math.min(1700, (range - 5) * 122)]
    }
    if (Math.abs(dx) > 65) return [side, Math.min(490, Math.max(95, Math.abs(dx) * 1.42))]
    if (goal.y > 465) return ['s', 265]
    return ['w', goal.y < 370 ? 570 : 355]
  }
}

class Game {
  constructor(player) {
    this.p = player
    this.s = player.screen
  }

  // At login, only dismiss recognized panels. Never accept a purchase or account dialog.
  async openJournal(stopAtMenu = false) {
    const p = this.p
    let entered = 0, menuOpened = false, rewards = 0, panels = 0
    const end = Date.now() + 155000
    while (Date.now() < end) {
      const state = p.read()
      const prior=this.options?.resumeBattle
      if(prior&&[prior.mode==='探险'?'exploring':'defending','result'].includes(state))
        return this.waitAutoEnd(prior.mode,prior.waves,true)
      if (state === 'daily') return
      if (state === 'commissions') return
      if (this.s.marks.notice && this.s.has('notice') && this.s.has('noticeX')) {
        await p.mouse(1246, 26)
        await p.sleep(1100)
      } else if (state === 'title' && entered < 3) {
        await p.sleep(1200)
        if (p.read() !== 'title') continue
        await p.mouse(640, 650)
        p.log('已点击进入游戏')
        entered++
        await p.sleep(6000)
      } else if (state === 'reward' && rewards++ < 4) {
        await p.mouse(640, 636)
      } else if (state === 'unknown' && entered && panels < 3 && this.s.loginPanel()) {
        await p.sleep(800)
        if (p.read() !== 'unknown' || !this.s.loginPanel()) continue
        await p.press('Escape')
        panels++
        menuOpened = false
        await p.sleep(1000)
      } else if (state === 'world' && !menuOpened) {
        await p.sleep(1600)
        if (p.read() !== 'world') continue
        await p.press('Escape')
        menuOpened = true
      } else if (state === 'menu') {
        if (stopAtMenu) return
        await p.mouse(120, 399)
        await p.sleep(900)
      } else if (!stopAtMenu && this.s.marks.questLetters &&
          this.s.has('journey') && this.s.has('questLetters')) {
        await p.mouse(243, 19)
        await p.sleep(750)
      } else if (state === 'guide') {
        await p.mouse(360, 121)
        await p.sleep(700)
      } else {
        await p.sleep(750)
      }
    }
    throw new Error('未能打开历练，请检查登录弹窗或云端加载状态')
  }

  journalOverview() {
    // After leaving a wing mission the game can show the night handbook
    // overview. The stage details (nightWing/nightTab) are no longer open.
    return this.s.has('journey') && this.s.has('orders') &&
      this.s.has('questTab') && this.s.has('questLetters')
  }

  async menu() {
    await this.p.dismissSearch?.()
    let stuckOnLetters = false
    for (let n = 0; n < 9; n++) {
      const state = this.p.read()
      if (state === 'menu') return
      const onLetters = (state === 'unknown' || state === 'commissions') &&
        (this.journalOverview() || this.s.has('journey') && this.s.has('questLetters') && this.s.has('category'))
      if (onLetters && stuckOnLetters) {
        await this.p.mouse(23,20)
        await this.p.sleep(650)
        stuckOnLetters = false
        continue
      }
      stuckOnLetters = onLetters
      if (state === 'reward') await this.p.mouse(640,636)
      else await this.p.press('Escape',100,880)
    }
    throw new Error('未返回主菜单')
  }

  async journal() {
    const {p, s} = this
    let state = await p.wait(['commissions', 'world', 'daily', 'guide'], 55000)
    if (state === 'world') await this.openJournal()
    if (p.read() === 'commissions') await p.press('q')
    state = await p.wait(['daily', 'guide'])
    if (state === 'guide') await p.mouse(360, 121)
    for (let i = 0; i < 10; i++) {
      state = await p.wait(['daily', 'reward'])
      await p.sleep(680)
      if (p.read() !== state) continue
      if (state === 'reward') {
        await p.mouse(640, 636)
        continue
      }
      const {complete, claim, available} = s.dailyState()
      if (claim) {
        p.log('领取已完成的任务积分')
        await p.mouse(735, 587)
      } else if (available) {
        p.log('领取备忘手记阶段奖励')
        await p.mouse(...available)
      } else {
        if (complete) {
          await p.sleep(500)
          if (p.read() !== 'daily' || !s.dailyState().complete) continue
          return 0
        }
        // If the 3-commission task is off screen or partially read, check again after one.
        return s.remaining() ?? 1
      }
      await p.sleep(720)
    }
    throw new Error('未能确认日常领奖状态')
  }

  async openCard(mode, locate=()=>this.s.card(mode)) {
    const {p} = this
    if (p.read() === 'daily') await p.press('e')
    await p.wait(['commissions'])
    await p.sleep(600)
    for (let i = 0; i < 7; i++) {
      if (p.read() !== 'commissions') throw new Error('已离开普通委托列表')
      const card = locate()
      if (card) {
        await p.mouse(card.x, card.y)
        break
      }
      if (i === 6) throw new Error('未找到普通委托中的' + mode)
      if (i < 3) await p.mouse(810, 418, -722, 0)
      else await p.mouse(91, 418, 720, 0)
    }
  }

  async prepare(mode, repeats) {
    const {p,s} = this
    const tier = missions[mode]
    await this.openCard(mode)
    await p.wait([mode])
    await p.sleep(650)
    const verify = () => {
      if (p.read() !== mode || !s.has('preset', 0.68)) throw new Error('关卡或当前「日常」配队与实测不符')
    }
    verify()
    if (!s.selected(tier)) {
      await p.mouse(105, 185 + (tier - 1) * 38)
      verify()
    }
    await this.configureWaves(mode,repeats+1)
    if (!s.selected(tier) || s.repeats() !== repeats ||
        !s.find('begin', 1082, 632, 1086, 644, 0.75)) throw new Error('关卡等级、自动轮次或单人入口无法确认')
  }

  // The slider counts additional rounds. Verify it on two decoded frames
  // before opening the solo picker. Never infer a count from a click.
  async configureWaves(mode,total) {
    const {p,s}=this, extra=total-1
    if(!Object.hasOwn(missions,mode)||!Number.isInteger(total)||total<1||total>100)
      throw Error('自动轮次总数超出范围')
    const read=()=>{
      if(p.read()!==mode||!s.has('preset',.68))throw Error('自动轮次设置时关卡或配队变化')
      return s.repeats()
    }
    const stable=async (test,optional=false)=>{
      let frame,previous,value
      for(let n=0;n<16;n++){
        value=read()
        if(test(value)){
          if(p.videoTime>frame&&value===previous)return value
          previous=value
          frame=p.videoTime
        }else frame=undefined
        await p.sleep(220)
      }
      if(optional)return
      throw Object.assign(Error('无法核实自动轮次，目标追加 '+extra+' 次，读到 '+(value??'未知')+'，未出战'),
        {code:'WAVE_COUNT'})
    }
    read()
    const offset=()=>s.autoOffset?.()??0
    const track=(x,y=500)=>p.mouse(x,y+offset()/2)
    if(!extra&&s.has('auto'))await p.mouse(1196,456+offset())
    if(extra&&!s.has('auto')&&s.has('autoOff'))await p.mouse(1196,511)
    if(extra){
      let actual=await stable(()=>s.has('auto'))
      // Clicking under the diamond can start a drag instead of adjusting
      // the value. For nearby ticks use the verified +/- controls directly.
      if(actual!==extra&&(!actual||Math.abs(actual-extra)>4)){
        // A track click can leave the slider at 99. Fall back to the
        // nearer verified endpoint, then check each +/- step individually.
        if(extra===99){
          await track(1211)
          actual=await stable(n=>n===99)
        }else if(extra>5&&!(actual===99&&extra<=10)){
          await track(Math.round(863+(extra-1)*281/98),501)
          actual=await stable(n=>n>0&&Math.abs(n-extra)<=2,true)
        }
        if(extra<=5||actual===99&&extra<=10||actual===undefined){
          const end=extra<=50?1:99
          actual=await stable(n=>s.has('auto')&&n>0)
          if(actual!==extra&&actual!==end){
            await track(end===1?784:1211)
            actual=await stable(n=>n===end)
          }
        }
      }
      const steps=Math.abs(actual-extra)
      for(let i=0;i<steps;i++){
        const step=actual<extra?1:-1
        await track(step>0?1177:830)
        actual=await stable(n=>n===actual+step)
      }
    }
    await stable(n=>n===extra&&s.has(extra?'auto':'autoOff'))
    p.log(mode+'已核对 '+total+' 场，追加 '+extra+' 次')
  }

  async select(mode, repeats) {
    const {p} = this
    await this.prepare(mode,repeats)
    p.log(mode + ' ' + missions[mode] + ' 阶，单人，追加 ' + repeats + ' 次')
    await p.mouse(1128, 649)
    await p.wait(['bonus'])
    await this.noBoost('bonus')
  }

  async noBoost(panel) {
    const {p, s} = this
    await p.sleep(450)
    if (p.read() !== panel || !s.has('freeChoice')) throw new Error('没有识别到无加成选项')
    if (!s.free()) await p.mouse(432, 325)
    if (p.read() !== panel || !s.free()) throw new Error('未确认不使用加成手册')
    await p.mouse(panel === 'bonus' ? 768 : 640, 490)
  }

  async enter(field, continuing) {
    const p = this.p
    if (continuing && await p.wait(['nextBonus', ...field], 85000) === 'nextBonus') {
      await this.noBoost('nextBonus')
      p.log('续波确认不使用加成手册')
    }
    await p.wait(field, 85000)
  }

  async driveOff(count) {
    if (!Number.isInteger(count) || count < 1 || count > 99) throw new Error('驱离每批限 1 至 99 次')
    await this.select('驱离', count - 1)
    return this.finishDrive(count)
  }

  async waitDriveResult(continuing) {
    await this.enter(['banishing'], continuing)
    this.p.log('驱离已进场，等待队友完成战斗')
    await this.p.wait(['result'], 150000, true)
  }

  async finishDrive(count) {
    const {p, s} = this
    if(count>1)p.startBattle?.('驱离')
    for (let i = 1; i <= count; i++) {
      await this.waitDriveResult(i > 1)
      await p.sleep(700)
      await p.wait(['result'], 4000)
      let more=s.has('autoAgain',.63)||s.has('autoNext',.63)
      p.status.finished++
      p.log('驱离已结算 ' + i + '/' + count)
      if(!p.status.mod&&!p.status.asset)await p.checkpoint?.('wave')
      if(i<count&&!more){
        // A drive-off shows the result before native auto-repeat starts.
        // A missing title on that first frame must not trigger Exit.
        await p.sleep(15000)
        more=p.read()!=='result'
      }
      if (i === count || !more) {
        await this.exit()
        if (i !== count && !(p.status.mod??p.status.asset)?.pendingLetter) throw new Error('自动轮次提前结束，已停止追加委托')
        return
      }
    }
  }

  async exit() {
    const p = this.p
    await p.wait(['result'], 45000)
    await p.mouse(1125, 635)
    await p.wait(['commissions', 'world', 'daily'], 65000)
    p.log('已退出委托')
  }

  async daily() {
    const p = this.p
    for (;;) {
      const left = await this.journal()
      if (!left) {
        p.log('已核对 200 点档奖励已领，无待领阶段奖励')
        p.status.dailyComplete = true
        return
      }
      const count = Math.min(3 - p.status.finished, left)
      if (count <= 0) throw new Error('已达日常 3 次委托上限，未确认领到 200 点档奖励')
      await this.driveOff(count)
    }
  }

  defend() { return this.seekObjective('扼守') }

  explore() { return this.seekObjective('探险') }

  async seekObjective(mode) {
    const {p,s} = this
    const explore = mode === '探险'
    const active = explore ? 'exploring' : 'defending'
    const states = explore ? ['exploreStart','puzzle',active] : ['defenseStart',active]
    const route = new ObjectiveRoute(mode)
    const nav = p.status.navigation = route.status
    const deadline = Date.now() + 60000
    let frame, misses = 0, announced, weak
    const stop = reason => {
      nav.phase = reason
      p.log(mode + '机关定位停止，' + reason)
      throw Error(mode + '机关定位停止，' + reason)
    }
    const point = m => m ? [m.x,m.y,Math.round(100*m.score)] : null
    const remember = sample => {
      if (sample.action === 'wait' && nav.history.at(-1)?.action === 'wait') nav.history.pop()
      nav.history.push({...sample, phase:nav.phase})
      if (nav.history.length > 5) nav.history.shift()
    }
    while (Date.now() < deadline) {
      const state = await p.wait(states, 9000)
      if (state === active) {
        nav.phase = '已启动'
        return
      }
      if (state === 'puzzle') {
        // Wait through the opening animation. Retry only while a new frame
        // still shows both the puzzle title and the pet's quick-solve prompt.
        nav.phase = '快速破解'
        let previous=p.videoTime
        for (let attempt=1;attempt<=2;attempt++) {
          await p.sleep(attempt===1?900:1800)
          const next=await p.wait([active,'puzzle'],6000)
          if (next===active) {nav.phase='已启动';return}
          if (!Number.isFinite(previous) || !(p.videoTime>previous)) stop('画面未更新')
          if (attempt===2) {
            const frame=p.videoTime
            await p.sleep(500)
            if (await p.wait([active,'puzzle'],3500)===active) {nav.phase='已启动';return}
            if (!(p.videoTime>frame)) stop('画面未更新')
          }
          previous=p.videoTime
          nav.quickAttempts=attempt
          if (attempt===1) {
            remember({action:'f',ms:2000})
            p.log('快速破解提示已就绪，长按宠物 F')
            await p.press('f',2000,900)
          } else {
            remember({action:'click'})
            p.log('仍在连线页，已复核宠物 F，点击快速破解')
            await p.mouse(1091,624)
          }
        }
        await p.wait([active], 12000)
        nav.phase = '已启动'
        return
      }
      if (frame !== undefined && frame === p.videoTime) {
        if (++misses >= 24) stop('画面未更新')
        await p.sleep(300)
        continue
      }
      frame = p.videoTime
      const interact = s.interact
      const prompt = s.prompt
      const scores = {key:Math.round((prompt?.key ?? 0)*100), word:Math.round((prompt?.text ?? 0)*100)}
      const corroborated=prompt?.weak&&weak&&Math.abs(prompt.dx-weak.dx)<=3&&Math.abs(prompt.dy-weak.dy)<=3
      weak=prompt?.weak?prompt:null
      if(weak&&!interact&&!corroborated){
        remember({...scores,action:'wait'})
        await p.sleep(300)
        continue
      }
      if (interact||corroborated) {
        nav.phase = '操作机关'
        remember({...scores,action:'f'})
        p.log('已到装置前，按 F 操作')
        await p.press('f')
        const next = await p.wait(explore ? ['puzzle',active] : [active], 9000)
        if (next === active) {
          nav.phase = '已启动'
          return
        }
        continue
      }
      const goal = s.marker(false,mode), mini = s.marker(true)
      const camera = mini || route.stairs ? s.camera() : null
      const sample = {...scores, goal:point(goal), mini:point(mini), source:goal?.source,
        heading:camera ? Math.round(Math.atan2(camera.y,camera.x)*180/Math.PI) : null}
      const step = route.next(s,goal,mini,camera)
      if (s.turnScore !== undefined) sample.plinth = Math.round(s.turnScore * 100)
      if (announced !== nav.phase) {
        p.log(mode + '机关，' + nav.phase)
        announced = nav.phase
      }
      if (!step) {
        remember({...sample,action:'wait'})
        if (nav.phase === '受阻') stop('绕障后仍受阻')
        if (++misses >= 24) {
          if (route.stairs) stop('台阶路线未确认')
          if (route.stalled >= 2) stop('小地图位置未变化')
          stop(mini ? '视野方向或目标不稳定' : '未找到目标文字和标记')
        }
        await p.sleep(300)
        continue
      }
      if (nav.moves >= 26 || Date.now() >= deadline) stop('未到达交互范围')
      misses = 0
      nav.moves++
      route.previous = {goal,mini}
      const [action,duration,jump=false] = step
      const ms = Math.round(duration)
      remember({...sample,action,ms,jump})
      await p.press(action, ms, 600, jump)
    }
    stop('机关定位超时')
  }

  async endless(mode, waves) {
    await this.select(mode, waves-1)
    await this.finishEndless(mode, waves)
  }

  async startWave(mode, continuing, qPressed) {
    const {p} = this
    const defend = mode === '扼守'
    const active = defend ? 'defending' : 'exploring'
    const field = [defend ? 'defenseStart' : 'exploreStart', active]
    await this.enter(field, continuing)
    await p.sleep(1100)
    if (defend) await this.defend()
    else await this.explore()
    if (!qPressed && await p.wait([active, 'vote']) === active) {
      await p.press('q')
      p.log(mode + '机关已启动，已按一次主控角色的 Q，等待结算')
      return true
    }
    return qPressed
  }

  async finishEndless(mode, waves) {
    const {p}=this
    await this.startWave(mode,false,false)
    if(waves>1)return this.waitAutoEnd(mode,waves)
    await p.wait(['vote'],180000)
    await p.sleep(600)
    if(p.read()!=='vote'){
      if(!p.watchReturn)throw Error('轮次结算已切换')
      await p.wait(['vote'],2000)
    }
    await p.mouse(430,493)
    await p.wait(['result'],45000)
    p.status.finished++
    p.log(mode+'已完成 1 波')
    if(!p.status.mod&&!p.status.asset)await p.checkpoint?.('wave')
    await this.exit()
  }

  // In native endless mode there is only one entry, one Q and one final
  // settlement. The intermediate countdown may not contain a vote button.
  async waitAutoEnd(mode,waves,reconnect=false) {
    const {p,s}=this
    if(!reconnect&&waves>1)p.startBattle?.(mode)
    const active=mode==='扼守'?'defending':'exploring'
    const letter=reconnect||(p.status.mod??p.status.asset)?.pendingLetter
    const observe=letter&&p.status.track&&this.waveReader?.(mode,waves)
    let seen
    let wave=1, between=false, voteAt, leaving=false, due=Date.now()+235000
    const started=Date.now()
    let away, resumed, lastNote=started
    p.log(mode+(reconnect?'重连原密函副本，只等结算':letter?'自动轮次已启动，计划 '+waves+' 封，等待结算':'自动轮次 1/'+waves))
    for(;;){
      if(Date.now()>due)throw Error(letter?'密函自动轮次长时间未见战斗恢复或结算':'自动轮次未等到下一波或最终结算')
      const state=p.read()
      p.watchReturn?.(state,state==='result')
      if(state==='result')break
      if(reconnect&&['world','menu','commissions'].includes(state)){
        await p.sleep(900)
        if(p.read()===state)return
        continue
      }
      const countdown=s.has('autoAgain',.51)&&s.has('autoNext',.38)
      if(state==='letterReward'&&letter&&s.letterRewardState().selected>0)
        throw Error('密函报酬已勾选其他项，未点击')
      // Neither HUD observation nor a returning battle authorizes a vote.
      if(letter&&!leaving){
        const now=Date.now()
        if(observe&&!countdown&&(state===active||state==='unknown')){
          const n=await observe(now)
          if(n){seen=n;due=now+235000}
        }
        if(state!==active||countdown){
          away??=now
          resumed=undefined
        }else if(away!==undefined){
          resumed??=now
          if(now-resumed>=800){
            if(resumed-away>=2000){
              due=now+235000
              if(!seen&&now-lastNote>=45000){
                p.log(mode+'密函战斗已恢复，等待结算，已运行 '+Math.floor((now-started)/1000)+' 秒')
                lastNote=now
              }
            }
            away=resumed=undefined
          }
        }
      }
      // The battle HUD briefly returns after the final leave vote, before
      // MVP and the result. A plain vote is not evidence of another wave.
      if(!leaving&&wave<waves&&countdown)between=true
      if(between&&state===active&&!countdown&&!leaving){
        wave++
        if(!seen)p.log(reconnect?mode+'重连后观察到续波，等待结算':mode+'自动轮次 '+wave+'/'+waves)
        between=false
        due=Date.now()+235000
      }
      if(state==='vote'&&!countdown&&!leaving&&!reconnect){
        voteAt??=Date.now()
        // Only leave a stable final vote. Never click Continue for the game.
        if(Date.now()-voteAt>=1200&&wave===waves){
          p.log(mode+'已到末波，确认撤离票')
          await p.mouse(430,493)
          leaving=true
          due=Date.now()+55000
        }
      }else voteAt=undefined
      if(!reconnect&&!leaving&&!countdown&&state===active)await p.battleAction?.(state)
      if(state==='nextBonus'&&!letter&&!leaving&&wave<waves)await this.noBoost(state)
      await p.sleep(420)
    }
    await p.sleep(500)
    await p.wait(['result'],4500)
    if(reconnect)return this.exit()
    p.status.finished+=wave
    if(!p.status.mod&&!p.status.asset)await p.checkpoint?.('wave')
    p.log(mode+'自动轮次已结算，'+(letter?'待核对密函库存':'观察到 '+wave+'/'+waves+' 波'))
    await this.exit()
    if(!letter&&wave!==waves)throw Error('自动轮次提前结束或中间画面未核实')
  }

  async run({mode, waves}) {
    const p = this.p
    await this.openJournal()
    if (mode === 'daily') return this.daily()
    if (mode !== '驱离') return this.endless(mode, waves)
    await this.driveOff(waves)
  }
}
