class ReturnedAfterRefresh extends Error {}
// The panel scrolls the "不使用" label up by 29 px to reveal the next row.
function letterRow(s){
  if(s.has('watermark'))return 302
  if(s.find('watermark',587,301,587,304))return 370
}
function letterSlots(y){
  const start=y===302?681:607
  return Array.from({length:y===302?8:9},(_,i)=>({x:start+i*74,y}))
}
function pickTitle(...crops){
  const votes=new Map()
  for(const crop of crops){
    const name=readLabel(crop,cleanName)
    if(name)votes.set(name,(votes.get(name)??0)+1)
  }
  if(!votes.size)return readLabel(crops.flat(),cleanName)
  const [a,b]=[...votes].sort((a,b)=>b[1]-a[1])
  return b&&a[1]===b[1]?'':a[0]
}
function uniqueLetterCandidate(candidates){
  need(candidates.length===1,'目标密函图标不唯一，未确认出战')
  return candidates[0]
}

class FarmGame extends ModGame {
  // Read two separate crops. A wave in progress is neither a paid letter
  // nor permission to vote. Keep the observed number out of billing.
  waveReader(mode,limit) {
    const {p}=this
    let after=0, highest=0
    return async now=>{
      if(now<after)return
      after=now+20000
      const [line,digits]=await p.labels([[22,187,149,24],[128,188,36,21]])
      const label=readLabel(line,v=>cleanLabel(v),.86)
      const n=numberLabel(digits)
      if(n>highest&&n<=limit&&label===mode+'当前轮次'+n){
        highest=n
        p.log(mode+'当前轮次 '+n+'/'+limit+'，结算后核对扣函')
        return n
      }
    }
  }

  async finishOne(mode,count=1) {
    if (mode==='驱离') return this.finishDrive(count)
    const {p}=this
    const info=p.status.mod??p.status.asset
    if(count>1)return this.finishEndless(mode,count)
    if (!info?.pendingLetter || info.pendingRefill) return this.finishEndless(mode,1)
    need(info.execute && info.stage?.mode===mode && allowed.includes(mode),'未核实单次无尽密函')
    await this.startWave(mode,false,false)
    // A single letter can offer the reward on either side of the exit vote.
    // Remove each action from the wait list once handled, even on a slow stream.
    let end=['result','vote','letterReward']
    let state=await p.wait(end,180000)
    while (state!=='result') {
      if (state==='letterReward') {
        end=end.filter(k=>k!=='letterReward')
        state=await this.confirmLetterReward(end)
      } else {
        await p.sleep(600)
        state=await p.wait(end,4000)
        if (state!=='vote') continue
        end=end.filter(k=>k!=='vote')
        await p.mouse(430,493)
        state=await p.wait(end,45000)
      }
    }
    await p.sleep(700)
    await p.wait(['result'],4000)
    p.status.finished++
    p.log(mode+'密函已结算，退出核对库存')
    await this.exit()
  }

  async enter(field) {
    const first=await this.p.wait(['bonus','nextBonus',...field],85000)
    if (first==='bonus' || first==='nextBonus') await this.noBoost(first)
    await this.p.wait(field,85000)
  }

  async waitDriveResult(continuing) {
    const {p}=this
    const info=p.status.mod??p.status.asset
    if (!info?.pendingLetter || info.pendingRefill) return super.waitDriveResult(continuing)
    need(info.execute && info.stage?.mode==='驱离' && (!continuing||info.batchSize>1),'未核实单次驱离密函')
    if(info.batchSize>1){
      // Some auto runs show only the last result. A new reward cycle is a
      // sign of progress, never proof of letter use or a reason to click.
      let entered=!continuing, reward=false, due=Date.now()+235000
      p.log('自动驱离，等待游戏选择首项报酬并结算')
      while(Date.now()<due){
        const state=p.read()
        // The previous round's result stays on screen during its countdown.
        p.watchReturn?.(state,state==='result')
        if(state==='result'&&entered)return
        if(state==='bonus'||state==='nextBonus'){
          entered=true
          await this.noBoost(state)
        }else if(state==='letterReward'){
          entered=true
          need(this.s.letterRewardState().selected<=0,'密函报酬已勾选其他项，未点击')
          reward=true
        }else if(state==='banishing'){
          entered=true
          if(reward)due=Date.now()+235000
          reward=false
          await p.battleAction?.(state)
        }
        await p.sleep(420)
      }
      throw Error('自动轮次未等到驱离结算')
    }
    // A short fight may finish entirely between frames. Neither the HUD nor
    // the kill counter is required to recognize a completed commission.
    const end=['result','letterReward']
    p.log('等待驱离密函结算')
    const first=await p.wait([...end,'bonus','nextBonus'],235000)
    if (first==='result') return
    if (first==='bonus' || first==='nextBonus') {
      await this.noBoost(first)
      if (await p.wait(end,235000)==='result') return
    }

    await this.confirmLetterReward()
  }

  async confirmLetterReward(after=['result']) {
    const {p,s}=this
    let previous
    // The title can arrive several frames before the cards slide into place.
    p.log('密函报酬选择，等待默认勾选稳定')
    for (let i=0;i<12;i++) {
      await p.sleep(450)
      const state=p.read()
      p.watchReturn?.(state,after.includes(state)||state==='letterReward')
      if (after.includes(state)) return state
      if (state!=='letterReward') {previous=undefined;continue}
      need(!s.has('buy') && !s.has('pick'),'密函报酬与其他面板冲突，未点击')
      const marks=s.letterRewardState()
      p.status.reward={...marks,attempt:i+1,confirmed:false}
      need(marks.selected<=0,'密函报酬勾选了其他项，未点击')
      if (marks.selected!==0 || !Number.isFinite(p.videoTime)) {previous=undefined;continue}
      if (p.videoTime>previous) {
        p.log('已核对密函报酬默认第一项，确认一次')
        await p.mouse(639,596)
        p.status.reward.confirmed=true
        return p.wait(after,45000)
      }
      previous=p.videoTime
    }
    throw Error('密函报酬选择未能连续核实第一项，未点击')
  }

  async exit() {
    const {p,s}=this
    await p.wait(['result'],45000)
    await p.mouse(1125,635)
    const refill=(p.status.mod??p.status.asset)?.pendingRefill
    await this.until(()=>['commissions','world','daily','menu','guide','reward'].includes(s.screen()) ||
      (refill && this.journalOverview()) ||
      (s.has('questLetters') && s.has('category')) || (s.has('letters') && s.has('sell')) ||
      (s.has('nightWing') && s.has('nightTab')) || (s.has('choose') && s.has(this.flag??'modFlag')),
      '委托结算返回',65)
    p.log('已退出委托')
  }

  async openLetter(info,preview=false) {
    const {s,p}=this
    need(!this.options.firstCopy || info.owned===0,'已持有目标首件，取消出战')
    need(info.letters>0 && info.rounds<this.options.maxRounds,'没有可用密函或已到次数上限')
    requireRotation(info,this.options)
    const again = await this.letters(info.target,info.element)
    need(again.letters===info.letters && again.owned===info.owned && again.shop===true,'持有数或商店入口已变化')
    const letter=this.letterIcon
    await p.dismissSearch?.()
    const rotation=await this.rotation()
    const {stage}=rotation
    requireRotation(rotation,this.options)
    need(stage && allowed.includes(stage.mode) && (!this.options.onlyMode || stage.mode===this.options.onlyMode),'等待下一次密函轮换')
    Object.assign(info,rotation)
    const {mode}=stage
    const count=letterBatch(info,this.options)+(preview?letterBatch(info,this.options,true):0)
    need(count>0,'已无密函缺口或场次')
    await this.configureWaves(mode,count)
    need(s.has('choose') && s.has(this.flag??'modFlag'),'未找到单人选择密函入口')
    await p.mouse(1127,654)
    try { await this.until(()=>s.has('pick') && s.has('pickOK') && !s.has('buy') && letterRow(s),'密函选择面板') }
    catch(e){
      if(!this.options.execute&&['狮鹫之天光·极昼','契约者之决断·精炼'].includes(info.target)){
        const canvas=document.createElement('canvas')
        canvas.width=640;canvas.height=360
        canvas.getContext('2d').drawImage(p.context.canvas,0,0,1280,720,0,0,640,360)
        p.status.attributeDiagnostics=[{target:info.target,stage:'选择面板等待失败',pick:s.has('pick'),pickOK:s.has('pickOK'),watermark:s.has('watermark'),
          image:canvas.toDataURL('image/jpeg',.4).split(',')[1]}]
      }
      throw e
    }
    // Recheck the panel offset after the list settles.
    const offsets=[0,1,-1,2,-2,3]
    const matches=({x,y})=>offsets.some(dx=>[0,-1,1].some(dy=>this.sameIcon(x+dx,y+dy,62,18,letter)))
    let candidates=[]
    for(let attempt=0;attempt<6&&!candidates.length;attempt++){
      await p.sleep(attempt?480:650)
      p.read()
      requireRotation(rotation,this.options)
      need(s.has('pick')&&s.has('pickOK')&&!s.has('buy'),'密函选择已变化')
      const row=letterRow(s)
      if(row)candidates=letterSlots(row).filter(matches)
    }
    need(candidates.length,'未能核对目标密函图标，未确认出战')
    uniqueLetterCandidate(candidates)
    for (const slot of candidates) {
      const {x,y}=slot
      const selected=()=>offsets.some(dx=>s.light(x+dx-34,y-33,2,81)>.6 && s.light(x+dx+32,y-33,2,81)>.6)
      p.read()
      need(s.has('pick') && s.has('pickOK'),'已离开选择面板')
      if (letterRow(s)!==y||!matches(slot)) continue
      if (!selected()) await p.mouse(x,y+2)
      await this.until(()=>s.has('pick') && s.has('pickOK') && selected(),'目标密函选中边框',4)
      // The selection border can appear before the name and stock finish animating.
      // Retry only the read, never the submission.
      const stillSelected=()=>letterRow(s)===y && selected() && matches(slot) &&
        s.has('pick') && s.has('pickOK') && !s.has('buy')
      let verified=false
      for (let attempt=0;attempt<3 && !verified;attempt++) {
        await p.sleep(attempt?650:400)
        p.read()
        requireRotation(rotation,this.options)
        need(stillSelected(),'密函选择已变化')
        // Stay inside the black number strip. The card artwork and white
        // border made a single "1" unreadable on freshly purchased letters.
        const half=Math.max(10,Math.min(30,4+4*String(info.letters).length))
        const [a,b,c,stock,c2,c3,c4,stock2,stock3,a2,a3,b2,b3]=await p.labels([[231,399,142,21],[239,417,124,22],[225,407,151,24],[x-half,y+37,half*2,15],
          [220,404,164,29],[230,406,115,23],[225,410,125,20],[x-half-2,y+35,half*2+4,19],[x-half,y+36,half*2,17],
          [225,397,160,23],[229,400,150,20],[230,416,150,25],[232,418,150,25]])
        if(['苏乙','狮鹫之天光·极昼','契约者之决断·精炼'].includes(info.target)&&!this.options.execute){
          const canvas=document.createElement('canvas')
          canvas.width=640;canvas.height=360
          canvas.getContext('2d').drawImage(p.context.canvas,0,0,1280,720,0,0,640,360)
          p.status.attributeDiagnostics=[{target:info.target,x,letters:info.letters,a,b,a2,a3,b2,b3,c,c2,c3,c4,stock,stock2,stock3,
            image:canvas.toDataURL('image/jpeg',.4).split(',')[1]}]
        }
        const wrapped=pickTitle(a,a2,a3)+pickTitle(b,b2,b3)
        // Small 鹫 and 祭 glyphs are ambiguous. These templates cover
        // both lines in the same frame, in addition to icon and stock.
        const lines={
          '狮鹫之天光·极昼':['pickGriffinSky','pickPolarDay'],
          '狮鹫之虚无·燎原':['pickGriffinVoid','pickWildfire'],
          '审判者之虚妄献祭':['pickJudgeVanity','pickSacrifice']
        }[info.target]
        const matched=lines?.every(k=>s.marks?.[k]&&s.has(k,.90))
        verified=numberLabel([...stock,...stock2,...stock3])===info.letters &&
          (exactName(wrapped,info.target) || exactName(pickTitle(c,c2,c3,c4),info.target) || matched)
      }
      if (!verified) continue
      p.read()
      requireRotation(rotation,this.options)
      need(stillSelected(),'已离开密函选择')
      if(preview){
        p.log('已核对选函全名和现有 '+info.letters+' 封，返回商店补足本批')
        await p.press('Escape')
        await this.until(()=>!s.has('pick')&&s.has('choose'),'返回密函委托')
        return
      }
      info.batchSize=count
      info.pendingLetter=true
      delete p.status.reward
      delete p.status.navigation
      await p.checkpoint('letter')
      p.read()
      if(!currentRotation(rotation))await this.verifyUnused(info)
      need(stillSelected(),'密函选择已变化')
      p.log('已核对库存，单人'+mode+'计划使用 '+count+' 封密函')
      await p.mouse(1030,462)
      return this.settleLetter(info,mode)
    }
    throw new Error('未能核对目标密函，未确认出战')
  }

  async settleLetter(info,mode) {
    const {s,p}=this
    const before=p.status.finished
    let returned,previous,lastFrame
    // An hour boundary alone never aborts combat. Detect the game's own
    // forced exit on two successive frames, while a normal wait is pending.
    p.watchReturn=(state,matched)=>{
      if(matched||currentRotation(info)||p.video?.paused||p.video?.readyState<2){previous=null;return}
      if(Number.isFinite(p.videoTime)&&p.videoTime===lastFrame)return
      lastFrame=p.videoTime
      const screen=['menu','world','commissions','result','guide','daily','reward'].includes(state)?state:
        s.has('letters')&&s.has('sell')?'letters':
        s.has('choose')&&s.has(this.flag??'modFlag')&&!s.has('pick')?'choose':null
      if(screen&&screen===previous)throw new ReturnedAfterRefresh(screen)
      previous=screen
    }
    try{
      await this.finishOne(mode,info.batchSize??1)
    }catch(e){
      if(!(e instanceof ReturnedAfterRefresh))throw e
      returned=e.message
    }finally{
      delete p.watchReturn
    }
    if(returned){
      p.log('整点刷新后游戏已返回，先复核本批库存')
      if(returned==='result')await this.exit()
    }
    const planned=info.batchSize??1
    const {after,used}=await this.reread('未核实密函消耗或奖励，禁止继续',async()=>{
      const after=await this.letters(info.target,info.element)
      need(after.shop,'结算后未核实密函商店来源')
      if(returned&&after.letters===info.letters&&after.owned===info.owned&&p.status.finished===before)
        await this.verifyUnused(info)
      const used=info.letters-after.letters
      if(Number.isInteger(used)&&used>0&&used<=planned&&after.owned>=info.owned&&
        (used===planned||!currentRotation(info))&&used>=p.status.finished-before)return {after,used}
    })
    info.drops=(info.drops??0)+after.owned-info.owned
    Object.assign(info,after)
    info.rounds+=used
    info.pendingLetter=false
    delete info.batchSize
    p.log('已核对本批 '+used+'/'+planned+' 场，库存密函 '+info.letters+' 封')
    await p.checkpoint('verified')
  }

  async wing(info,owner=this) {
    const {s,p}=this
    // The gold wing route comes from the reward tooltip. Never use the purple drive-off drops as a substitute.
    const byElement={暗:['盛怒','追袭'],风:['背水','决断'],光:['专注','昂扬'],
      雷:['昂扬','决断'],火:['昂扬','决断'],水:['昂扬','唤醒']}
    const names=Object.entries(byElement).flatMap(([e,list])=>list.map(v=>[e,'海妖之羽翼·鼓舞·'+v]))
    for (const [element,target] of names) {
      if (info.rounds>=this.options.maxRounds) return false
      requireRotation(info,this.options)
      p.log('检查金羽翼 '+element+'属性'+target)
      let wing
      try {
        wing=await this.letters(target, element)
        if (!wing.shop) continue
        Object.assign(wing,await this.details(wing))
        if (!Number.isInteger(wing.level)||wing.level< -1||wing.level>=10) continue
        await this.letters(target,wing.element)
      } catch (err) {
        if (p.status.cancelled || !/同名|多个搜索结果|未找到对应属性|搜索结果不是/.test(err.message)) throw err
        continue
      }
      await p.mouse(1029,245)
      await this.until(()=>s.has('wingTip',.50) && s.has('tipStage',.65),'羽翼获取途径',5)
      const [drop,title]=await p.labels([[748,511,186,24],[741,224,254,25]])
      const level=readLabel(drop,t=>t.match(/(?:Lv\.?\s*)?(75|80)$/)?.[1])
      if (level!==(element==='火'?'80':'75') || !exactName(readLabel(title,cleanName),target)) continue
      await p.mouse(967,523)
      await this.until(()=>s.has('nightWing') && s.has('nightTab') && s.has('nightAccept'),'夜航手册金羽翼关卡')
      const mode=p.read()
      if (!allowed.includes(mode) || mode==='探险' && this.options.skipExploreUntil===nextRotation()) continue
      if(!this.options.execute){
        info.wing={element,target,mode,level:wing.level,stageLevel:Number(level),presetVerified:s.has('preset',.68)}
        p.log('只读核对金羽翼 '+mode+'，未出战')
        return true
      }
      const left=this.options.maxRounds-info.rounds
      let count=info.refillReason==='rotation'?Math.min(10,left):Math.max(1,Math.min(Math.ceil(left/2),
        (this.options.maxClues-info.spent)/10))
      p.log('核对金羽翼 '+mode+' 自动轮次，计划 '+count+' 场')
      try{
        await this.configureWaves(mode,count)
      }catch(e){
        // Only a free wing may shrink its batch. Reconfirm the settings
        // before recording an intent, never infer them from the last click.
        if(e.code!=='WAVE_COUNT'||count===1||p.read()!==mode||!s.has('preset',.68)||
          !s.has('nightWing')||!s.has('nightAccept')||!s.has('nightTab'))throw e
        requireRotation(info,this.options)
        const extra=s.repeats()
        if(!Number.isInteger(extra)||extra<0||extra===count-1)throw e
        count=extra<count-1?extra+1:1
        p.log('金羽翼轮次未设准，重新核对 '+count+' 场')
        await this.configureWaves(mode,count)
      }
      need(s.has('nightWing') && s.has('nightAccept') && s.has('nightTab'),'未能确认夜航手册')
      requireRotation(info,this.options)
      info.wing={element,target,mode,level:wing.level,stageLevel:Number(level),presetVerified:true}
      p.log((info.stage?'线索不足':'本小时无合适密函')+'，副目标 '+element+'属性'+target+'，'+mode+' '+count+' 场')
      info.batchSize=count
      info.pendingRefill=true
      await p.checkpoint('refill')
      if(!currentRotation(info))await owner.verifyUnused(info,'pendingRefill')
      need(p.read()===mode&&s.has('preset',.68)&&s.repeats()===count-1&&
        s.has('nightWing')&&s.has('nightAccept')&&s.has('nightTab'),'羽翼委托或轮换已变化')
      await p.mouse(1030,645)
      await this.until(()=>s.screen()==='bonus' ||
        !!s.find('begin',1080,630,1087,645,.73),'单人免费开始挑战')
      if (p.read()!=='bonus') {
        need(p.read()===mode && s.repeats()===count-1 && s.has('preset'),'羽翼本配队或次数变动')
        await p.mouse(1127,646)
        await p.wait(['bonus'])
      }
      await this.noBoost('bonus')
      await this.finishOne(mode,count)
      return true
    }
    return false
  }

  async refillOnce(info) {
    const {p,options:o}=this
    need(o.execute&&o.refill&&info.rounds<o.maxRounds&&currentRotation(info)&&
      !info.pendingRefill&&!info.pendingPurchase&&!info.pendingLetter&&!info.pendingUpgrade,'不能继续补线索')
    const before=info.balance, letters=info.letters, owned=info.owned, level=info.level
    const started=p.status?.finished
    info.refillReason=info.stage?'insufficient':'rotation'
    // Assets override letters() and quote(). Use the MOD reader for the wing itself.
    const farm=info.kind?new FarmGame(p):this
    farm.options=o
    if(!await farm.wing(info,this)){info.outcome='no_wing';return}
    const inspect=async()=>{
      if(info.kind){
        const fresh=await this.letters(o.target)
        need(fresh.shop&&fresh.owned===owned&&fresh.letters===letters,'补线索后目标密函或材料已变化')
        info.balance=(await this.offer(fresh)).balance
      }else await this.inspect(info.target,info.element)
    }
    await inspect()
    const count=info.batchSize??1
    const error='金羽翼补刷结算或线索增量未核实，需只读复查'
    need(info.letters===letters&&Number.isSafeInteger(info.balance)&&info.balance>=before,error)
    if(info.balance<before+10*count){
      const balance=info.balance
      const matches=()=>info.shop&&info.unit===10&&info.owned===owned&&info.level===level&&
        info.letters===letters&&info.balance===balance
      need(p.status?.finished-started===count&&matches(),error)
      p.log('金羽翼整批实得低于预估，再次只读核对余额和库存')
      await inspect()
      need(matches(),error)
    }
    info.rounds+=count
    info.refillRounds=(info.refillRounds??0)+count
    delete info.batchSize
    delete info.pendingRefill
    p.log('本轮羽翼实得 '+(info.balance-before)+' 线索')
    await p.checkpoint('verified')
    if(info.balance===before||info.kind||info.refillReason==='rotation'||info.rounds>=o.maxRounds)info.outcome='refilled'
  }

  async farm(info) {
    const {p,options}=this
    while (true) {
      need(!info.pendingPurchase && !info.pendingUpgrade && !info.pendingLetter && !info.pendingRefill,'上一次操作尚未确认，暂停执行')
      if (info.level===10) {info.outcome='complete'; return}
      if (options.firstCopy && info.owned>0) {info.outcome='farmed';return}
      if(options.rotationUntil&&options.rotationUntil!==nextRotation()){info.outcome='rotation';return}
      if (info.owned && info.level===null) throw new Error('不能核实最高等级，不消耗材料')
      if(options.cluesOnly&&!info.stage&&!completeRows(info.rows)&&!enoughCopies(info))
        throw Error('密函委托列表未读清，无法确认本小时轮换')
      if (!info.stage&&!options.cluesOnly&&!options.upgradeOnly) {
        if(decide(info,options)==='wing')return this.refillOnce(info)
        if(options.suggestion||options.onlyMode){info.outcome='rotation';return}
      }
      if (!options.cluesOnly && !options.stockOnly && !options.firstCopy && info.owned &&
        (info.level<5 || info.owned>1 && info.levels?.includes(0))) {
        const prior=info.level, owned=info.owned, letters=info.letters, balance=info.balance
        const changed=await this.strengthen(info)
        if (changed) {
          await this.inspect(info.target,info.element)
          if(options.upgradeOnly)need(letters===info.letters && balance===info.balance,'升级后密函或线索有变化，需核对')
          need(info.level === (prior<5 ? 5 : prior+1) && owned-info.owned===info.pendingUpgrade.materials,
            '未能核实提升后的等级与件数，未重试')
          if(prior>=5 && info.amplifyPreview){
            info.ampMaterial=(info.ampMaterial||0)+info.amplifyPreview.material
            info.ampCoins=(info.ampCoins||0)+info.amplifyPreview.coins
            delete info.amplifyPreview
          }
          delete info.pendingUpgrade
          info.upgrades++
          await p.checkpoint?.('verified')
          continue
        }
      }
      if(options.upgradeOnly || !options.stockOnly&&!options.firstCopy&&enoughCopies(info)){
        info.outcome=info.level<5?'base_currency':options.cluesOnly?'amp_currency':'materials'
        return
      }
      const action=decide(info,options)
      if (action==='buy') {
        if(info.letters>0)await this.openLetter(info,true)
        const fresh=await this.letters(info.target,info.element)
        need(fresh.letters===info.letters && fresh.owned===info.owned && fresh.shop,'库存变化，取消本次兑换')
        Object.assign(info,await this.details(info,true))
        continue
      }
      if (action==='open') {
        const before=info.rounds
        await this.openLetter(info)
        // Graduation owns the total cap. After a settled batch crosses an
        // hour, return actual usage and let it size the next batch afresh.
        const settledAcrossHour=options.cluesOnly&&info.rounds>before&&options.rotationUntil&&
          options.rotationUntil!==nextRotation()
        if (settledAcrossHour||(options.stockOnly||options.firstCopy||options.cluesOnly) &&
            (info.rounds>=options.maxRounds || options.firstCopy&&info.owned>0)) {
          Object.assign(info,await this.details(info))
          await p.checkpoint('verified')
          info.outcome='farmed'
          return
        }
        if(options.rotationUntil && options.rotationUntil!==nextRotation()){
          info.outcome=info.rounds>=options.maxRounds?'limit':'rotation'
          return
        }
      }
      else if (action==='wing') {
        await this.refillOnce(info)
        if(info.outcome)return
        continue
      } else {
        info.outcome=action
        return
      }
      await this.inspect(info.target,info.element)
      await p.checkpoint?.('verified')
    }
  }
}
