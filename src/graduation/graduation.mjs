import {readFileSync,writeFileSync,renameSync,rmSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {randomUUID} from 'node:crypto'
import {resolveBuild,builds} from './build-source.mjs'
import {modInfo} from '../catalog/lookup.mjs'
import {applyLetter,applyBalance,currentRotations,materialInventory,upgradePreview} from '../runtime/observations.mjs'
import {roleParts,weaponParts} from '../runtime/commission.mjs'
import {latestProgress} from '../runtime/progress.mjs'
import {estimateMods,renderEstimates} from '../catalog/drop-rates.mjs'

const root=fileURLToPath(new URL('../../',import.meta.url))
const number=n=>Number.isSafeInteger(n)&&n>=0
const key=s=>typeof s==='string'&&/^[\p{Script=Han}·]{1,24}$/u.test(s)
const empty={characters:{},weapons:{},levels:{},forge:[]}
export function account() {
  let state={}
  try {state=JSON.parse(readFileSync(root+'data/graduation.local.json','utf8'))}
  catch(e) {if(e.code!=='ENOENT')throw e}
  return applyBalance({...empty,...state,partStock:materialInventory()})
}
const routeNames={excluded:'跳过周常或特殊来源',future:'等待商店开放',unlisted:'未见委托密函商店入口',verify:'先核对密函商店',shop:'委托密函商店'}
export function route(name,stock={},now=Date.now(),routes=builds().routes) {
  const record=routes.find(r=>r.shop.includes(name)||Object.hasOwn(r.excluded??{},name))
  const deny=record?.excluded?.[name]
  const state=deny||stock.weekly===true||stock.special===true?'excluded'
    :record && now<Date.parse(record.from)?'future'
    :stock.shop===false?'unlisted'
    :stock.shop===true && stock.unitClues===10?'shop':'verify'
  return {state,label:deny||routeNames[state],source:record?.source,from:record?.shop.includes(name)?record.from:undefined}
}

export function forgeState(name,forge=[],now=Date.now()) {
  const rows=forge.filter(x=>x.name===name && x.status!=='已领取' && x.status!=='已取消')
  if(!rows.length)return null
  const times=rows.map(x=>Date.parse(x.readyAt))
  const known=rows.every(x=>number(x.quantity)&&x.quantity>0&&['铸造中','待领取'].includes(x.status))&&times.every(Number.isFinite)
  if(!known)return {action:'核对铸造队列',quantity:null}
  const next=Math.min(...times)
  return {action:next>now?'等待铸造':'到时复核并领取',readyAt:rows[times.indexOf(next)].readyAt,
    quantity:rows.reduce((n,r)=>n+r.quantity,0)}
}

function material(row,forge,now,source) {
  const {name,owned,need,via,craftable,secondsPerUnit}=row
  if(!number(owned)||!number(need)||!need)return {name,action:'核对需求与库存'}
  const missing=Math.max(0,need-owned)
  const pending=forgeState(name,forge,now)
  const remaining=pending?.quantity===null ? null : Math.max(0,missing-(pending?.quantity??0))
  const result={name,owned,need,missing,pending,remaining}
  if(!missing)return {...result,action:'已够'}
  if(pending)return {...result,action:pending.action}
  if(via==='铸造'&&number(craftable)&&craftable>=missing)return {...result,action:'按缺口铸造',quantity:missing,
    seconds:number(secondsPerUnit)?secondsPerUnit*missing:undefined}
  if(['角色密函','武器密函'].includes(via))return {...result,action:source.label,via,slot:row.slot}
  return {...result,action:/周|特殊|梦魇|活动|观剧/.test(via||'')?'跳过受限来源':'核对材料来源'}
}

export function planRoot(build,state,now=Date.now()) {
  const row=state.characters?.[build.character]??{}
  const source=route(build.character,row,now)
  const goal=build.maxRoot??row.maxRoot
  const current=row.root
  const next={name:build.character,owned:row.owned,checked:row.rootChecked??row.checked,letterChecked:row.letterChecked,letters:row.letters,level:row.level,root:current,goal:goal??'满溯待核',source,
    skills:build.skills?.map((guideTarget,i)=>{
      const current=row.skills?.[i]??null
      return {slot:i+1,current,guideTarget,target:8,action:current>=8?'已达标':'手动处理通缉材料与技能升级'}
    })}
  if(row.owned===false){
    const a=row.acquisition
    if(!a||!a.material||!number(a.owned)||!number(a.need)||!a.need)
      return {...next,owned:false,action:'未解锁，核对解锁材料'}
    const missing=Math.max(0,a.need-a.owned)
    const gap={name:a.material,owned:a.owned,need:a.need,missing,via:'角色密函',action:missing?'按实际掉落核算':'已够'}
    return {...next,owned:false,acquisition:{...a,missing},materials:[gap],
      ...(missing&&a.method==='追忆'&&a.material==='思绪片段·'+build.character&&typeof a.source==='string'&&a.source.trim()&&{letterGap:gap}),
      action:missing?'未解锁，解锁材料缺 '+missing+'，按实际掉落核算':'解锁材料已够，核对追忆后解锁'}
  }
  if(row.owned===true&&current==null)return {...next,action:'已持有，核对当前及最高溯源'}
  if(!number(current)||!number(goal)||goal<1||goal>7||current>goal)return {...next,action:'核对持有状态及最高溯源'}
  if(current===goal)return {...next,action:'已满溯'}
  if(row.nextRoot!==current+1||!row.materials?.length)return {...next,action:'核对下一溯材料'}
  const materials=row.materials.map(x=>material(x,state.forge,now,source))
  // The operator verifies the live page again. Never infer another tier's cost.
  const [part]=materials
  if(row.owned===true&&materials.length===1&&part.name==='思绪片段·'+build.character&&
      part.missing===0&&!part.pending){
    const activation={target:build.character,from:current,to:row.nextRoot,material:part.name,
      owned:part.owned,need:part.need,remaining:part.owned-part.need}
    return {...next,nextRoot:row.nextRoot,materials,activation,action:'执行代理核对专属片段后直接激活第 '+row.nextRoot+' 根源'}
  }
  const gap=materials.find(x=>x.via==='角色密函')
  const blocker=materials.find(x=>!['已够','按缺口铸造'].includes(x.action)&&x!==gap)
  const action=blocker?.action??gap?.action??(materials.some(x=>x.missing)?'按缺口铸造':'核对后激活下一溯')
  return {...next,nextRoot:row.nextRoot,materials,action,...(!blocker&&gap&&{letterGap:gap})}
}

export function planWeapon(weapon,state,now=Date.now()) {
  const {name,category,alternatives}=weapon
  const row=state.weapons?.[name]??{}
  const source=route(name,row,now)
  const info={name,category,alternatives,checked:row.recipeChecked??row.checked,letterChecked:row.letterChecked,
    letters:row.letters,blueprints:row.blueprints,source,owned:row.owned??null,level:row.level,smelt:row.smelt}
  if(row.owned===true)return {...info,action:'沿用已有武器'}
  const pending=forgeState(name,state.forge,now)
  if(pending)return {...info,pending,action:pending.action}
  if(row.owned!==false)return {...info,action:'核实是否持有'}
  const alt=alternatives?.find(x=>state.weapons?.[x]?.owned===true)
  if(alt)return {...info,action:'已有备选，先核对该武器配卡',use:alt}
  if(['excluded','future','unlisted'].includes(source.state))return {...info,action:source.label}
  if(!row.recipe?.length||!row.recipeChecked)return {...info,action:'核实铸造设计稿、部件、材料和耗时'}
  const materials=row.recipe.map(x=>material(x,state.forge,now,source))
  const gap=materials.find(x=>x.via==='武器密函')
  const blocker=materials.find(x=>x.via!=='武器密函'&&x.action!=='已够')
  if(blocker)return {...info,materials,action:blocker.action}
  if(gap)return {...info,materials,action:source.label,letterGap:gap}
  return {...info,materials,action:number(row.seconds)?'可铸造一把，提交后复查队列':'核实铸造耗时',seconds:row.seconds}
}

function slotPlan(input,category,element,state,now) {
  const {name,goal=10,rarity='金',alternatives}=typeof input==='string'?{name:input}:input
  const details=rarity==='金'?modInfo({target:name,category,includeInventory:true,limit:30}).items.filter(
    x=>x.target===name && (x.element==='通用'||x.element===element)):[]
  const item=details.length===1?details[0]:null
  const attr=item?.element??(rarity!=='金'?'通用':null)
  const stock=item?.inventory
  const seen=state.levels?.[category+'/'+attr]?.[name]
  const readTime=t=>Date.parse(t?.length===10?t+'T00:00:00+08:00':t)
  const measured=number(seen)&&seen<=goal&&(!stock||readTime(state.checked)>=readTime(stock.checked))
  const level=measured ? Math.max(seen,stock?.highestLevel??0) : stock?.highestLevel??null
  const owned=stock?.owned??null
  const letters=stock?.letters??null
  const row={category,element:attr,name,rarity,goal,alternatives,level,owned,letters,craftable:stock?.craftable,
    checked:measured?state.checked:stock?.checked,inventoryChecked:stock?.checked,shop:item?.shop??null,sources:item?.sources}
  const saved=state.modPreviewEvidence?.[[category,attr,name].join('/')]
  const preview=stock?.preview??(saved?.source?saved:null)
  const quote=upgradePreview(preview,level,owned)
  if(quote&&level<goal&&owned!==0&&readTime(preview.checked)<=now&&(preview.owned==null||preview.owned===owned))
    row.preview={...quote,checked:preview.checked}
  // A selected card proves its own level only. Keep this out of purchase and upgrade decisions.
  const evidence=state.levelEvidence?.[[category,attr,name].join('/')]
  const observed=evidence?.observedLevel??seen
  if(level==null&&owned!==0&&number(observed)&&observed<=goal&&evidence?.source&&
      readTime(evidence.checked)<=now&&(!stock||readTime(evidence.checked)>=readTime(stock.checked))){
    row.selectedCopy={level:observed,checked:evidence.checked}
    if(number(evidence.observedOwned)&&evidence.observedOwned>0)row.selectedCopy.owned=evidence.observedOwned
  }
  const shop=item?.shop?.seen===true&&item.shop.unitClues===10&&item.sources.includes('密函')
  let action
  const pending=forgeState(name,state.forge?.filter(x=>x.category===category&&x.element===attr&&x.rarity===rarity),now)
  if(pending)row.pending=pending
  if(rarity==='金'&&!item)action='核对类别、属性和全名'
  else if(level!==null&&level>=goal)action='已达标'
  else if(row.pending)action=row.pending.action
  else if(level!==null||owned>0)action=level===null?'核对持有等级':goal<=5?'用已有卡强化':'保留主体，核对可用重复件'
  else if(owned===null)action='核对库存'
  else if(shop&&letters>0)action='优先库存密函'
  else if(shop&&letters===0)action='候选购买'
  else if(item?.sources.includes('密函'))action=item.shop?.seen===false?
    (item.sources.includes('铸造')?'未见商店入口，核对铸造':'未见商店入口，跳过'):'核对密函商店'
  else action='无商店密函，核对铸造'
  if(pending)delete row.preview
  return {...row,action}
}

// Aggregate inventory reports only the highest level, not how many items have it.
// Repeated slots require separately identified physical copies; until then they
// are excluded from purchasing estimates and automatic execution.
export function assignRepeatedSlots(mods, copies = {}) {
  const groups = new Map()
  for (const m of mods) {
    const key = [m.category,m.element,m.rarity,m.name].join('/')
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(m)
  }
  return mods.map(m => {
    const key = [m.category,m.element,m.rarity,m.name].join('/')
    const group = groups.get(key)
    if (group.length === 1) return m
    const index = group.indexOf(m), evidence = copies[key]
    const items = evidence?.items
    const valid = typeof evidence?.source === 'string' && evidence.source.trim() &&
      Number.isFinite(Date.parse(evidence.checked)) && Array.isArray(items) &&
      Number.isInteger(m.owned) && items.length <= m.owned &&
      items.every(x => typeof x.id === 'string' && x.id.trim() && Number.isInteger(x.level) && x.level >= 0 && x.level <= 10) &&
      new Set(items.map(x => x.id)).size === items.length
    const levels = valid ? items.map(x=>x.level).sort((a,b)=>b-a) :
      Number.isInteger(m.level) && m.owned > 0 ? [m.level] : []
    const level = levels[index] ?? null
    const {preview,...slot}=m
    return {...slot,level,repeatedSlots:group.length,repeatedUnverified:true,
      action:level !== null && level >= m.goal ? '已达标' : '同名槽位须逐件核实'}
  })
}

// A breakthrough is separate from roots, skill upgrades and forging a new
// weapon. Only an inspected recipe for the current level can authorize farming.
export function planBreakthrough(build,state,now=Date.now()){
  const needs=new Map(),manual=[]
  for(const item of [{name:build.character,category:'角色'},...build.weapons]){
    const role=item.category==='角色'
    const row=(role?state.characters:state.weapons)?.[item.name]
    if(!role&&row?.owned!==true||row?.level===80)continue
    const target=item.name+'突破'
    const recipe=row?.breakthrough
    if(!number(row?.level)||row.level<1||row.level>79||recipe?.level!==row.level||
       !(Date.parse(recipe.checked)<=now)||!Array.isArray(recipe.materials)||!recipe.materials.length){
      manual.push({target,reason:'核对当前等级及整备页下一阶突破材料'})
      continue
    }
    const names=new Set()
    for(const part of recipe.materials){
      const name=part?.name
      const slot=weaponParts.indexOf(name)
      const valid=role?roleParts[build.element]?.includes(name):
        slot>=0&&item.category===(slot%6<3?'近战武器':'远程武器')
      if(!valid||!number(part.need)||!part.need||names.has(name)){
        manual.push({target,reason:'材料名称、数量或获取途径待核对'})
        continue
      }
      names.add(name)
      const goal=needs.get(name)??{name,mode:role?'角色突破':'调停',element:role?build.element:undefined,
        need:0,owners:[],owned:null}
      goal.owners.push(item.name)
      goal.need+=part.need
      const stock=state.partStock?.[name]
      const snapshot=Date.parse(stock?.checked)>=Date.parse(recipe.checked)&&Date.parse(stock.checked)<=now
        ?stock:{owned:part.owned,checked:recipe.checked}
      if(number(snapshot.owned)&&!(Date.parse(goal.checked)>Date.parse(snapshot.checked))){
        goal.owned=snapshot.owned
        goal.checked=snapshot.checked
      }
      needs.set(name,goal)
    }
    manual.push({target,reason:'仅补普通委托材料，升阶、升级及其余材料由本人处理'})
  }
  const materials=[...needs.values()].map(m=>({...m,missing:m.owned===null?null:Math.max(0,m.need-m.owned),
    stage:m.mode==='调停'?'调停 VII':'探险 VII '+m.element+'属性'}))
  return {materials,manual}
}

export function compose({character,build,origin},state=account(),now=Date.now()) {
  const base={character,preference:'日常',origin,accountChecked:state.checked,clues:state.clues,cluesChecked:state.cluesChecked??state.checked,
    policy:{weekly:false,specialShop:false,boost:false,refill:true,skillTarget:8,skillsManual:true,wanted:false,
      maxClues:0,maxRounds:1,defaultTool:'graduation_run',
      campaign:{tool:'graduation_run',maxClues:null,maxRounds:null,currency:'委托密函线索',refill:true,
        rootActivation:'整套毕业默认由执行代理逐级激活至满溯。每级实机核实只扣本角色专属片段，核实到账后更新下一溯需求，无需再询问。'},
      singleTarget:{refill:false,maxClues:0,maxRounds:1},
      flexible:{refresh:'每小时整点',categories:['魔之楔','角色','武器'],refill:true,
        rule:'整套毕业用 graduation_run。优先目标没有合适玩法时检查其他类别的商店缺件，均不合适就刷未满 +10 的金羽翼补线索。'},
      stages:['驱离','扼守','探险'],materials:'同名同属性、+0、未锁未装备的重复件，保留通用素材'}}
  if(!build)return {...base,action:'需要核对该角色的构筑来源，禁止套用其他角色数据'}
  const {source,title,version,author,updated,image,method,crossCheck,element,review}=build
  const role=planRoot(build,state,now)
  const weapons=build.weapons.map(x=>planWeapon(x,state,now))
  const breakthrough=planBreakthrough(build,state,now)
  const mods=assignRepeatedSlots(Object.entries(build.slots).flatMap(([group,rows])=>rows.map(x=>slotPlan(x,group,element,state,now))),state.copyLevels)
  const estimates=estimateMods(mods.filter(x=>!x.repeatedUnverified))
  const queue=[
    {action:role.action,targets:[role.name],readyAt:role.materials?.find(x=>x.pending)?.pending.readyAt},
    ...weapons.filter(x=>!x.owned).map(x=>({action:x.action,targets:[x.name],readyAt:x.pending?.readyAt})),
    ...mods.filter(x=>x.pending).map(x=>({action:x.pending.action+'，本批 '+show(x.pending.quantity)+' 件'+
      (x.pending.readyAt?'，预计 '+localTime(x.pending.readyAt):''),targets:[x.name],readyAt:x.pending.readyAt})),
    ...breakthrough.materials.filter(x=>x.missing!==0).map(x=>({action:x.stage+(x.mode==='调停'?'，逐场复核至 ':'，自动轮次分批复核至 ')+x.need+' 个',targets:[x.name]})),
    {action:'核对库存中的 +0 重复件，先用已有素材',targets:mods.filter(x=>x.owned>1&&x.action.includes('重复件')).map(x=>x.name)},
    {action:'核对重复件后若仍有缺口，优先使用已有商店密函',targets:mods.filter(x=>!x.pending&&x.letters>0&&x.shop?.seen&&x.action!=='已达标').map(x=>x.name)},
    {action:'核对库存、轮换和总价，按缺口分批购买并自动续波',targets:estimates.candidates.map(x=>x.name)},
    {action:'核对铸造配方、设计稿和可制作数',targets:mods.filter(x=>!x.pending&&x.action!=='已达标'&&
      x.sources?.includes('铸造')&&!x.shop?.seen).map(x=>x.name)}
  ].filter(x=>x.targets.length)
  return {...base,guide:{source,title,version,author,updated,image,method,crossCheck,element},role,weapons,mods,breakthrough,
    queue,review:review??[],summary:{slots:mods.length,met:mods.filter(x=>x.action==='已达标').length,
      ...estimates}}
}

export async function graduationPlan(input) {
  return planFromBuild(await resolveBuild(input))
}

// Keep the verified build for this job. Only refresh locally confirmed observations.
export function planFromBuild(resolved,{includeProgress=true}={}) {
  const state=account()
  if(resolved.build){
    applyLetter(state,'角色',resolved.character)
    for(const w of resolved.build.weapons)applyLetter(state,'武器',w.name)
  }
  const plan=compose(resolved,state)
  if(plan.guide){
    const rotations=currentRotations(plan.character)
    if(rotations)plan.rotations=rotations
    const progress=includeProgress&&latestProgress({match:p=>!p.parent&&(p.character===plan.character||!p.character&&p.mode==='mod'&&
      plan.mods.some(m=>m.name===p.target&&m.element===p.element))})
    if(progress)plan.progress=progress
  }
  return plan
}

const show=value=>value??'待核'
const localTime=value=>new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})
export function markdown(plan) {
  const {character,guide:g,role:r,summary:s,accountChecked,origin}=plan
  if(!g)return '# '+character+'\n\n'+plan.action+'\n'
  const hourly=plan.rotations
  const wing=hourly?.wing
  const p=plan.progress
  // A later inventory check can resolve slots without another campaign run.
  // Keep the original receipt intact and show only its ledger and execution errors.
  const archived=p?.mode==='graduation'&&p.state==='blocked'&&!p.pending
  const receipt=archived?'任务结束时仍有缺口。累计已核实 '+p.rounds+' 场，密函 '+p.lettersOpened+
    ' 封，补线索 '+p.refillRounds+' 场，突破材料 '+(p.materialRounds??0)+' 场，花费 '+p.spent+
    ' 线索，补得 '+p.cluesGained+' 线索。':p?.summary
  const lines=['# '+character+' · 日常毕业计划','',
    '当前配卡 '+s.met+'/'+s.slots+' 达到目标等级。'+(number(r.root)&&number(r.goal)?'当前溯源 '+r.root+'/'+r.goal+'。':'')+r.action+'。','',
    '构筑参考 ['+g.title+']('+g.source+')，更新于 '+show(g.updated)+'。[角色原图]('+g.image+')。'+(g.method?'攻略核对时的记录为「'+g.method+'」':''),
    origin.verified?'本次已复核版本、日期和图片内容。':origin.warning??'离线参考，执行前需联网复核。',
    '库存基于 '+show(accountChecked)+' 的本机记录和各卡片的单独核对日。未核实的数值不按零计算。',
    ...(number(plan.clues)?['线索余额 '+plan.clues+'，核对时间 '+show(plan.cluesChecked)+'。余额不代表授权预算。']:[]),'',
    '## 密函轮换','',plan.policy.flexible.rule,
    ...(hourly?['北京时间 '+localTime(hourly.checked)+' 核对，'+localTime(hourly.validUntil)+' 失效。执行前仍需重查。',
      ...Object.entries(hourly.lists).map(([kind,rows])=>'- '+kind+'密函为'+rows.map(x=>x||'待核实').join('、')+
        (hourly.checkedByKind?.[kind]&&hourly.checkedByKind[kind]!==hourly.checked?'，核对时间 '+localTime(hourly.checkedByKind[kind]):'')+'。'),
      '',hourly.selection.action==='letter'?'本次优先核实「'+hourly.selection.target+'」的库存与报价。':
        wing?('补线索候选为'+wing.element+'属性「'+wing.target+'」'+(wing.level===-1?'，尚未持有':'，最高 +'+wing.level)+
          '。关卡为 Lv.'+wing.stageLevel+' '+wing.mode+'，'+(wing.presetVerified?'已核实「日常」配队。':'配队待核实。')):
        hourly.selection.action==='wing'?'本次没有需要且可刷的密函，继续检查未满 +10 的金羽翼。':'本次限定范围没有合适玩法。继续整套时，用 flexible=true 核对其余缺件和金羽翼。']:
      ['本小时尚无有效记录，按三类密函分别查询。']),'',
    ...(plan.progress?['## 最近一次执行','','北京时间 '+localTime(p.updatedAt)+'。'+receipt,
      ...(plan.progress.mode==='graduation'?[
        '整套任务只花委托密函线索。总场次'+(plan.progress.maxRounds??'不限')+'，购买线索上限'+(plan.progress.maxClues??'不限')+'。',
        ...(!archived&&p.waitUntil?['预计复查时间 '+localTime(p.waitUntil)+'。']:[]),
        ...(!archived&&p.targets?.length?['待执行目标有 '+p.targets.join('、')+'。']:[]),
        ...(p.blocked??[]).filter(b=>!archived||b.attempts||b.budget).map(b=>'- '+b.target+'，'+b.reason)
      ]:[]),
      ...(plan.progress.stockOnly?['仅刷库存密函，不购买、不增幅、不补线索。']:[]),
      ...(plan.progress.firstCopy&&!plan.progress.stockOnly&&plan.progress.mode==='mod'?
        [plan.progress.refillRounds>0&&plan.progress.rounds===plan.progress.refillRounds?
          '本次转刷金羽翼，未开目标密函。':plan.progress.maxClues?
          '魔之楔只补首件，库存不足时按本次预算逐封购买，不强化或增幅。':'魔之楔只补首件，购买预算为零，不强化或增幅。']:[]),
      ...(plan.progress.previousAttempts??[]).map(a=>'- '+localTime(a.updatedAt)+' '+(a.refillRounds?'金羽翼补线索 '+a.refillRounds+' 场，实得 '+show(a.cluesGained)+' 线索':a.lastMode??'购买密函')+
        '，已核实 '+a.rounds+' 场，花费 '+a.spent+' 线索。'+(a.manual?'该次手动确认报酬。':
          a.state==='checked'?'中断后已复查。':a.failure??'')),
      '',
      ...(plan.progress.next?[plan.progress.next]:[]),
      '查看当前状态可调用 `status`，任务编号为 `'+plan.progress.job+'`。','']:[]),
    '## 角色与铸造','', r.owned===false?'角色未解锁。'+r.action+'。': '角色等级 '+show(r.level)+'，溯源 '+show(r.root)+' / '+r.goal+'。'+r.action+'。',
    ...(plan.progress?.unlock?.verifiedAt?['已核实追忆解锁，消耗 '+plan.progress.unlock.material+' × '+plan.progress.unlock.need+'。']:[]),
    ...(r.acquisition?['解锁材料 '+r.acquisition.material+' '+r.acquisition.owned+'/'+r.acquisition.need+'，缺 '+r.acquisition.missing+'。']:[]),
    '技能按游戏界面顺序为 '+(r.skills??[]).map(x=>show(x.current)+' / '+show(x.target)).join('、')+
    '。按个人目标统一 +8，攻略原推荐为 '+(r.skills??[]).map(x=>show(x.guideTarget)).join('、')+'。',
    '技能不足时由本人处理通缉材料和升级，脚本不打通缉、不升技能。',
    ...(r.skills??[]).filter(x=>x.action!=='已达标').map(x=>'- 技能 '+x.slot+' 目前 '+show(x.current)+' / 8，'+x.action+'。'),'']
  for(const m of r.materials??[])lines.push('- '+m.name+' '+show(m.owned)+'/'+show(m.need)+'，'+m.action+
    (m.pending?'，本批 '+show(m.pending.quantity)+'，预计 '+show(m.pending.readyAt):''))
  if(plan.breakthrough){
    lines.push('','## 突破材料','',
      ...plan.breakthrough.materials.map(x=>'- '+x.owners.join('、')+' · '+x.name+' '+show(x.owned)+'/'+x.need+
        '，'+x.stage+(x.missing===0?'，已够':'，出战前后核实持有数')+'。'),
      ...plan.breakthrough.manual.map(x=>'- '+x.target+'，'+x.reason+'。'))
    if(!plan.breakthrough.materials.length&&!plan.breakthrough.manual.length)
      lines.push('当前角色与已持有的目标武器均已 80 级，无需刷突破材料。')
  }
  lines.push('','## 建议顺序','','| 顺序 | 目标 | 下一步 |','|---|---|---|',
    ...plan.queue.map((x,i)=>'| '+(i+1)+' | '+x.targets.join('、')+' | '+x.action+' |'))
  lines.push('','## 武器','')
  for(const w of plan.weapons)lines.push('- '+w.category+' '+w.name+'，'+w.action+
    (w.owned?'，等级 '+show(w.level)+'，熔炼 '+show(w.smelt):'')+
    (w.pending?'，预计 '+show(w.pending.readyAt):'')+(w.alternatives?.length?'。备选为 '+w.alternatives.join('、'):''))
  lines.push('','## 魔之楔','',s.slots+' 个目标槽位中，已有 '+s.met+' 个达到目标等级。等级达标不代表已经装配。','',
    '| 类别 | 属性 | 名称 | 品质 | 现有 → 目标 | 件数 | 密函 | 处理方式 |','|---|---|---|---|---|---|---|---|')
  for(const x of plan.mods)lines.push('| '+[x.category,show(x.element),x.name,x.rarity,
    (x.level!=null?'+'+x.level:x.selectedCopy?'单件 +'+x.selectedCopy.level+'，最高待核':x.owned===0?'缺件':'待核')+
      ' → +'+x.goal,show(x.selectedCopy?.owned??x.owned),show(x.letters),
    x.action].join(' | ')+' |')
  const previews=plan.mods.filter(x=>x.preview)
  if(previews.length){
    lines.push('','## 单件强化预览','','下表只记录对应等级区间的预览。可用重复件核够本档即止，未扣除任何资源。','',
      '| 魔之楔 | 等级 | 已核实重复件 / 本档所需 | 材料 | 金币 | 记录时间（北京时间） |','|---|---|---|---|---|---|')
    for(const x of previews){
      const p=x.preview
      lines.push('| '+[x.category+' · '+x.element+' · '+x.name,'+'+p.from+' → +'+p.to,
        p.requiredCopies?p.verifiedCopies+' / '+p.requiredCopies:'无需',p.material,p.coins,localTime(p.checked)].join(' | ')+' |')
    }
  }
  if(plan.review.length)lines.push('','请对照原图核对以下卡位或分支。',...plan.review.map(x=>'- '+x.category+' '+(x.choices?.join(' / ')||x.note)))
  lines.push('',...renderEstimates(s),
    '整套毕业默认不限总场次，只花委托密函线索，缺时自动补。单项默认不购买。只打驱离、扼守、探险，跳过周本、特殊兑换和加速，保留通用素材。')
  return lines.join('\n')+'\n'
}
export function savePlan(plan) {
  if(!key(plan.character)||!plan.guide)throw Error('缺少可保存的构筑')
  const file=root+'docs/'+plan.character+(plan.origin.status==='draft'?'.draft':'')+'.local.md',tmp=file+'.'+randomUUID()
  try {
    writeFileSync(tmp,markdown(plan),{encoding:'utf8',flag:'wx',mode:0o600})
    renameSync(tmp,file)
  } finally {rmSync(tmp,{force:true})}
  return file
}
