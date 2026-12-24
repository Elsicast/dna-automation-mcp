// Campaign-only write. Standalone inspection ends after the material tooltip.
class UnlockGame extends ModGame {
  grid(){
    return this.s.has('charGrid')&&this.s.has('charFilter')&&!this.s.has('buy')
  }

  async preview(target,element){
    const {p,s}=this
    await this.openJournal(true)
    await this.menu()
    await p.mouse(118,307)
    await this.until(()=>s.has('role',.68)&&s.has('gearBtn',.67),'整备')
    await p.mouse(51,610)
    await this.until(()=>this.grid(),'角色筛选')
    await p.mouse(74,{水:156,火:225,风:296,雷:366,光:435,暗:505}[element])
    await p.sleep(800)
    const [filter]=await p.labels([[187,37,84,28]])
    need(this.grid()&&readLabel(filter)===element+'属性','角色筛选未核实')
    // Preview only. The collection order changes when another role is acquired.
    for(let i=0;i<15;i++){
      p.read()
      need(this.grid(),'已离开角色列表')
      await p.mouse(154+74*(i%3),115+99*Math.floor(i/3))
      await p.sleep(820)
      const [title]=await p.labels([this.title])
      if(readLabel(title)==='替换角色/'+cleanLabel(target))return
    }
    throw Error('角色列表未定位到目标全名')
  }

  async panel(o){
    const {p,s}=this
    const [title,button,ratio,alternate,attribute]=await p.labels([
      this.title,[1172,591,50,29],[983,594,59,23],[981,592,64,27],[956,172,128,29]])
    const value=readLabel(ratio)
    need(this.grid()&&readLabel(title)==='替换角色/'+cleanLabel(o.target)&&
      readLabel(attribute)===o.element+'属性攻击'&&readLabel(button)==='追忆'&&
      /^\d{1,7}\/\d{1,5}$/.test(value)&&value===readLabel(alternate)&&
      s.light(1050,592,91,28)>.6,'追忆角色、按钮或数量未核实')
    const [owned,amount]=value.split('/').map(Number)
    need(amount===o.need,'追忆需求已变化')
    return owned
  }

  async run(o){
    const p=this.p
    this.title=[68,4,Math.min(360,90+o.target.length*17),30]
    await this.preview(o.target,o.element)
    if(!o.execute){
      const [name,button,attribute]=await p.labels([this.title,[1031,588,119,38],[956,172,128,29]])
      if(this.grid()&&readLabel(name)==='替换角色/'+cleanLabel(o.target)&&
          readLabel(attribute)===o.element+'属性攻击'&&['出战','已出战'].includes(readLabel(button))){
        p.status.unlock={target:o.target,ownedRole:true}
        return
      }
    }
    const owned=await this.panel(o)
    await p.mouse(971,607)
    await p.sleep(800)
    const [name,count,other]=await p.labels([[1004,414,Math.min(255,90+o.target.length*16),29],
      [1003,457,110,26],[1007,459,102,24]])
    need(readLabel(name)===cleanLabel(o.material)&&countLabel(count)===owned&&countLabel(other)===owned,
      '追忆材料或持有数未核实')
    await p.press('Escape')
    await p.sleep(700)
    need(await this.panel(o)===owned,'追忆库存已变化')
    const proof=p.status.unlock={target:o.target,material:o.material,owned,need:o.need}
    if(!o.execute)return
    need(p.status.track&&owned===o.owned&&owned>=o.need,'追忆数量不足或库存已变化')
    p.log('追忆材料已核对，保存解锁操作')
    await p.checkpoint('unlock')
    need(await this.panel(o)===owned,'追忆确认前页面已变化')
    p.read()
    need(this.grid(),'追忆页面已变化')
    await p.mouse(1198,606)
    proof.submitted=true
    p.log('追忆已提交，等待独立核对角色和碎片')
    await p.sleep(5000)
  }
}
