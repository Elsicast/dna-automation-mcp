class ModGame extends Game {
  async until(test, label, seconds = 13) {
    const end = Date.now() + seconds * 1000
    do {
      this.p.read()
      if (test()) return
      await this.p.sleep(340)
    } while (Date.now() < end)
    throw new Error('无法确认' + label)
  }

  async letters(target, element) {
    const {p,s} = this
    if (p.read() !== 'menu') await this.menu()
    await p.mouse(120,643)
    await this.until(()=>s.has('letters') && s.has('sell'), '委托密函')
    await p.mouse(730,19)
    await this.until(()=>s.has('modTab') && s.has('modReward'), '魔之楔分类')
    await p.sleep(650)
    await p.search(233,584,target)
    await this.until(()=>s.has('letters') && s.has('modReward') && s.has('questArrow'), '魔之楔搜索结果',5)
    const results = []
    for (let index=0; index<6; index++) {
      if (index) await p.mouse(210+74*index,143)
      let [title,stock] = await p.labels([[916,116,279,23],[916,137,80,23]])
      let name = readLabel(title,cleanName)
      if (!index && !exactName(name,target)) {
        await p.sleep(850)
        ;[title,stock] = await p.labels([[915,116,273,23],[916,137,80,23]])
        name=readLabel(title,cleanName)
      }
      if (!index && !exactName(name,target)) {
        // The cloud keyboard can transfer the text before the list has filtered.
        // Reapply the filter once. Only the full reward name can identify an item.
        p.read()
        need(s.has('letters')&&s.has('modTab')&&s.has('sell'),'密函搜索栏已变化')
        p.log('重新筛选密函并核对全名 '+target)
        const filter=target.startsWith('海妖之羽翼·')?target.slice('海妖之羽翼·'.length):target
        await p.search(233,584,filter)
        await this.until(()=>s.has('letters')&&s.has('modTab')&&s.has('modReward')&&s.has('questArrow'),'密函筛选结果',5)
        ;[title,stock]=await p.labels([[916,116,279,23],[916,137,80,23]])
        name=readLabel(title,cleanName)
      }
      if (!exactName(name,target)) {
        if (!index) throw new Error('密函全名不匹配，当前识别为 '+(name||'空'))
        break
      }
      const letters = await this.letterStock(stock,target)
      const shop = s.has('shopSource') && s.has('shopArrow')
      // Compare the actual reward's role/element, not the icon color.
      need(s.count(871,212,311,8,(r,g,b)=>r>190 && g>135 && r>b+25)>950,'未识别第一档金色奖励')
      await p.mouse(1029,245)
      await this.until(()=>s.find('tipHeld',746,195,756,356,.70), '金色奖励详情',4)
      const {attr,category,owned}=await this.rewardDetails(target,element)
      if(this.options?.execute===false&&target==='百首之全盛·昂扬'){
        const canvas=document.createElement('canvas')
        canvas.width=640; canvas.height=360
        canvas.getContext('2d').drawImage(p.context.canvas,0,0,1280,720,0,0,640,360)
        p.status.attributeDiagnostics=[{index,name,attr,category,owned,requested:element,
          image:canvas.toDataURL('image/jpeg',.4).split(',')[1]}]
      }
      const onPage = {target,category,element:attr,letters,owned,shop,level:owned ? null : -1}
      const match = element ? element === attr : true
      const another = index < 5 && s.light(260+index*74,133,45,37) > .03
      await p.press('Escape')
      await this.until(()=>s.has('sell') && s.has('questArrow'),'密函列表')
      results.push(onPage)
      if (match && (element || !another)) {
        need(element || results.length === 1,'存在同名不同属性，请传入 element')
        this.letterIcon=this.icon(210+index*74,149,62)
        return onPage
      }
      if (!element) throw new Error('存在多个搜索结果，请指定具体属性')
      // Unselected card artwork can be dark even when another result exists.
      // Probe the bounded six slots and verify every full name and attribute.
    }
    throw new Error('未找到对应属性，已停止')
  }

  async rewardDetails(target,element) {
    const {p,s}=this
    let previous
    for(let pass=0;pass<2;pass++){
      // A moving tooltip can put the description under the old type label.
      // Re-locate both anchors without clicking or mixing the two readings.
      if(pass){
        await p.sleep(450)
        p.read()
      }
      const row=s.find('typeLabel',744,320,756,500,.64)
      const held=s.find('tipHeld',746,195,756,356,.70)
      if(!row && held && !pass)continue
      need(row && held,'无法核对魔之楔适用类型')
      const [type,heading,copies]=await p.labels([[745,row.y,234,22],
        [held.x+14,held.y-46,Math.min(228,target.length*15+18),25],[held.x-6,held.y+1,98,23]])
      const actual=await this.rewardName(heading,target,held.x,held.y-46)
      const owned=countLabel(copies)
      need(exactName(actual,target),'魔之楔奖励全名未核实')
      need(owned!==null && (previous===undefined || previous===owned),'魔之楔奖励持有数未核实')
      const attr=readLabel(type,t=>t.match(/([暗雷火光风水])属性/)?.[1])
      const category=readLabel(type,t=>t.match(/近战同律武器|远程同律武器|近战武器|远程武器|角色/)?.[0])
      if(attr || (category && !element))return {attr,category,owned}
      previous=owned
    }
    throw Error('未确认适用属性')
  }

  async letterStock(stock,target,titleWidth=279) {
    if(readLabel(stock)==='未持有')return 0
    const count=countLabel(stock)
    if(count>0)return count
    // "100" can lose its leading stroke on the wide line. Recheck the
    // same title, the labelled quantity and its isolated digits together.
    const [title,line,digits]=await this.p.labels([[916,116,titleWidth,23],[917,139,74,19],[960,141,32,15]])
    const n=numberLabel(digits)
    need(exactName(readLabel(title,cleanName),target)&&n>0&&countLabel(line)===n,'无法识别密函持有数')
    return n
  }

  async rewardName(heading,target,x,y) {
    const short=readLabel(heading,cleanName)
    if (exactName(short,target)) return short
    // A star precedes some names, but the gold wing title starts flush
    // with the quantity label. Re-read the full line, never match a suffix.
    // Extra border pixels can turn 祭 into 察 or hide 鹫. Keep the same
    // left edge and require two exact readings within a single crop.
    const [line,tight]=await this.p.labels([[x-5,y,Math.min(250,target.length*16+35),25],
      [x-5,y+3,Math.min(230,target.length*16+15),19]])
    const full=readLabel(line,cleanName)
    if(exactName(full,target))return full
    const mask=readLabel(tight?.slice(0,3)??[],cleanName)
    if(exactName(mask,target))return mask
    // Never pool a single matching mask with a single matching color read.
    return readLabel(tight?.slice(3,6)??[],cleanName)
  }

  async category(kind) {
    const {p,s}=this
    await this.menu()
    await p.mouse(120,643)
    await this.until(()=>s.has('letters') && s.has('sell'),'委托密函')
    await p.mouse({'魔之楔':730,'角色':420,'武器':570}[kind],19)
    await p.sleep(950)
    await this.until(()=>s.has('letters') && s.has('modReward') && s.has('questArrow') &&
      (kind!=='魔之楔'||s.has('modTab')),kind+'密函分类')
  }

  // Survey only the lists. The controller chooses a validated plan target before
  // starting a normal inspection, with a fresh quote and a fresh row selection.
  async survey(kinds,renew=false,onlyMode) {
    const {p}=this
    if(!renew)await this.openJournal(true)
    for(let attempt=0;attempt<2;attempt++){
      const lists=p.status.rotations={}
      try {
        for (const kind of kinds) {
          p.log('核对本小时的'+kind+'密函轮换')
          this.flag={'角色':'roleFlag','武器':'weaponFlag'}[kind]
          await this.category(kind)
          lists[kind]=await this.rotation(false,onlyMode)
          p.log(kind+'密函 '+lists[kind].rows.map(x=>x||'待核实').join('、'))
        }
        await this.menu()
        for(const list of Object.values(lists))requireRotation(list)
      }catch(e){
        if(e instanceof RotationExpired&&!attempt)continue
        throw e
      }
      await p.checkpoint(renew?'renew':'route')
      const choice=p.status.choice
      need(choice && currentRotation(lists[choice.kind??'魔之楔']),'密函轮换已刷新，请重新核对')
      return choice
    }
  }

  async rotation(preview=true,onlyMode=this.options?.onlyMode) {
    const {p,s} = this
    const validUntil=nextRotation()
    p.read()
    need(s.has('letters') && (this.flag || s.has('modTab')) && s.has('questArrow'), '已离开委托密函')
    await p.mouse(1128,577)
    // Each row has its own saved preset. The default row may be a different mission.
    const list=()=>s.has('choose')&&s.has(this.flag??'modFlag')
    await this.until(list,'密函委托类别和单人入口')
    await p.sleep(560)
    const readRows=async()=> (await p.labels([0,1,2].map(i=>[34,173+i*38,119,22]))).map(r=>readLabel(r,t=>t.normalize('NFKC').trim()))
    let rows=await readRows()
    if(!completeRows(rows)&&!pickStage(rows,onlyMode,this.options)){
      await p.sleep(600)
      rows=await readRows()
    }
    const stage = pickStage(rows,onlyMode,this.options)
    p.read()
    need(list(),'密函委托列表已变化')
    requireRotation({validUntil})
    if(!stage||!preview)return {rows,stage,validUntil,presetVerified:null}
    await p.mouse(98,185+stage.index*38)
    await this.until(()=>s.screen()===stage.mode&&list(),'密函目标关卡'+stage.mode)
    await p.sleep(520)
    requireRotation({validUntil})
    need(p.read()===stage.mode&&list(),'选中的密函关卡已变化')
    const presetVerified=s.has('preset',.68)
    if(this.options.execute)need(presetVerified,stage.mode+'未识别到「日常」配队，已停止')
    return {rows,stage,validUntil,presetVerified}
  }

  clueIcon(){
    // The total price is centred. The currency icon shifts left for 100+.
    return this.s.find('clue',604,464,622,466,.86)
  }

  buyPanel(){
    const {s}=this
    return s.has('buy')&&s.has('quote')&&s.has('quoteCoin',.82)&&this.clueIcon()
  }

  // Never retry the action itself. The callback may only read a new
  // snapshot. Longer campaign recovery uses the original durable intent.
  async reread(label,read){
    for(const ms of [0,1500,3000,6000]){
      if(ms){
        this.p.log(label+'，稍后重新核对')
        await this.p.sleep(ms)
      }
      const result=await read()
      if(result)return result
    }
    throw Error(label)
  }

  async quote(info,expected=1) {
    const {p,s} = this
    await this.until(()=>this.buyPanel(), '线索购买窗口')
    const labels=(retry=false)=>{
      const coin=this.buyPanel()
      need(coin,'报价界面已变化')
      const width=Math.min(296,72+info.target.length*16)
      const title=retry && !this.flag?[430,220,width-16,21]:[430,218,width,25]
      return p.labels([title,[1185,8,73,25],
        [581,378,130,28],[coin.x+21,464,26+8*(String(expected).length-1),24],[431,244,70+String(info.letters).length*3,23]])
    }
    const [name,balance,amount,price,stock]=await this.reread('线索数核对失败',async()=>{
      const values=await labels()
      const [title,,quantity,total,held]=values
      if(!exactName(readLabel(title,cleanName),info.target)||countLabel(held)===null||!readLabel(quantity)||numberLabel(total)!==10*expected){
        await p.sleep(940)
        p.read()
        const retry=await labels(true)
        return numberLabel(retry[1])===null?null:retry
      }
      return numberLabel(values[1])===null?null:values
    })
    const result = {
      target:readLabel(name,cleanName), balance:numberLabel(balance),
      quantity:Number(readLabel(amount,t=>cleanLabel(t).match(/兑换数量(\d+)\//)?.[1])),
      total:numberLabel(price), letters:countLabel(stock), isClue:!!this.buyPanel(),
      element:info.element, gold:false, owned:0
    }
    need(exactName(result.target,info.target),'购买窗口的密函名不一致')
    need(result.letters === info.letters,'购买窗口存量不一致')
    need(result.isClue&&result.quantity===expected&&result.total===10*expected,'兑换数量或总价不符，未购买')
    result.unit=result.total/result.quantity
    if (this.flag) return this.assetQuote(info,result)
    const glass = s.find('magnify',600,248,655,251,.76)
    if (glass) {
      const [count] = await p.labels([[glass.x-106,244,105,23]])
      result.owned = countLabel(count)
    }
    need(result.owned === info.owned,'持有件数核对失败')
    // A second, independent match of the first reward icon and item name is
    // required before a purchase. Its picture comes from the inspected letter.
    const gold=()=>this.sameIcon(465,319,52) &&
      s.count(437,350,54,6,(r,g,b)=>r>190 && g>135 && r>b+25)>65
    result.gold=gold()
    if(!result.gold && (this.options?.upgradeOnly || this.options?.execute===false)){
      await p.sleep(600)
      p.read()
      need(this.buyPanel(),'报价界面已变化')
      result.gold=gold()
      if(!result.gold && info.element && info.category==='角色'){
        // Inventory only. Verify the actual item tooltip independently if
        // compression obscures the icon. Never substitute this for a buy.
        await this.confirmReward(info)
        return result
      }
    }
    need(result.gold,'购买窗口金色魔之楔图标不一致')
    return result
  }

  icon(x,y,size) {
    const c = document.createElement('canvas')
    c.width = c.height = 16
    const g = c.getContext('2d')
    g.drawImage(this.p.context.canvas,x-size/2,y-size/2,size,size,0,0,16,16)
    return g.getImageData(0,0,16,16).data
  }

  sameIcon(x,y,size,threshold=24,reference=this.rewardIcon) {
    const a=reference, b=this.icon(x,y,size)
    let sum=0
    for (let i=0;i<a.length;i+=4) for(let k=0;k<3;k++) sum+=Math.abs(a[i+k]-b[i+k])
    return sum/(3*256) < threshold
  }

  async confirmReward(info) {
    const {p,s}=this
    await p.mouse(464,313)
    const tip=()=>s.find('tipHeld',184,284,192,365,.78) || s.find('tipHeld',506,284,515,365,.78)
    await this.until(tip,'兑换物品详情',4)
    const {x,y}=tip()
    const row=s.find('typeLabel',x-5,y+40,x+4,y+207,.72)
    need(row,'未能确认商店的适用属性')
    const width=Math.min(242,info.target.length*15+24)
    const [title,line,owned]=await p.labels([[x+14,y-45,width,25],[row.x-4,row.y,232,22],[x-6,y+1,98,23]])
    const element=readLabel(line,t=>t.match(/([暗雷火光风水])属性/)?.[1])
    need(element && element===info.element && exactName(await this.rewardName(title,info.target,x,y-45),info.target) &&
      countLabel(owned)===info.owned,'商店奖励名称、属性或件数不符')
    await p.press('Escape')
    await this.until(()=>!tip() && s.has('quote') && s.has('buy'),'返回原购买窗口')
    return element
  }

  // Either the dispatch was never clicked or the game returned on its own.
  // Confirm the same item, balance and level again before releasing the intent.
  async verifyUnused(info,field='pendingLetter') {
    const {p}=this
    need(info[field]&&!currentRotation(info),'尚未确认跨整点中断')
    await p.sleep(1500)
    const check=await this.letters(info.target,info.element)
    need(check.shop && check.letters===info.letters && check.owned===info.owned,'跨整点库存未确认，禁止重试')
    const quote=info.kind?await this.offer(check):await this.details(check)
    need(quote.balance===info.balance && quote.unit===10 && (info.kind || quote.level===info.level),
      '跨整点余额或等级变化，禁止重试')
    delete info[field]
    p.log('整点刷新，复核库存和余额均未变化，保留额度')
    await p.checkpoint('unused')
    throw new RotationExpired()
  }

  async buyBatch(info,validate) {
    const {p,s,options:o}=this
    const count=letterBatch(info,o,true)
    need(Number.isInteger(count)&&count>=1&&count<=100,'未核实兑换数量')
    for(let left=count-1;left>0;){
      p.read()
      requireRotation(info,o)
      need(this.buyPanel(),'已离开购买窗口')
      const step=left>=10?10:1
      await p.mouse(step===10?925:862,434)
      left-=step
    }
    if(count>1)await p.sleep(650)
    const again=await this.quote(info,count)
    requireRotation(info,o)
    need(validate(info,again,o,count)&&again.total===count*10,'购买前数量、缺口或总价复核失败')
    info.batchSize=count
    info.pendingPurchase=true
    await p.checkpoint('purchase')
    p.read()
    if(!currentRotation(info))await this.verifyUnused(info,'pendingPurchase')
    need(this.buyPanel(),'购买窗口已变化')
    await p.mouse(767,525)
    await p.sleep(1700)
    await this.until(()=>!s.has('buy')&&(info.kind||s.has('modShop')||s.screen()==='reward'),'购买结果，未重试')
    const {fresh,checked}=await this.reread('新增密函或线索扣款待核对',async()=>{
      const fresh=await this.letters(info.target,info.element)
      if(!fresh.shop||fresh.letters!==info.letters+count||fresh.owned!==info.owned)return
      const checked=info.kind?await this.offer(fresh):await this.details({...info,...fresh})
      if(checked.balance===info.balance-count*10)return {fresh,checked}
    })
    Object.assign(info,fresh,info.kind?{balance:checked.balance}:checked)
    info.pendingPurchase=false
    info.spent+=count*10
    delete info.batchSize
    p.log('已核对新增 '+count+' 封目标密函，消耗 '+count*10+' 线索')
    await p.checkpoint('verified')
    return checked
  }

  async details(info, buy=false) {
    const {p,s} = this
    p.read()
    need(info.shop && s.has('shopSource') && s.has('shopArrow') && s.has('letters'),'当前未提供商店入口')
    this.rewardIcon = this.icon(1030,252,52)
    await p.mouse(1178,533)
    await p.sleep(1450)
    const quote = await this.quote(info)
    if (buy) {
      requireRotation(info,this.options)
      need(verifiedQuote(info,quote,this.options),'轮换、线索预算或目标校验失败')
      await this.confirmReward(info)
      return this.buyBatch(info,verifiedQuote)
    }

    const levels=[]
    if (info.owned > 0) {
      const m = s.find('magnify',600,248,655,251,.74)
      need(m,'未识别等级明细入口')
      await p.mouse(m.x+7,m.y+7)
      const box = ()=>s.find('ownedTitle',645,245,728,255,.72)
      await this.until(box,'持有等级明细')
      const h=box()
      const pending=[]
      for (let row=0;row<8;row++) {
        const y=h.y+35+40*row
        if (s.light(h.x+120,y,13,19)<.66) break
        // +8 can match the +0 template. Read every complete level label.
        pending.push([h.x+5,y-3,40,25])
      }
      if (pending.length) {
        const reads = await p.labels(pending)
        for (const [index,read] of reads.entries()) {
          const [x,y]=pending[index]
          let level=readLabel(read,t=>cleanLabel(t).match(/^\+?(10|[0-9])$/)?.[1],.78)
          // A small "+0" can be recognized as a single Chinese character.
          // Confirm a zero with the isolated digit and the row template.
          if(!level || level==='0'){
            const [digit,range]=await p.labels([[x+14,y+6,8,15],[x+4,y+6,26,15]])
            const full=readLabel(range,t=>cleanLabel(t).match(/^\+(10|[0-9])$/)?.[1])
            const n=readLabel(digit,t=>t.match(/^[0-9]$/)?.[0],.83)
            if(!level && full)level=full
            if(!level && n==='0' && s.find('level0',x+2,y+1,x+11,y+5,.92))level='0'
            if(level==='0')need(n==='0' && (!full||full==='0'),'持有等级的零级读数不一致')
          }
          need(level && !levels.includes(Number(level)),'有一档等级未读清，暂停消费')
          levels.push(Number(level))
        }
      }
      need(levels.length,'未读到任何持有等级')
      await p.press('Escape')
    }
    return {balance:quote.balance,unit:quote.unit,levels,level:levels.length ? Math.max(...levels) : -1}
  }

  async inspect(target,element) {
    const info = this.report
    Object.assign(info, await this.letters(target,element))
    this.p.log('已核对魔之楔名称与属性')
    if (info.shop) Object.assign(info,await this.details(info))
    if (this.options.upgradeOnly||this.options.previewAmplify) {
      need(info.shop && info.category==='角色' && info.element===this.options.element && info.owned>0 &&
        Number.isInteger(info.level) && info.level>=0,'只升级须核实角色卡、属性及持有等级')
      this.p.log(info.target+' 已核实 +'+info.level+'，持有 '+info.owned+' 件')
      return
    }
    if (info.shop) await this.category('魔之楔')
    Object.assign(info,await this.rotation())
    this.p.log(info.stage ? '当前轮换含'+info.stage.mode+(info.presetVerified?'，配队已核对':'，配队待核对') : '无符合要求的轮换')
  }

  async run(options) {
    this.options=options
    const info=this.report=this.p.status.mod={target:options.target,element:options.element,
      rounds:0,spent:0,refillRounds:0,upgrades:0,execute:options.execute}
    await this.openJournal(true)
    await this.inspect(options.target, options.element)
    if (!options.execute) {
      if(options.previewBase)info.basePreview=await this.previewBase(info)
      if(options.previewAmplify){
        need(info.level>=5&&info.level<10&&exactName(info.target,options.target),'增幅预览须核实 +5 至 +9 主体')
        await this.gear(info)
        await this.amplify(info)
      }
      if(options.previewSelection){
        need(info.shop&&info.letters>0&&info.stage&&info.presetVerified,'选函预览需要已核实的库存、轮换和配队')
        await this.openLetter(info,true)
        info.selectionVerified=true
      }
      info.outcome='inspect'
      return
    }
    need(elements.includes(info.element) && info.shop,'仅对能核对商店和属性的金色魔之楔执行操作')
    await this.p.checkpoint('verified')
    await this.farm(info)
  }
}

// Stay in the same cloud session. Only the local controller can authorize
// another segment, after writing the previous segment's verified counters.
async function runLetterPlan(player,initial,kinds) {
  const status=player.status
  let choice=initial
  if(choice.execute&&!choice.rotationUntil&&!choice.upgradeOnly)choice={...choice,rotationUntil:nextRotation()}
  for(;;){
    const game=choice.mode==='asset'?new AssetGame(player):new EnhancementGame(player)
    try{
      await game.run(choice)
    }catch(e){
      if(!(e instanceof RotationExpired)||!choice.execute||choice.rotationUntil>=nextRotation())throw e
    }
    const info=status.mod??status.asset
    if(!choice.execute||choice.upgradeOnly||choice.rotationUntil===nextRotation()||
       info.outcome&&info.outcome!=='rotation')return choice
    need(!info.pendingPurchase&&!info.pendingUpgrade&&!info.pendingLetter&&!info.pendingRefill,
      '跨整点仍有未确认操作，先核实库存')
    if(info.rounds>=choice.maxRounds){info.outcome='limit';return choice}
    need(choice.rotationUntil<nextRotation(),'轮换时间不一致，暂停执行')
    player.log('密函跨整点，已核实上一轮，按剩余额度重查玩法')
    status.previousUntil=choice.rotationUntil
    const survey=new ModGame(player)
    choice=await survey.survey(kinds??[choice.kind??'魔之楔'],true,choice.onlyMode)
    delete status.mod
    delete status.asset
    delete status.previousUntil
    player.log('已刷新密函轮换，重新核对'+choice.target+'库存和配队')
  }
}
