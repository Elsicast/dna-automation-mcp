import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {builds,resolveBuild,candidates,findChart,draftFromLabels} from '../src/graduation/build-source.mjs'
import {compose,planRoot,planWeapon,route,forgeState,markdown,assignRepeatedSlots} from '../src/graduation/graduation.mjs'
import {requestFor,stepRequest,planTool} from '../src/graduation/graduate-tools.mjs'
import {agenda} from '../src/graduation/campaign-plan.mjs'
import {applyLetter,recordLetter} from '../src/runtime/observations.mjs'
import {readData,validateBuilds} from '../src/catalog/data.mjs'

const read=f=>readFileSync(new URL('../'+f,import.meta.url),'utf8')
const {assetAllowed,assetOptions,AssetGame}=Function(
  ['src/game/game.js','src/game/mod-plan.js','src/game/mod-game.js','src/game/mod-actions.js','src/game/asset.js'].map(read).join('\n')+
  '\nreturn {assetAllowed,assetOptions,AssetGame}')()
const local=builds().guides.find(x=>x.character==='贝蕾妮卡')
const character=local.character
const now=Date.parse('2026-12-16T14:02:00+08:00')
const stamp='2026-12-16T13:54:25+08:00'
const state={checked:stamp,characters:{[character]:{level:80,root:6,nextRoot:7,shop:true,unitClues:10,
  materials:[{name:'思绪片段·'+character,owned:38,need:30,via:'角色密函'},
    {name:'血清注射器',owned:2,need:5,craftable:34,secondsPerUnit:1500,via:'铸造'}]}},
  weapons:{万古的诀别:{owned:true,blueprints:0},血染织羽:{owned:true}},
  forge:[{name:'血清注射器',quantity:3,readyAt:'2026-12-16T15:09:25+08:00',status:'铸造中'}]}
const verified={character,build:local,origin:{verified:true}}

test('未解锁角色按真实材料计算缺口，达标后等待本人解锁',()=>{
  const row={owned:false,acquisition:{method:'追忆',source:'实机核对',material:'思绪片段·'+character,owned:2,need:30}}
  const unowned={characters:{[character]:row}}
  const result=planRoot(local,unowned,now)
  assert.equal(result.acquisition.missing,28)
  assert.equal(result.letterGap.missing,28)
  assert.match(result.action,/按实际掉落核算/)
  row.acquisition.owned=30
  assert.match(planRoot(local,unowned,now).action,/核对追忆后解锁/)
  assert.match(planRoot(local,{characters:{[character]:{}}},now).action,/核对持有状态/)
})

test('未解锁角色密函仅允许按已核实碎片缺口单场执行',()=>{
  const gap={name:'思绪片段·'+character,owned:2,need:30,missing:28,via:'角色密函'}
  const input={kind:'角色',target:character,execute:true,acquiring:true,gap,maxClues:10,maxRounds:1}
  const options=assetOptions(input)
  const info={shop:true,rounds:0,spent:0,stage:{mode:'驱离'},balance:100,letters:0}
  const quote={isClue:true,quantity:1,unit:10,balance:100,letters:0,target:character,gold:true,identity:true,reward:('思绪片段'+character).replaceAll('·',''),count:2}
  assert.ok(assetAllowed(info,quote,options))
  assert.ok(!assetAllowed(info,{...quote,identity:false},options))
  assert.ok(!assetAllowed(info,{...quote,count:3},options))
  assert.throws(()=>assetOptions({...input,maxRounds:2}))
  assert.throws(()=>assetOptions({...input,root:0}))
  const row={owned:false,checked:stamp,shop:true,unitClues:10,letters:0,
    acquisition:{method:'追忆',source:'实机核对',material:gap.name,owned:2,need:30}}
  const role=planRoot(local,{characters:{[character]:row}},now)
  const plan={origin:{verified:true},guide:local,role,weapons:[],mods:[]}
  const candidate=agenda(plan,{maxRounds:null,maxClues:null,spent:0,rounds:0,refill:true},now).candidates[0]
  assert.equal(candidate.route.maxRounds,1)
  assert.equal(candidate.route.acquiring,true)
  assert.equal(candidate.route.gap.missing,28)
})

test('只读核对更新未解锁角色碎片，下一次缺口随库存变化',t=>{
  const dir=mkdtempSync(join(tmpdir(),'dna-acquisition-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const a={characters:{[character]:{owned:false,checked:'2020-01-01',acquisition:{method:'追忆',source:'实机核对',material:'思绪片段·'+character,owned:2,need:30}}}}
  const options={kind:'角色',target:character}
  recordLetter({...options,outcome:'inspect',shop:true,unit:10,letters:0,owned:5,reward:'思绪片段'+character},options,dir)
  applyLetter(a,'角色',character,dir)
  assert.equal(planRoot(local,a,now).acquisition.missing,25)
  assert.equal(a.characters[character].root,undefined)
  const time=Date.parse(a.characters[character].letterChecked)
  const plan={origin:{verified:true},guide:local,role:planRoot(local,a,time),weapons:[],mods:[]}
  const policy={maxRounds:null,maxClues:null,spent:0,rounds:0,refill:true}
  const route=agenda(plan,policy,time).candidates[0].route
  assert.deepEqual([route.acquiring,route.maxRounds,route.gap.missing],[true,1,25])
  assert.equal(plan.role.checked,'2020-01-01')
  const expired=agenda(plan,policy,time+86400001)
  assert.equal(expired.candidates.length,0)
  assert.equal(expired.checks[0].execute,false)
  plan.role.root=0
  assert.throws(()=>requestFor(plan,{target:character,execute:true},time),/持有状态已变化/)
})

test('重复槽位只使用不同实物的证据，不重复使用最高等级或产生消费候选',()=>{
  const row={name:'契约者之炽灼·决断',category:'角色',element:'光',rarity:'金',goal:10,owned:4,level:10,action:'已达标',shop:{seen:true,unitClues:10},sources:['密函']}
  const slots=Array.from({length:4},()=>({...row}))
  const key='角色/光/金/'+row.name
  const evidence=items=>({[key]:{checked:stamp,source:'逐件核对',items}})
  const one=assignRepeatedSlots(slots)
  assert.equal(one.filter(x=>x.action==='已达标').length,1)
  assert.equal(assignRepeatedSlots(slots,evidence([{id:'1',level:10}])).filter(x=>x.action==='已达标').length,1)
  assert.equal(assignRepeatedSlots(slots,evidence([1,2,3,4].map(id=>({id:String(id),level:10})))).filter(x=>x.action==='已达标').length,4)
  assert.equal(assignRepeatedSlots(slots,evidence([{id:'1',level:10},{id:'1',level:10}])).filter(x=>x.action==='已达标').length,1)
  assert.deepEqual(assignRepeatedSlots([row]),[row])
  const plan={...verified,guide:local,role:{action:'已满溯'},weapons:[],mods:one}
  const result=agenda(plan,{maxClues:null,maxRounds:null,spent:0},now)
  assert.equal(result.candidates.length,0)
  assert.ok(result.blocked.some(x=>x.reason.includes('逐件核实')))
})

test('重新生成计划时采用最新达标数，保留历史账目、出错信息和待核操作',()=>{
  const plan=compose(verified,state,now)
  const progress={job:'old',mode:'graduation',state:'blocked',updatedAt:stamp,rounds:936,lettersOpened:736,
    refillRounds:200,spent:8430,cluesGained:2633,summary:'旧配卡和阻断数',
    blocked:[{target:'旧武器',reason:'核实是否持有'},{target:'选函',reason:'识别失败',attempts:2}]}
  const before=structuredClone(progress)
  const report=markdown({...plan,progress})
  assert.ok(report.includes('当前配卡 '+plan.summary.met+'/'+plan.summary.slots))
  assert.match(report,/936 场，密函 736 封，补线索 200 场.*8430 线索，补得 2633/)
  assert.match(report,/选函，识别失败/)
  assert.doesNotMatch(report,/旧配卡和阻断数|旧武器/)
  assert.deepEqual(progress,before)
  assert.match(markdown({...plan,progress:{...progress,state:'review',pending:'letter',summary:'等待核对扣函'}}),/等待核对扣函/)
})

test('单件选中证据可展示数量和等级，不改变最高等级或执行条件',()=>{
  const build={...local,slots:{远程武器:[{name:'测试卡',rarity:'紫',goal:5}]}}
  const observed={source:'选中格',checked:stamp,observedLevel:0,observedOwned:40}
  const plan=compose({...verified,build},{...state,levelEvidence:{'远程武器/通用/测试卡':observed}},now)
  assert.match(markdown(plan),/单件 \+0，最高待核 → \+5 \| 40/)
  assert.equal(plan.mods[0].level,null)
  assert.equal(plan.mods[0].owned,null)
  assert.equal(plan.summary.met,0)
  assert.equal(plan.mods[0].action,'核对库存')
})

test('同律卡在制和到时都不算到账，只匹配同名同类别、属性及品质的批次',()=>{
  const name='异化冥犬之缠缚·攻势',readyAt=new Date(now+1800000).toISOString()
  const batch={name,category:'近战同律武器',element:'通用',rarity:'金',status:'铸造中',quantity:1,readyAt}
  const forge=[batch,{...batch,category:'远程同律武器'},{...batch,element:'暗'},{...batch,rarity:'紫'}]
  const find=plan=>plan.mods.find(x=>x.name===name)
  const base=find(compose(verified,state,now))
  const before=compose(verified,{...state,forge},now)
  assert.deepEqual(find(before).pending,{action:'等待铸造',quantity:1,readyAt})
  assert.match(markdown(before),/异化冥犬之缠缚·攻势 \| 等待铸造，本批 1 件/)
  assert.throws(()=>requestFor(before,{target:name,execute:true}),/尚未核对领取/)
  const after=compose(verified,{...state,forge},Date.parse(readyAt))
  assert.equal(find(after).pending.action,'到时复核并领取')
  assert.equal(find(after).owned,base.owned)
  assert.equal(find(after).level,base.level)
  batch.status='已领取'
  assert.deepEqual(find(compose(verified,{...state,forge},now)),base)
})

test('各属性商店未核实先只读，已有记录的目标重算时不重复识别',()=>{
  for(const element of ['水','火','风','雷','光','暗']){
    const name='示例魔之楔'
    const item={name,rarity:'金',category:'角色',element,goal:10,sources:['密函'],owned:0,letters:0,shop:null}
    const plan={...verified,guide:{...local,element},role:{action:'已满溯'},weapons:[],mods:[item]}
    const current=()=>agenda(plan,{maxClues:10,spent:0},now)
    const unknown=current()
    assert.equal(unknown.candidates.length,0)
    assert.deepEqual(unknown.checks.map(r=>[r.target,r.element,r.execute,r.maxClues]),[[name,element,false,0]])
    assert.throws(()=>requestFor(plan,{target:name,execute:true,maxClues:10},now),/商店入口/)
    item.shop={seen:false,unitClues:null}
    assert.equal(current().candidates.length,0)
    assert.equal(current().checks.length,0)
    item.shop={seen:true,unitClues:10}
    const verifiedShop=current()
    assert.equal(verifiedShop.checks.length,0)
    assert.equal(verifiedShop.candidates[0].route.element,element)
  }
})

test('在制的角色金卡不进可购买和开函队列，另一个目标可继续',()=>{
  const card={rarity:'金',category:'角色',element:'暗',goal:10,owned:0,letters:2,
    sources:['密函'],shop:{seen:true,unitClues:10}}
  const pending={action:'等待铸造',readyAt:new Date(now+1800000).toISOString(),quantity:1}
  const plan={...verified,guide:local,role:{action:'已满溯'},weapons:[],mods:[
    {...card,name:'羽蛇之昂扬',pending},{...card,name:'契约者之炽灼·昂扬'}]}
  const result=agenda(plan,{maxClues:0,spent:0},now)
  assert.equal(result.waitUntil,now+1800000)
  assert.deepEqual(result.candidates.map(x=>x.target),['契约者之炽灼·昂扬'])
  assert.equal(result.blocked[0].reason,'等待铸造')
})

test('离线简称、分组、目标等级、同名卡和库存维度独立',async()=>{
  const data=await resolveBuild({character:'贝雷',refresh:false},()=>assert.fail())
  const plan=compose(data,state,now)
  assert.equal(plan.character,character)
  assert.equal(plan.role.action,'等待铸造')
  assert.equal(plan.mods.length,27)
  assert.equal(plan.mods.filter(x=>x.goal===5).length,5)
  assert.equal(plan.mods.filter(x=>x.category==='近战同律武器').length,4)
  assert.equal(plan.mods.find(x=>x.name==='人面狮之充盈·巧力').element,'通用')
  assert.ok(plan.mods.filter(x=>x.rarity==='金').every(x=>x.element&&x.sources?.length))
  assert.equal(plan.mods.find(x=>x.name==='时运').rarity,'蓝')
  assert.ok(plan.weapons.every(x=>x.action==='沿用已有武器'))
  assert.throws(()=>requestFor(plan,{}),/攻略未核对/)
  assert.match(markdown(plan),/同律武器/)
  const missing=await planTool({character:'待核角色',refresh:false})
  assert.equal(missing.mods,undefined)
  await assert.rejects(planTool({character:'../贝雷'}))
})
test('版本按数字比较，提取准确的属性、分图、名称、修改日，忽略嵌入脚本',()=>{
  const post=v=>'<a href="/pc/detail/'+v+'" title="v1.'+v+'全角色一图流配卡"><i class="jing-icon"></i></a>'
  const records=candidates('<script>'+post(14)+'</script>'+post(9)+' '.repeat(190)+post(10),'贝蕾妮卡')
  assert.deepEqual(records.map(x=>x.version),['1.10','1.9'])
  const photo=n=>'<img src="https://herobox-img.yingxiong.com/post/'+n+'.jpg">'
  const html='攻略上次修改时间:2026.12.8 雷属性 黎瑟浴火 '+photo(1)+' 黎瑟 '+photo(2)+' ↑上半 下半↓ '+photo(3)+' 暗属性 芙 罗拉 '+photo(4)
  assert.equal(findChart(html,'芙罗拉').element,'暗')
  assert.equal(findChart(html,'黎瑟').images.length,2)
  assert.equal(findChart(html,'黎瑟').updated,'2026-12-08')
  assert.equal(findChart(html,'瑟'),null)
})
test('攻略换图或访问失败只给参考，不会执行',async()=>{
  const topic='<a href="/pc/detail/908845890356120317" title="v1.8全角色一图流配卡"><b class="jing-icon"></b></a>'
  const html='攻略上次修改时间:2026.12.8 暗属性 贝蕾妮卡 <img src="'+local.image+'">'
  const changed=await resolveBuild({character},async url=>Buffer.from(url.endsWith('179')?topic:url.endsWith('jpg')?'changed':html),
    async()=>({weapons:[],skills:[],labels:[]}))
  assert.equal(changed.origin.status,'draft')
  assert.equal(changed.origin.verified,false)
  const offline=await resolveBuild({character},async()=>{throw Error('offline')})
  assert.equal(offline.origin.verified,false)
  assert.equal(offline.build.character,character)
  assert.throws(()=>requestFor(compose(offline,state),{target:character,execute:true}))
})
test('草稿只对照同类、同属性，互斥选项不会变成两笔购买',()=>{
  const draft=draftFromLabels({labels:[
    {category:'角色',choices:['昂扬+10']},{category:'角色',choices:['百首·昂扬+10']},
    {category:'角色',choices:['虚无·燎原+10(条件)','虚无·极昼+10']},
    {category:'近战武器',choices:['缠缚+5']}]},'暗',JSON.parse(read('data/mods.json')).items)
  assert.deepEqual(draft.slots['角色'].map(x=>x.name),['羽蛇之昂扬','百首之全盛·昂扬'])
  assert.equal(draft.review[0].choices.length,2)
  assert.equal(draft.slots['近战武器'][0].goal,5)
})
test('尚未开放或只能从特殊渠道获取时，即使库存有密函也不刷',()=>{
  const quote={shop:true,unitClues:10,letters:8}
  for(const x of ['卡嘉','天才的狂想','血染织羽','融火于铁'])assert.equal(route(x,quote,now).state,'excluded')
  assert.equal(route('苏乙',quote,Date.parse('2026-12-22T09:59:59+08:00')).state,'future')
  assert.equal(route('苏乙',{},Date.parse('2026-12-22T10:00:00+08:00')).state,'verify')
  assert.equal(route('苏乙',quote,Date.parse('2026-12-22T10:00:00+08:00')).state,'shop')
  assert.equal(route('万古的诀别',{...quote,weekly:true},now).state,'excluded')
  assert.equal(route('万古的诀别',{...quote,unitClues:50},now).state,'verify')
})
test('只算实际缺口，排队中不重复，计时结束不自动当作领取，满溯直接停',()=>{
  const noQueue=planRoot(local,{...state,forge:[]},now)
  assert.equal(noQueue.materials[1].quantity,3)
  assert.equal(noQueue.materials[1].seconds,4500)
  const pending=planRoot(local,state,now)
  assert.equal(pending.materials[1].remaining,0)
  assert.equal(pending.letterGap,undefined)
  assert.equal(planRoot(local,state,now+4500000).action,'到时复核并领取')
  assert.equal(forgeState('血清注射器',[{name:'血清注射器',status:'不明'}],now).action,'核对铸造队列')
  const updated=structuredClone(state)
  updated.characters[character].materials[1].owned=5
  assert.equal(planRoot(local,updated,now).action,'核对后激活下一溯')
  updated.characters[character].root=7
  assert.equal(planRoot(local,updated,now).action,'已满溯')
})
test('武器无设计稿不等于缺成品。无成品才查配方、部件、时间和队列',()=>{
  const w=local.weapons[0]
  const a=structuredClone(state),row=a.weapons[w.name]
  assert.equal(planWeapon(w,a,now).action,'沿用已有武器')
  row.owned=null
  assert.equal(planWeapon(w,a,now).action,'核实是否持有')
  Object.assign(row,{owned:false,shop:true,unitClues:10,recipeChecked:stamp,seconds:10800,
    recipe:[{name:'设计稿·'+w.name,via:'武器密函',need:1,owned:0}]})
  const args=requestFor(compose(verified,a,now),{target:w.name,execute:true,maxClues:10},now)
  assert.equal(assetOptions(args).gap.missing,1)
  row.recipe[0].owned=1
  assert.equal(planWeapon(w,a,now).seconds,10800)
  a.forge.push({...state.forge[0],name:w.name,quantity:1})
  assert.equal(planWeapon(w,a,now).action,'等待铸造')
})
test('单项默认禁用补线索，已够、不明与周本目标不能支出',()=>{
  const plan=compose(verified,state,now)
  const step=requestFor(plan,{target:'羽蛇之昂扬'})
  assert.equal(step.refill,false)
  assert.equal(step.maxClues,0)
  assert.equal(step.execute,false)
  for(const args of [{target:'血染织羽'},{target:character,execute:true},{target:'万古的诀别',execute:true},
    {target:'无解谜题'},{execute:true},{maxClues:10},{target:'时运'},{target:'羽蛇之昂扬',maxRounds:101}])
    assert.throws(()=>requestFor(plan,args,now))
})
test('灵活查整套时只用仍有缺口的商店目标，预算与材料来自同一套计划',()=>{
  const a=structuredClone(state),target='羽蛇之昂扬'
  a.characters[character].materials[0].owned=26
  a.characters[character].materials[1].owned=5
  const weapon=local.weapons[0].name
  Object.assign(a.weapons[weapon],{owned:false,shop:true,unitClues:10,recipeChecked:stamp,
    recipe:[{name:'设计稿·'+weapon,via:'武器密函',need:1,owned:0}]})
  const plan=compose(verified,a,now)
  const mod=plan.mods.find(x=>x.name===target)
  Object.assign(mod,{owned:0,letters:0,shop:{seen:true,unitClues:10},action:'候选购买'})
  const args={target,execute:true,maxRounds:4,maxClues:30,flexible:true}
  const r=stepRequest(plan,args,now)
  const flexibleFirst=stepRequest(plan,{...args,firstCopy:true},now)
  assert.ok(flexibleFirst.routes.every(x=>x.refill))
  assert.ok(flexibleFirst.routes.filter(x=>x.mode==='mod').every(x=>x.firstCopy))
  assert.deepEqual(flexibleFirst.routes.filter(x=>x.mode==='asset').map(x=>x.kind).sort(),['武器','角色'])
  assert.ok(stepRequest(plan,{firstCopy:true},now).routes.every(x=>!x.execute&&x.refill))
  assert.ok(stepRequest(plan,{...args,firstCopy:true,refill:false},now).routes.every(x=>!x.refill))
  assert.equal(stepRequest(plan,{target,firstCopy:true,execute:true},now).refill,false)
  const limited=stepRequest(plan,{...args,maxClues:0,onlyMode:'驱离',stockOnly:true},now)
  assert.ok(limited.routes.every(x=>x.stockOnly&&x.onlyMode==='驱离'&&!x.refill&&!x.maxClues))
  const single=requestFor(plan,{target,execute:true,stockOnly:true,onlyMode:'探险'},now)
  assert.ok(single.stockOnly&&!single.refill&&single.onlyMode==='探险')
  const first=requestFor(plan,{target,execute:true,firstCopy:true,onlyMode:'驱离',maxClues:10},now)
  assert.equal(first.firstCopy,true)
  assert.equal(first.maxClues,10)
  assert.throws(()=>requestFor(plan,{...first,refill:true},now))
  assert.throws(()=>requestFor(plan,{...first,target:weapon},now))
  assert.throws(()=>requestFor(plan,{...single,maxClues:10},now))
  assert.equal(r.routes[0].target,target)
  assert.equal(r.routes[0].maxClues,30)
  assert.ok(r.routes.every(x=>x.refill&&x.execute))
  for(const kind of ['角色','武器']){
    const choice=assetOptions(r.routes.find(x=>x.kind===kind))
    assert.equal(choice.maxClues,30)
    assert.equal(choice.maxRounds,4)
    assert.equal(choice.gap.missing,kind==='角色'?4:1)
  }
  assert.ok(stepRequest(plan,{flexible:true},now).routes.every(x=>!x.execute&&x.maxClues===0))
  assert.ok(stepRequest(plan,{...args,refill:false},now).routes.every(x=>!x.refill))
  assert.equal(stepRequest(plan,{...args,flexible:false},now).routes,undefined)
  for(const other of [{flexible:1},{refill:'true'},{maxClues:31},{maxRounds:101},{execute:false},{target:'不在计划'}])
    assert.throws(()=>stepRequest(plan,{...args,...other},now))
  Object.assign(a.characters[character],{root:7})
  a.weapons[weapon].weekly=true
  const finished=compose(verified,a,now)
  Object.assign(finished.mods.find(x=>x.name===target),mod)
  assert.ok(stepRequest(finished,args,now).routes.every(x=>x.mode==='mod'))
  assert.ok(stepRequest(plan,args,now+86400000).routes.every(x=>x.mode==='mod'))
  assert.throws(()=>stepRequest({...finished,mods:[]},{flexible:true},now),/暂无/)
})
test('角色密函检查预算、同名碎片、当前溯源和未确认动作。每次只刷一场',()=>{
  const a=structuredClone(state)
  a.characters[character].materials[0].owned=26
  a.characters[character].materials[1].owned=5
  const plan=compose(verified,a,now)
  const opts=assetOptions(requestFor(plan,{target:character,maxClues:10,execute:true},now))
  const info={letters:0,stage:{mode:'探险'},rounds:0,spent:0,balance:30,shop:true}
  const q={isClue:true,quantity:1,unit:10,balance:30,letters:0,target:character,gold:true,identity:true,
    reward:'思绪片段'+character,count:26}
  assert.ok(assetAllowed(info,q,opts))
  for(const d of [{unit:20},{isClue:false},{target:'同名'},{identity:false},{count:29},{count:30},{balance:31},{reward:'思绪片段'}])
    assert.ok(!assetAllowed(info,{...q,...d},opts))
  for(const d of [{pendingLetter:true},{pendingPurchase:true},{shop:false},{stage:null},{stage:{mode:'避险'}},{rounds:1}])
    assert.ok(!assetAllowed({...info,...d},q,opts))
  assert.ok(!assetAllowed(info,q,{...opts,maxClues:0}))
  assert.equal(assetOptions({...opts,maxRounds:2}).waves,2)
  assert.throws(()=>assetOptions({...opts,maxRounds:101}))
  assert.throws(()=>requestFor(plan,{target:character,execute:true},now+86400000))
})
test('读模式与不可刷轮换都不会兑换或进本',async()=>{
  for(const execute of [false,true]){
    const p={status:{}}
    const g=new AssetGame(p)
    g.openJournal=async()=>{}
    g.letters=async()=>({shop:true,owned:0,letters:0})
    g.rotation=async()=>({stage:null,rows:['避险']})
    g.offer=async()=>({unit:10,balance:40})
    g.openLetter=()=>assert.fail()
    await g.run({target:character,kind:'角色',execute})
    assert.equal(p.status.asset.outcome,execute?'rotation':'inspect')
    assert.equal(p.status.asset.spent,0)
  }
})
test('MCP 可直接查贝雷计划，伪造预算、外部地址和请求字段均拒绝',()=>{
  const msgs=[{method:'tools/list'},...[
    {character:'贝雷',refresh:false},{character,refresh:false,execute:true},{character,source:'https://example.org'}]
    .map(args=>({method:'tools/call',params:{name:'graduation_plan',arguments:args}}))]
  const input=msgs.map((m,id)=>JSON.stringify({...m,id,jsonrpc:'2.0'})).join('\n')+'\n'
  const r=spawnSync(process.execPath,[fileURLToPath(new URL('../server.mjs',import.meta.url))],{input,encoding:'utf8',timeout:4800})
  assert.equal(r.status,0,r.stderr)
  const result=r.stdout.trim().split('\n').map(x=>JSON.parse(x)).sort((a,b)=>a.id-b.id).map(x=>x.result)
  assert.ok(['graduation_plan','graduation_step'].every(n=>result[0].tools.some(x=>x.name===n)))
  assert.equal(result[1].structuredContent.mods.length,27)
  assert.ok(result[2].isError&&result[3].isError)
})
test('较早的密函记录可更新函库存，不能把刚激活的根源和片段数回滚',t=>{
  const dir=mkdtempSync(join(tmpdir(),'dna-root-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const o={kind:'角色',target:character}
  const sample={...o,outcome:'inspect',shop:true,unit:10,letters:1,owned:44,reward:'思绪片段'+character,badge:character+'0'}
  const record=recordLetter(sample,o,dir)
  const rootChecked=new Date(Date.parse(record.checked)+1000).toISOString()
  const a={characters:{[character]:{root:1,rootChecked,materials:[{name:'思绪片段·'+character,owned:14}]}}}
  applyLetter(a,'角色',character,dir)
  const role=a.characters[character]
  assert.deepEqual([role.root,role.letters,role.materials[0].owned],[1,1,14])
  assert.equal(planRoot(local,a).checked,rootChecked)
})

test('密函实测只更新相应数量，不用零设计稿推断缺武器，不刷新配方核对时间',t=>{
  const dir=mkdtempSync(join(tmpdir(),'dna-letters-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const o={kind:'武器',target:'万古的诀别'}
  const sample={...o,outcome:'inspect',shop:true,unit:10,letters:0,owned:0,reward:'设计稿万古的诀别',badge:''}
  const a={weapons:{万古的诀别:{owned:true,recipeChecked:'2025-01-02'}}}
  assert.equal(recordLetter({...sample,pendingLetter:true},o,dir),undefined)
  assert.equal(recordLetter(sample,o,dir).owned,undefined)
  applyLetter(a,'武器',o.target,dir)
  assert.equal(a.weapons[o.target].owned,true)
  assert.equal(a.weapons[o.target].blueprints,0)
  assert.equal(a.weapons[o.target].recipeChecked,'2025-01-02')
  assert.equal(recordLetter({...sample,badge:'万古的诀别IV'},o,dir).smelt,4)
  const role={kind:'角色',target:character}
  recordLetter({...sample,...role,badge:character+'VI',reward:'思绪片段'+character,owned:38},role,dir)
  applyLetter(a,'角色',character,dir)
  assert.equal(a.characters[character].root,6)
  assert.equal(a.characters[character].checked,undefined)
})
test('OCR 的三种裁剪至少有两种一致，互相冲突或缺字时不猜数量',async()=>{
  const label=s=>[[s,.99],[s,.95],[s,.94]]
  const read=counts=>new AssetGame({labels:async()=>[label('设计稿：万古的诀别'),...counts.map(n=>label('持有数：'+n))]}).readReward(740,269,155)
  assert.equal((await read(['',0,0])).count,0)
  await assert.rejects(read([1,0,0]))
  await assert.rejects(read(['','',0]))
})
test('资料更新拒绝重复轮换、类别错配和错误的低稀有度目标',()=>{
  const {builds,mods}=readData()
  for(const change of [
    x=>x.routes[0].shop.push('血染织羽'),
    x=>x.guides[0].slots['角色'][0]='冥犬之盛怒·缠缚',
    x=>x.guides[0].slots['近战武器'].at(-1).goal=10
  ]){
    const copy=structuredClone(builds)
    change(copy)
    assert.throws(()=>validateBuilds(copy,mods))
  }
})

test('历史单件费用只展示匹配等级的已核实区间，不改变毕业进度及执行计划',()=>{
  const build={...local,slots:{近战武器:[{name:'测试卡',rarity:'紫',goal:5}]}}
  const base={...state,levels:{'近战武器/通用':{'测试卡':0}}}
  const before=compose({...verified,build},base,now)
  const withQuote=change=>compose({...verified,build},{...base,modPreviewEvidence:{'近战武器/通用/测试卡':{
    checked:stamp,source:'单件升级预览',material:250,coins:1250,from:0,to:5,...change}}},now)
  const plan=withQuote({})
  assert.match(markdown(plan),/测试卡 \| \+0 → \+5 \| 无需 \| 250 \| 1250/)
  assert.deepEqual(plan.queue,before.queue)
  assert.deepEqual(plan.summary,before.summary)
  for(const change of [{from:1},{to:4},{material:0},{checked:'2099-01-01'},{source:''}])
    assert.doesNotMatch(markdown(withQuote(change)),/单件强化预览/)
})
