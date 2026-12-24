// Role and weapon letters share the batch picker with MODs.
// Re-read the specific component in the live quote before using even a stored letter.
class AssetGame extends FarmGame {
  async readReward(x,y,width) {
    const [title,...counts]=await this.p.labels([[x-4,y-45,Math.min(243,width),25],
      [x-2,y,124,22],[x-2,y,100,22],[x-2,y-1,91,23]])
    const agreed=counts.map(countLabel).filter(n=>n!==null)
    need(agreed.length>=2&&new Set(agreed).size===1,'持有数不一致，停止操作')
    return {reward:readLabel(title),count:agreed[0]}
  }

  async letters(target) {
    const {s,p,options:o}=this
    await this.menu()
    await p.mouse(120,643)
    await this.until(()=>s.has('letters') && s.has('sell'),'委托密函')
    await p.mouse(o.kind==='角色'?420:570,19)
    await p.sleep(950)
    let letters=null
    for(let i=0;i<2;i++) {
      p.read()
      need(s.has('letters') && s.has('sell'),'离开密函分类')
      await p.search(233,584,target)
      await this.until(()=>s.has('modReward') && s.has('questArrow'),'密函结果',5)
      const width=Math.min(275,61+target.length*16)
      const [a,b]=await p.labels([[916,116,width,23],[916,137,127,23]])
      if(!exactName(readLabel(a,cleanName),target))continue
      // A lone digit can disappear on the wide line. Confirm it with the title again.
      letters=await this.letterStock(b,target,width)
      break
    }
    need(letters!==null,'未能核对密函全名与库存')
    p.read()
    const shop=s.has('shopSource') && s.has('shopArrow')
    this.letterIcon=this.icon(210,149,62)
    this.rewardIcon=this.icon(1030,252,52)
    await p.mouse(1030,249)
    const tip=()=>s.find('tipHeld',744,190,758,370,.77)
    await this.until(tip,'第一档奖励持有数',5)
    const {x,y}=tip()
    const {reward,count:owned}=await this.readReward(x,y,85+target.length*15)
    const expected=(o.kind==='角色'?'思绪片段':'设计稿')+cleanLabel(target)
    need(reward===expected&&owned!==null,'第一档奖励或持有数未能核对')
    await p.press('Escape')
    await this.until(()=>s.has('letters')&&s.has('questArrow')&&!tip(),'返回密函页')
    return {kind:o.kind,target,letters,shop,owned,reward}
  }

  async assetQuote(info,q) {
    const {s,p,options:o}=this
    need(q.isClue && q.unit===10 && q.balance!==null,'只允许每封 10 线索')
    q.gold=this.sameIcon(465,319,52,27) && s.count(437,350,54,6,(r,g,b)=>r>190&&g>135&&r>b+25)>65
    need(q.gold,'金色奖励图标与密函页不同')
    // A badge in the quote shows the existing weapon or the character's rank.
    const bright=s.count(507,248,204,18,(r,g,b)=>r>120&&g>120&&b>120)
    const [badge]=await p.labels([[502,245,Math.min(240,info.target.length*15+43),23]])
    q.badge=readLabel(badge,t=>cleanLabel(t).replace(/\?$/,''))
    const rank=['0','I','II','III','IV','V','VI','VII'][o.root]
    q.identity=o.kind==='武器'||o.acquiring===true?bright<3&&!q.badge:q.badge===cleanLabel(info.target)+rank
    if(!o.execute)return q
    const slot=o.gap.slot??0
    const pos=[465,533,593,663,722][slot]
    need([0,1,3,4].includes(slot)&&s.has('buy')&&s.has('quote'),'缺少已核实的部件栏')
    await p.mouse(pos,316)
    const tip=()=>s.find('tipHeld',pos-284,199,pos-267,374,.83) ||
      (slot===0&&s.find('tipHeld',506,199,520,374,.83))
    await this.until(tip,'目标奖励详情',5)
    const {x,y}=tip()
    Object.assign(q,await this.readReward(x,y,o.gap.name.length*15+22))
    await p.press('Escape')
    await this.until(()=>s.has('buy')&&s.has('quote')&&!tip(),'返回购买预览')
    return q
  }

  async offer(info) {
    const {s,p}=this
    p.read()
    need(info.shop && s.has('shopSource') && s.has('shopArrow') && s.has('letters'),'没有商店入口')
    await p.mouse(1178,533)
    await p.sleep(2450)
    return this.quote(info)
  }

  async run(o) {
    this.options=o
    this.flag=o.kind==='角色'?'roleFlag':'weaponFlag'
    const {s,p}=this
    const info=p.status.asset={kind:o.kind,target:o.target,rounds:0,spent:0,execute:o.execute}
    await this.openJournal(true)
    Object.assign(info,await this.letters(o.target))
    if(!info.shop){info.outcome='unavailable';return}
    Object.assign(info,await this.rotation())
    const fresh=await this.letters(o.target)
    need(fresh.letters===info.letters&&fresh.owned===info.owned&&fresh.shop,'密函或库存变化')
    const q=await this.offer(info)
    Object.assign(info,{balance:q.balance,unit:q.unit,badge:q.badge})
    if(!o.execute){
      if(o.previewSelection){
        need(info.shop&&info.letters>0&&info.stage&&info.presetVerified,'选函预览需要已核实的库存、轮换和配队')
        await this.openLetter(info,true)
        info.selectionVerified=true
      }
      info.outcome='inspect';return
    }
    if(o.rotationUntil&&o.rotationUntil!==nextRotation()){info.outcome='rotation';return}
    if(o.cluesOnly&&!info.letters&&!o.maxClues){info.outcome='budget';return}
    if(!info.stage){
      if(o.cluesOnly)need(completeRows(info.rows),'密函委托列表未读清，无法确认本小时轮换')
      if(decide(info,o)!=='wing'){info.outcome='rotation';return}
      await p.checkpoint('verified')
      return this.refillOnce(info)
    }
    requireRotation(info,o)
    if(!info.letters && o.refill && o.maxClues>=10 && info.balance<10){
      await p.checkpoint('verified')
      return this.refillOnce(info)
    }
    need(assetAllowed(info,q,o),'持有状态、缺口或预算未核实，不执行')
    await p.checkpoint('verified')
    if(!info.letters) {
      const confirmed=await this.buyBatch(info,assetAllowed)
      need(assetAllowed(info,confirmed,o),'已兑换，使用前复核失败')
    }
    await this.openLetter(info)
    if(o.cluesOnly&&o.gap.slot){
      const checked=await this.offer(info)
      need(checked.identity&&checked.reward===cleanLabel(o.gap.name)&&checked.count>=o.gap.owned,
        '未核实结算后的部件持有数')
      info.component={name:o.gap.name,slot:o.gap.slot,owned:checked.count}
      info.balance=checked.balance
      await p.checkpoint('verified')
    }
    info.outcome='complete'
    p.log('密函批次已结算，请复核材料与铸造状态')
  }
}
