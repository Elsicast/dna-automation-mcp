// Ordinary, single-player material commissions. Never part of the letter rotation.
class BreakthroughGame extends Game {
  phase(phase) {
    this.p.status.material.phase=phase
    this.p.log(phase)
  }

  // Two decoded frames must agree. A paused video must not reuse the last HUD.
  async stable(probe, label, timeout=9000) {
    const {p}=this
    const end=Date.now()+timeout
    let previous, frame
    do {
      const state=p.read()
      if(p.videoTime!==frame){
        frame=p.videoTime
        const value=p.video.readyState>=2&&!p.video.paused ? probe(state) : null
        if(value&&previous===value)return value
        previous=value
      }
      await p.sleep(230)
    } while(Date.now()<end)
    throw Error('未能连续确认'+label)
  }

  weaponPage() {
    const {s}=this
    return s.has('mediate')&&s.has('mediateText')&&s.has('mediateTeam',.82)&&
      s.has('mediateBox',.78)&&s.has('mediateWeapon',.78)&&s.has('mediateRewards')&&
      !!s.find('begin',1082,632,1086,644,.75)
  }

  weaponReady() {
    const {s}=this
    return this.weaponPage()&&s.selected(7)&&s.has('mediateTier')&&s.has('mediate80')
  }

  async weaponStart() {
    await this.stable(()=>this.weaponReady(),'调停 VII Lv.80、预设配置10、远程武器及箱子魔灵')
    this.phase('调停 VII 单人挑战')
    await this.p.mouse(1126,649)
    await this.p.wait(['bonus'])
    await this.noBoost('bonus')
  }

  atFuse() {
    const {s}=this, key=s.operation()
    return key.key>=.62&&!!s.find('exposeFuse',836+key.dx,347+key.dy,840+key.dx,351+key.dy,.66)
  }

  async approach() {
    const {p,s}=this
    this.phase('接近调停机关')
    const route=new ObjectiveRoute('扼守')
    const nav=p.status.navigation=route.status
    nav.mode='调停'
    const ready=()=>s.has('battle',.52)&&s.has('mediateHUD',.62)&&s.has('mediateStart',.63)
    await this.stable(ready,'调停机关目标',85000)
    await p.sleep(850)
    const end=Date.now()+50000
    let last
    while(Date.now()<end&&nav.moves<20){
      p.read()
      if(p.video.readyState<2||p.video.paused||p.videoTime===last||!ready()){await p.sleep(300);continue}
      last=p.videoTime
      if(this.atFuse()){
        await this.stable(()=>ready()&&this.atFuse(),'F 暴露引信',3500)
        nav.phase='暴露引信'
        await p.press('f')
        return
      }
      const goal=s.marker(false,'探险'), mini=s.marker(true)
      const step=route.next(s,goal,mini,mini?s.camera():null)
      if(!step){
        if(nav.phase==='受阻')break
        await p.sleep(300)
        continue
      }
      route.previous={goal,mini}
      const [action,duration,jump=false]=step
      // There are two sets of steps behind the console. Slow down before the
      // small-map icon vanishes and allow time for the F row to appear.
      const range=mini&&Math.hypot(mini.x-96,mini.y-101)
      const ms=action==='w'&&!jump ? range>10?Math.min(2600,Math.round((range-6)*141)):
        goal?.y>=365?290:435 : Math.round(duration)
      nav.moves++
      const point=v=>v&&[v.x,v.y,Math.round(100*v.score)]
      nav.history.push({phase:nav.phase,action,ms,jump,goal:point(goal),mini:point(mini),source:goal?.source})
      if(nav.history.length>5)nav.history.shift()
      await p.press(action,ms,800,jump)
    }
    throw Error('调停机关未进入交互范围')
  }

  roleReady(index,extra=0) {
    const {s}=this
    return s.selected(7)&&s.has('roleVII')&&s.has('roleRewards')&&s.has('preset',.68)&&
      s.has('element'+index,.91)&&s.repeats()===extra&&!!s.find('begin',1082,632,1086,644,.75)
  }

  async openStage(options) {
    const {p,s}=this
    await this.openJournal()
    if(options.mode==='角色突破'){
      const index='水火风雷光暗'.indexOf(options.element)
      await this.prepare('探险',0)
      if(!s.has('roleRewards'))throw Error('未找到探险属性栏')
      if(!s.has('element'+index,.91))await p.mouse([813,889,966,1042,1121,1194][index],613)
      await this.stable(state=>state==='探险'&&this.roleReady(index),'探险 VII、属性及日常配队')
      return
    }
    await this.openCard('调停',()=>{
      const label=s.find('mediateCard',63,463,838,467,.74)
      if(label&&s.find('weaponCard',label.x-2,446,label.x+2,449,.72))return {x:label.x+18,y:418}
    })
    await this.stable(()=>this.weaponPage(),'调停、预设配置10、远程武器及箱子魔灵')
    if(!s.selected(7))await p.mouse(105,413)
    await this.stable(()=>this.weaponReady(),'调停 VII Lv.80')
  }

  async inventory({mode,slot,element,material}) {
    const {p,s}=this
    const role=mode==='角色突破'
    let x,y
    if(role){
      if(p.read()!=='探险'||!this.roleReady('水火风雷光暗'.indexOf(element)))throw Error('探险属性变化')
      x=[65,127,190,251][slot+Number(s.has('firstReward',.8))]
      y=631
    }else{
      p.read()
      if(!this.weaponReady())throw Error('调停入口变化')
      await p.mouse(552,630)
      await this.stable(()=>s.has('matRewards')&&s.has('matExit')&&s.has('partRows')&&
        s.has('mediumParts')&&s.has('lowParts'),'调停部件掉落列表')
      x=355+(slot%11)*57
      y=slot<11?400:455
    }
    await p.mouse(x,y)
    const locate=()=>s.find('tipHeld',x+34,202,x+54,538,.82)||
      s.find('tipHeld',Math.max(0,x-286),202,x-265,538,.82)
    await this.stable(()=>!!locate(),'材料持有数')
    const tip=locate(),a=tip.x,b=tip.y
    const [title,type,first,second]=await p.labels([[a-3,b-46,role?110:143,23],[a-3,b+22,125,23],
      [a-3,b-4,100,24],[a-2,b-3,110,24]])
    const owned=countLabel(first)
    const category=role?element+'属性':slot%6<3?'近战武器':'远程武器'
    // Dense glyphs in these two titles are unreliable at 720p.
    const mark=material==='淬焰镣铐'?'fireCollar':material==='黑曜匙'?'darkKey':null
    const named=readLabel(title)===cleanLabel(material)||mark&&s.score(mark,a-2,b-46)>.88
    if(!named||readLabel(type)!==category+'突破材料'||
       owned===null||owned!==countLabel(second))throw Error('未能核实突破材料名称、类别或持有数')
    p.read()
    if(s.score('tipHeld',a,b)<.82)throw Error('突破材料详情已变化')
    await p.press('Escape')
    if(!role){
      await this.stable(()=>s.has('matRewards')&&s.has('matExit'),'委托报酬详情')
      await p.mouse(945,230)
      await this.stable(()=>this.weaponReady(),'调停 VII')
    }
    return owned
  }

  async roleWave(element,waves) {
    const {p}=this
    await this.configureWaves('探险',waves)
    await this.stable(state=>state==='探险'&&this.roleReady('水火风雷光暗'.indexOf(element),waves-1),'探险 VII 属性及配队')
    this.phase('探险 VII '+element+'属性单人挑战')
    await p.mouse(1128,649)
    await p.wait(['bonus'])
    await this.noBoost('bonus')
    await this.finishEndless('探险',waves)
  }

  async run(options) {
    const {p}=this
    const {mode,element,material,need,waves}=options
    const info=p.status.material={name:material,need,element,stage:mode==='调停'?'调停 VII':'探险 VII'}
    this.phase('选择'+info.stage)
    await this.openStage(options)
    if(material){
      info.before=info.owned=await this.inventory(options)
      info.verifiedRounds=0
      this.phase(material+' 持有 '+info.owned+'/'+need)
    }
    while(p.status.finished<waves&&(!material||info.owned<need)){
      if(mode==='调停')await this.mediate()
      else {
        const left=waves-p.status.finished
        await this.roleWave(element,material?roleBatch(options.slot,need-info.owned,left):left)
      }
      if(!material&&p.status.finished>=waves)break
      await this.openStage(options)
      if(material){
        const current=await this.inventory(options)
        if(current<info.owned)throw Error('突破材料库存减少，需重新核实')
        info.owned=current
        info.verifiedRounds=p.status.finished
        this.phase(material+' 复核 '+current+'/'+need)
        await p.checkpoint?.('wave')
      }
    }
    if(material){
      info.enough=info.owned>=need
      info.gained=info.owned-info.before
      this.phase(info.enough?'突破材料数量已够':'本段结束，突破材料仍有缺口')
    }
  }

  battleState() {
    const {s}=this
    if(s.has('fusePuzzle',.65)&&s.has('fuseCenter',.72)&&s.has('quickWord')&&s.has('quickF'))return 'puzzle'
    if(!s.has('battle',.52)||!s.has('mediateHUD',.62))return
    if(s.has('mediateActive',.62)&&s.has('firework',.65)&&s.has('fireworkLeft',.65))return 'active'
    if(s.has('canExtract',.72)&&s.has('greenExit',.65)&&!s.has('firework',.5)&&
       s.count(26,212,18,18,(r,g,b)=>g>124&&g>r+36&&b>r+12)>45)return 'extract'
  }

  async hack() {
    const {p}=this
    for(let attempt=1;attempt<=2;attempt++){
      const state=await this.stable(()=>this.battleState(),'引信机关或快速破解')
      if(state!=='puzzle')return
      this.phase('按 F 快速破解引信机关')
      p.status.navigation.quickAttempts=attempt
      await p.press('f',attempt===1?330:650,1650)
    }
    await this.stable(()=>['active','extract'].includes(this.battleState()),'破解完成')
  }

  // Search for the red diamond over the fuse, excluding the minimap and
  // mission text. Colour alone would also match enemies and the staircase.
  fuse() {
    const {s}=this
    let best
    for(let y=78;y<490;y++)for(let x=344;x<936;x++){
      const i=(y*1280+x)*4
      if(s.pixels[i]<164||s.pixels[i]-s.pixels[i+1]<88||s.pixels[i]-s.pixels[i+2]<50)continue
      // The diamond can overlap hair or the pet. Require the bright red core
      // and its four dark edges in addition to the grayscale outline.
      const score=s.score('fuseMark',x-10,y-10)
      if(score<=(best?.score??.53))continue
      let edges=0
      for(const d of [1,-1,1280,-1280]){
        const red=s.pixels[i+8*d]
        if(red-s.pixels[i+8*d+1]>60&&red-s.pixels[i+20*d]>34)edges++
      }
      if(edges>=3)best={x,y,score}
    }
    return best
  }

  async destroy() {
    const {p}=this, info=p.status.material
    this.phase('瞄准大烟花引信')
    const end=Date.now()+42000
    info.shots=0
    info.aims=0
    while(Date.now()<end){
      let point
      const state=await this.stable(()=>{
        const hud=this.battleState()
        if(hud==='extract')return hud
        const next=hud==='active'&&this.fuse()
        const steady=next&&point&&Math.hypot(next.x-point.x,next.y-point.y)<=5
        point=next
        if(steady)return 'target'
      },'大烟花引信标记或撤离提示',10500)
      if(state==='extract')return
      // Aim just above the diamond, keeping it clear of the white crosshair.
      const dx=point.x-640,dy=point.y-379
      info.marker=[point.x,point.y]
      if(Math.abs(dx)<=7&&Math.abs(dy)<=10){
        if(info.shots>=4)throw Error('引信未被击破，已停止射击')
        info.shots++
        await p.shoot()
      }else{
        if(info.aims>=12)throw Error('引信未对准，已停止校准')
        const step=d=>Math.max(-85,Math.min(85,Math.round(d/2)))
        info.aims++
        p.relative('mousemove',step(dx),step(dy))
        await p.sleep(520)
      }
    }
    throw Error('未确认引信被击破')
  }

  async mediate() {
    await this.weaponStart()
    await this.approach()
    await this.hack()
    this.p.status.navigation.phase='已启动'
    await this.destroy()
    await this.extract()
  }

  async extract() {
    const {p,s}=this
    await this.stable(()=>this.battleState()==='extract'&&s.has('supportKey',.65)&&s.has('supportBox',.6),
      '可前往撤离点及箱子魔灵 Z 支援',12000)
    this.phase('已开放撤离点，按 Z 触发遁逃')
    await p.press('z',180)
    await p.wait(['result'],45000)
    this.phase('调停 VII 已结算')
    p.status.finished++
    await p.checkpoint?.('wave')
    await this.exit()
  }
}
