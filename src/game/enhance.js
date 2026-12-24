// Only role previews are changed. Never deploy, equip, unlock or auto-select.
class EnhancementGame extends FarmGame {
  async cardName(labels,target,x,y,width,prefix=false) {
    const name=t=>cleanName(prefix?t.split('/').at(-1):t)
    const first=readLabel(labels.slice(0,3),name)
    if(exactName(first,target))return first
    const inset=readLabel(labels.slice(3,6),name)
    if(exactName(inset,target))return inset
    const [line,tight]=await this.p.labels([[x,y+3,width-5,25],[x,y+6,width-1,20]])
    const full=readLabel(line,name)
    if(exactName(full,target))return full
    // The gear background can add a false stroke in both color readings.
    // Require exact high-confidence text on all three distinct masks.
    if(x===985 && [labels[3],line[2],tight[2]].every(v=>
      v && v[1]>=.9 && exactName(name(v[0]),target)))return name(line[2][0])
    return readLabel(tight,name)
  }

  async gear(info) {
    const {p,s}=this
    await this.menu()
    await p.mouse(118,307)
    await this.until(()=>s.has('role',.68) && s.has('gearBtn',.67),'整备')
    const attribute=async()=>readLabel((await p.labels([[956,172,126,30]]))[0],t=>t.match(/^([水火风雷光暗])属性攻击/)?.[1])
    if (await attribute()!==info.element) {
      await p.mouse(51,610)
      await this.until(()=>s.has('charGrid') && s.has('charFilter'),'角色属性筛选')
      const y={水:156,火:225,风:296,雷:366,光:435,暗:505}[info.element]
      need(y,'没有可用角色属性')
      await p.mouse(74,y)
      await p.sleep(540)
      p.read()
      need(s.has('charFilter') && s.has('gearBtn',.67),'离开角色预览')
      await p.mouse(151,114)
      await p.sleep(880)
      need(await attribute()===info.element,'未能预览指定属性的角色')
    }
    p.read()
    need(s.has('role',.68) && s.has('gearBtn',.67),'未识别魔之楔入口')
    await p.mouse(1081,550)
    await this.until(()=>s.has('gearTab') && s.has('equip'),'角色魔之楔')
    await p.sleep(590)
    await p.search(336,550,info.target,false)
    const slots=[[249,235],[385,236],[681,235],[804,236],[200,390],[343,390],[527,320],[704,390],[835,390]]
    const cards=Array.from({length:8},(_,i)=>[46+i*76,620])
    for (const [x,y] of [...cards,...slots]) {
      p.read()
      need(s.has('gearTab') && s.has('equip'),'离开整备，暂停升级')
      if (y===620 && s.find('gearEmpty',x-34,582,x-28,587,.68)) continue
      // A single click previews a card. There is no quick equip or double click.
      await p.mouse(x,y)
      p.read()
      if (!s.has('gearCard') || !s.has('goldDiamonds',.77)) continue
      const row=s.find('typeLabel',983,215,996,380,.72)
      if (!row) continue
      const [title,type,level,count]=await p.labels([[985,86,213,31],[983,row.y,231,22],
        [1184,157,45,27],[986,135,92,21]])
      if (gearLevel(level)!==info.level ||
          readLabel(type,t=>t.match(/角色.*([水火风雷光暗])属性/)?.[1])!==info.element) continue
      if(!exactName(await this.cardName(title,info.target,985,86,info.target.length*16+16),info.target))continue
      let owned=countLabel(count)
      if(owned===null){
        const [line,again]=await p.labels([[986,136,85,19],[985,86,213,31]])
        need(exactName(readLabel(again,cleanName),info.target),'整备预览目标已变化')
        owned=countLabel(line)
      }
      need(owned===info.owned,'整备与库存件数不一致')
      const key=info.level<5?'gearLevel':'equipUp'
      const b=s.find(key,1072,470,1159,480,.84)
      need(b,'未识别单件升级或增幅按钮')
      const [button]=await p.labels([[b.x-8,b.y-3,66,33]])
      need(readLabel(button)===(info.level<5?'升级':'增幅'),'升级操作文字不符')
      p.read()
      need(s.has('gearTab') && s.score(key,b.x,b.y)>.82,'整备页面已变化')
      await p.mouse(b.x+22,b.y+14)
      return
    }
    throw new Error('无法定位同名、同属性、最高等级的金色魔之楔')
  }

  async verifyTitle(info) {
    const [title]=await this.p.labels([[69,5,332,29]])
    const name=await this.cardName(title,info.target,69,5,info.target.length*16+110,true)
    need(exactName(name,info.target),'升级页名称变化')
  }

  async previewBase(info) {
    const o=this.options
    need(o.execute===false && o.previewBase && info.shop && info.category==='角色' &&
      exactName(o.target,info.target) && elements.includes(o.element) && o.element===info.element &&
      info.owned>0 && Number.isInteger(info.level) && info.level>=0 && info.level<5,
      '只可预览已核实且未到 +5 的角色魔之楔')
    await this.gear(info)
    const unchanged=await this.basePanel(info)
    return this.baseCost(info,unchanged)
  }

  async baseCost(info,unchanged) {
    const [material,coins]=await this.p.labels([[692,592,55,13],[755,592,55,13]])
    const cost=label=>{
      const value=readLabel(label,t=>t.replace(/\s/g,'').match(/^\d+(?:\.\d+)?[kKmM]?\/([1-9]\d{0,7})$/)?.[1],.85)
      need(value,'未核实基础升级所需资源数量')
      return Number(value)
    }
    this.p.read()
    need(unchanged(),'升级预览已改变')
    return {from:info.level,to:5,material:cost(material),coins:cost(coins)}
  }

  async basePanel(info) {
    const {p,s}=this
    const panel=()=>s.has('levelUp',.85) && s.has('levelOK',.84) && s.has('levelCurrency',.78)
    await this.until(panel,'基础升级预览')
    await this.verifyTitle(info)
    const arrow=s.find('levelArrow',1141,280,1149,464,.85)
    if (arrow) await p.mouse(1160,arrow.y+14)
    const end=()=>s.find('max5',982,260,989,450,.88)
    await this.until(()=>panel() && end(),'基础升级到 +5 的预览')
    const [range,button]=await p.labels([[874,end().y-3,150,45],[1063,564,92,32]])
    const expected=String(info.level)+'5'
    need(readLabel(range,t=>cleanLabel(t).replace(/[》>]/g,''))===expected && readLabel(button)==='升级',
      '基础等级区间或按钮不符')
    await this.verifyTitle(info)
    p.read()
    need(panel() && end(),'升级预览已改变')
    return ()=>panel() && end()
  }

  async baseUpgrade(info) {
    need(this.options.execute && !this.options.cluesOnly && !this.options.previewBase,'毕业任务不消耗基础升级货币')
    const {p}=this
    const unchanged=await this.basePanel(info)
    const cap=this.options.upgradeOnly
    if(cap){
      need(!info.baseCost && info.upgrades===0,'仅允许升级一件主体')
      const cost=await this.baseCost(info,unchanged)
      need(cost.material<=cap.material && cost.coins<=cap.coins,'单件基础资源用量超过本次上限')
      info.baseCost=cost
      p.log('基础升级预览 '+cost.material+' 材料，'+cost.coins+' 金币')
    }
    info.pendingUpgrade={from:info.level,to:5,materials:0}
    await p.checkpoint('upgrade')
    p.read()
    need(unchanged(),'升级预览已改变')
    await p.mouse(1098,580)
    await p.sleep(2000)
    return true
  }

  async countMaterials() {
    const labels=await this.p.labels(this.counterRegions())
    const count=materialCount(...labels)
    need(count,'无法确定本次增幅素材件数')
    return count
  }

  counterRegions() {
    this.p.read()
    need(this.s.has('matSlotCount'),'未识别增幅素材计数行')
    // Text is centered. Changing 0/1 to 1/1 shifts the last digit one pixel.
    return [[897,395,101,23],[968,400,7,13],[979,400,5,13],[978,400,6,13]]
  }

  eligibility(x,y) {
    const s=this.s
    // Require an unobstructed, unmarked corner on a selectable material card.
    // Reject both lock glyph variants and the equipped arrow before selection.
    const locked=!!(s.find('lockedBag',x+5,y-48,x+20,y-34,.6) ||
      s.find('locked',x+5,y-48,x+20,y-34,.6) || s.light(x+9,y-41,20,16)>.02)
    const equipped=!!(s.find('inUseBadge',x-37,y-48,x-23,y-33,.6) ||
      s.light(x-29,y-41,18,16)>.21)
    const universal=!!s.find('general',x-33,y-37,x-24,y-27,.68)
    return {locked,equipped,universal}
  }

  async material(info,slot,index,total) {
    const {p,s}=this
    const x=47+74*(slot%3), y=123+Math.floor(slot/3)*99
    p.read()
    need(s.has('materialList') && s.has('powerUp',.9),'增幅素材列表已关闭')
    if (s.find('cardBlank',x-34,y-40,x-26,y-33,.65)) return null
    const flags=this.eligibility(x,y)
    if (flags.universal || flags.locked || flags.equipped) return false
    need(s.light(x-30,y-9,60,36)>.035,'素材卡片状态不明')
    const card=this.icon(x,y+4,46)
    await p.mouse(x,y)
    await this.until(()=>s.has('materialList') && s.has('powerClear',.82) &&
      s.find('matTick',x-15,y-10,x-7,y-3,.78),'单件素材勾选',4)
    const type=s.find('typeLabel',252,181,263,366,.74)
    need(type && s.has('zeroMat',.85) && s.has('zeroGold',.75),'素材并非可核验的 +0 金色重复件')
    const [name,level,attr,...count]=await p.labels([[257,45,214,28],[459,118,36,19],
      [254,type.y,234,22],...this.counterRegions()])
    const item={...flags,slot,index,name:await this.cardName(name,info.target,257,45,info.target.length*16+16),level:gearLevel(level),
      element:readLabel(attr,t=>t.match(/角色.*([暗雷火光风水])属性/)?.[1]),gold:s.has('zeroGold',.75),card}
    const changed=materialCount(...count)
    need(canConsume(item,info.target,info.element),
      '拒绝状态不明、异名、异属性、强化过或受保护的增幅素材')
    need(changed?.selected===index+1 && changed.total===total,'未确认增幅选中件数逐一增加')
    return item
  }

  checkSelected(items) {
    const {s}=this
    need((this.options.execute || this.options.previewAmplify) && s.has('materialList') && s.has('powerUp',.9) &&
      s.has('powerClear',.82) && s.has('matSlotCount'),'增幅预览变动')
    for(const {index,card,slot} of items){
      const x=777+85*index
      const remove=s.find('matRemove',x-37,417,x-31,426,.78)
      need(remove,'增幅已选槽位未核实')
      need(s.find('matTick',32+74*(slot%3),113+99*Math.floor(slot/3),41+74*(slot%3),120+99*Math.floor(slot/3),.76),
        '增幅素材勾选状态未核实')
      // A one-pixel offset at the name strip can dominate the 16×16 comparison.
      // Stay within this slot's verified remove marker, 85px from its neighbors.
      const offsets=[0,1,-1,2,-2]
      const aligned=this.sameIcon(x,471,46,27,card) ||
        offsets.some(dx=>offsets.some(dy=>this.sameIcon(remove.x+34+dx,remove.y+48+dy,46,27,card)))
      need(aligned,'已选素材与逐件核对的卡片不符')
    }
  }

  async amplifyCost(info){
    const [material,coins]=await this.p.labels([[912,524,35,23],[972,524,47,23]])
    const price=v=>Number(readLabel(v,t=>t.trim().match(/^[1-9]\d{0,7}$/)?.[0],.85))
    const cost={from:info.level,to:info.level+1,material:price(material),coins:price(coins)}
    need(cost.material>0 && cost.coins===5*cost.material,'增幅所需材料和金币未核实')
    return cost
  }

  async amplify(info) {
    const {p,s}=this
    const preview=this.options.previewAmplify===true
    need(preview?this.options.execute===false:this.options.execute===true,'增幅模式不符')
    const panel=()=>s.has('powerUp',.9) && s.has('matSlotCount') && s.has('matEmpty',.85) &&
      s.has('matPlus',.85) && s.has('noPower',.83)
    await this.until(panel,'空的增幅预览')
    await this.verifyTitle(info)
    const {selected,total}=await this.countMaterials()
    need(selected===0,'存在未清除的素材选择')
    if(this.options.upgradeOnly||preview)need(total===[1,1,2,2,3][info.level-5],'增幅所需件数与当前等级不符')
    if(preview){
      // The empty panel shows zero. Only a complete selection quotes this level.
      info.amplifyPreview={from:info.level,to:info.level+1,requiredCopies:total,verifiedCopies:0}
      p.read()
      need(panel(),'增幅预览已改变')
    }
    if (total>=info.owned) return false
    await p.mouse(777,466)
    await this.until(()=>s.has('materialList') && panel(),'可用于增幅的素材')
    const items=[]
    try {
      for(let slot=0;slot<15 && items.length<total;slot++) {
        const item=await this.material(info,slot,items.length,total)
        if (item===null) break
        if (item) items.push(item)
      }
      if(preview){
        await this.verifyTitle(info)
        const current=await this.countMaterials()
        need(current.selected===items.length&&current.total===total,'预览素材计数变化')
        info.amplifyPreview.verifiedCopies=items.length
        if(items.length===total){
          need(validMaterials(info,total,items),'增幅材料未全部核准')
          p.read()
          this.checkSelected(items)
          const cost=await this.amplifyCost(info)
          p.read()
          this.checkSelected(items)
          Object.assign(info.amplifyPreview,cost)
        }
        return false
      }
      if (items.length<total) return false
      need(validMaterials(info,total,items),'增幅材料未全部核准')
      await this.verifyTitle(info)
      const count=await this.countMaterials()
      const [clear,button]=await p.labels([[750,565,92,30],[1018,567,62,26]])
      need(count.selected===total && count.total===total && readLabel(clear)==='全部清除' &&
        readLabel(button)==='增幅','增幅按钮或素材数量不符')
      p.read()
      this.checkSelected(items)
      if(this.options.upgradeOnly){
        const cost=await this.amplifyCost(info)
        info.amplifyPreview=cost
        const cap=this.options.upgradeOnly
        need(cost.material+(info.ampMaterial||0)<=cap.ampMaterial && cost.coins+(info.ampCoins||0)<=cap.ampCoins,
          '增幅材料或金币超出本次上限')
      }
      info.pendingUpgrade={from:info.level,to:info.level+1,materials:total}
      await p.checkpoint('upgrade')
      p.read()
      this.checkSelected(items)
      await p.mouse(1050,579)
      await this.confirmAmplify(info)
      await p.sleep(2200)
      return true
    } finally {
      if (!info.pendingUpgrade && !p.status.cancelled) {
        p.read()
        if (s.has('powerUp',.9) && s.has('materialList') && s.has('powerClear',.83) && s.has('matRemove',.8))
          await p.mouse(793,580)
      }
    }
  }

  async confirmAmplify(info) {
    const {p,options}=this
    const u=info.pendingUpgrade
    need(options.execute && exactName(options.target,info.target) && u?.from===info.level &&
      u.to===info.level+1 && u.materials>0 && info.owned>u.materials,'缺少本次增幅核对记录')
    // This dialog follows the verified selection. Backing out here would
    // cancel it. Accept only the prompt about consuming the current selection.
    await p.sleep(880)
    for(const bounds of [
      [[313,272,51,31],[486,327,308,28],[480,399,60,33],[739,399,60,33]],
      [[315,274,45,27],[490,330,300,23],[484,402,52,28],[743,402,52,28]]
    ]){
      const [title,body,cancel,confirm]=await p.labels(bounds)
      if(readLabel(title)!=='增幅'||readLabel(cancel)!=='取消'||readLabel(confirm)!=='确定'||
        readLabel(body,t=>cleanLabel(t).replace(/\?$/,''))!=='是否消耗当前选中的增幅素材进行增幅')continue
      const before=this.s.gray.slice(268*1280,453*1280)
      p.read()
      let changed=0
      for(let y=276;y<440;y+=2)for(let x=320;x<960;x+=2)
        if(Math.abs(this.s.gray[y*1280+x]-before[(y-268)*1280+x])>36)changed++
      need(changed<300,'增幅确认弹窗已变化')
      await p.mouse(769,416)
      p.log('已确认增幅 '+info.target+' +'+u.from+' 到 +'+u.to+'，等待复核')
      return
    }
    throw Error('未核实消耗当前所选素材的增幅确认弹窗')
  }

  async strengthen(info) {
    const {options}=this
    need(options.execute && exactName(options.target,info.target) && elements.includes(info.element) &&
      (!options.element || info.element===options.element) && info.owned>0 && !info.pendingUpgrade &&
      Number.isInteger(info.level) && info.level>=0 && info.level<10,'升级请求与目标不一致')
    need(!options.cluesOnly,'仅线索模式不消耗普通升级或增幅资源')
    await this.gear(info)
    return info.level<5 ? this.baseUpgrade(info) : this.amplify(info)
  }
}
