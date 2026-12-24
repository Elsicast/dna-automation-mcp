// Per-target account snapshots. Only store fields explicitly read from confirmed game UI.
import {mkdirSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'

const directory=fileURLToPath(new URL('../../data/observations.local/',import.meta.url))
// Keys come from an exact unique match in the local catalogue, never a user-supplied path.
function pathFor(item,dir) {
  const key=[item.category,item.element,item.target]
  if (!key.every(s=>/^[\p{Script=Han}·]+$/u.test(s))) throw new Error('资料名称无效')
  return join(dir,key.join('-')+'.json')
}
// A quoted cost describes one step only. It never authorizes an upgrade.
export function upgradePreview(value,level,owned) {
  if(!value||!Number.isInteger(level)||level<0||level>=10||value.from!==level||
    value.to!==(level<5?5:level+1)||![value.material,value.coins].every(n=>Number.isSafeInteger(n)&&n>0))return
  const {from,to,material,coins,requiredCopies,verifiedCopies}=value
  if(level<5)return {from,to,material,coins}
  if(requiredCopies===[1,1,2,2,3][level-5]&&verifiedCopies===requiredCopies&&owned>verifiedCopies)
    return {from,to,material,coins,requiredCopies,verifiedCopies}
}

function snapshot({checked,owned,letters,level,shop,unit,via,preview}) {
  if (!Number.isFinite(Date.parse(checked)) || typeof shop!=='boolean' ||
      ![owned,letters].every(n=>Number.isSafeInteger(n) && n>=0) ||
      (owned===0 ? level!==-1 : level!==null && (!Number.isInteger(level) || level<0 || level>10)) ||
      (shop && (unit!==10 || level===null&&via!=='settlement'))) throw new Error('库存或价格不完整')
  const source=via==='settlement'?'密函结算后核对持有数与密函数，等级待复查':shop ? 'gold_mod 实测，委托密函 → 金色奖励详情 → 商店报价与持有等级'
    : 'gold_mod 实测，委托密函 → 金色奖励详情及获取途径，未见商店入口'
  const quote=upgradePreview(preview,level,owned)
  return {checked,inventory:{checked,source,owned,letters,highestLevel:level===-1 ? null : level,
      ...(quote&&{preview:{...quote,checked,owned}})},
    shop:{checked,source,seen:shop,unitClues:shop ? unit : null}}
}

export function loadObservation(item,dir=directory) {
  try {return snapshot(JSON.parse(readFileSync(pathFor(item,dir),'utf8')))}
  catch (e) {
    if (e.code==='ENOENT') return null
    throw new Error('本机库存记录无效，请重新核对 '+item.target)
  }
}

export function saveObservation(item,{owned,letters,level,shop,unit,outcome,execute,basePreview,amplifyPreview},dir=directory) {
  const via=outcome==='verified'&&level===null?'settlement':'gold_mod'
  const record={checked:new Date().toISOString(),via,owned,letters,level,shop,unit:shop ? unit : null}
  if(outcome==='inspect'&&execute===false&&owned>0&&item.category==='角色')
    record.preview=upgradePreview(level<5?basePreview:amplifyPreview,level,owned)
  snapshot(record)
  saveRecord(pathFor(item,dir),record,dir)
  return record.checked
}

function saveRecord(file,record,dir){
  mkdirSync(dir,{recursive:true,mode:0o700})
  const temp=file+'.'+randomUUID()+'.tmp'
  try {
    writeFileSync(temp,JSON.stringify(record)+'\n',{flag:'wx',mode:0o600,flush:true})
    renameSync(temp,file)
  } finally {rmSync(temp,{force:true})}
}

export function materialInventory(dir=directory){
  try{return JSON.parse(readFileSync(join(dir,'突破材料.json'),'utf8'))}
  catch(e){if(e.code==='ENOENT')return {};throw e}
}

// Only the normalized commission options supply the name, element and slot.
// Offline catalogue readers do not need the browser controller.
export function recordMaterial(info,options,dir=directory,now=Date.now()){
  const {mode,element,material,need,slot}=options
  if(!['调停','角色突破'].includes(mode)||!Number.isInteger(slot)||slot<0||
     typeof material!=='string'||!/^[\p{Script=Han}《》·]{2,22}$/u.test(material)||
     !Number.isSafeInteger(need)||need<1||info?.name!==material||info.need!==need||info.element!==element||
     ![info.before,info.owned,info.gained].every(n=>Number.isSafeInteger(n)&&n>=0)||
     info.owned-info.before!==info.gained||info.enough!==(info.owned>=need))
    throw Error('突破材料回执与目标不符')
  const rows=materialInventory(dir)
  rows[material]={owned:info.owned,checked:new Date(now).toISOString(),
    source:'普通委托 → '+(mode==='调停'?'调停 VII':'探险 VII '+element+'属性')+' → 委托报酬 → 持有数'}
  saveRecord(join(dir,'突破材料.json'),rows,dir)
}

export function recordBalance(info,dir=directory){
  if(!info?.shop||info.unit!==10||info.pendingPurchase||info.pendingLetter||info.pendingUpgrade||info.pendingRefill||
    !Number.isSafeInteger(info.balance)||info.balance<0)return
  saveRecord(join(dir,'线索.json'),{clues:info.balance,cluesChecked:new Date().toISOString()},dir)
}

export function applyBalance(state,dir=directory){
  let data
  try {data=JSON.parse(readFileSync(join(dir,'线索.json'),'utf8'))}
  catch(e){if(e.code==='ENOENT')return state;throw e}
  if(!Number.isSafeInteger(data.clues)||data.clues<0||!Number.isFinite(Date.parse(data.cluesChecked)))throw Error('线索记录无效')
  if(!(Date.parse(state.cluesChecked??state.checked)>=Date.parse(data.cluesChecked)))
    Object.assign(state,{clues:data.clues,cluesChecked:data.cluesChecked})
  return state
}

// This snapshot is for the human-readable plan only. Never authorize a run from it.
export function recordRotations(character,rotations,selection,dir=directory,now=Date.now()){
  const validUntil=(Math.floor(now/3600000)+1)*3600000
  if(!character||selection?.validUntil!==validUntil||!rotations?.[selection.kind])return
  const prior=currentRotations(character,dir,now)
  const lists={},checkedByKind={}
  for(const kind of ['魔之楔','角色','武器']){
    const data=rotations[kind]
    if(!data&&prior?.lists?.[kind]){
      // A narrower run must not erase the other lists checked this hour.
      // Never carry them into an execution request or a new hour.
      lists[kind]=prior.lists[kind]
      checkedByKind[kind]=prior.checkedByKind?.[kind]??prior.checked
      continue
    }
    if(data?.validUntil!==validUntil||!Array.isArray(data.rows)||data.rows.length!==3)continue
    checkedByKind[kind]=new Date(now).toISOString()
    lists[kind]=data.rows.map(x=>typeof x==='string'&&/^[\p{Script=Han}]{2,6}(?:[/／]无尽)?$/u.test(x)?x:null)
  }
  if(!lists[selection.kind])return
  const {target,kind,action,wing}=selection
  const checkedWing=wing&&/^[\p{Script=Han}·]+$/u.test(wing.target)&&['驱离','扼守','探险'].includes(wing.mode)&&
    Number.isInteger(wing.level)&&wing.level>=-1&&wing.level<10&&[75,80].includes(wing.stageLevel)
    ?{target:wing.target,element:wing.element,level:wing.level,mode:wing.mode,stageLevel:wing.stageLevel,
      presetVerified:wing.presetVerified===true}:undefined
  saveRecord(join(dir,'轮换.json'),{character,checked:new Date(now).toISOString(),validUntil,
    lists,checkedByKind,selection:{target,kind,action},wing:checkedWing},dir)
}

export function currentRotations(character,dir=directory,now=Date.now()){
  let snapshot
  try{snapshot=JSON.parse(readFileSync(join(dir,'轮换.json'),'utf8'))}
  catch(e){if(e.code==='ENOENT')return;throw Error('轮换记录无效，请重新核对')}
  if(snapshot.character===character && snapshot.validUntil===(Math.floor(now/3600000)+1)*3600000 &&
    Date.parse(snapshot.checked)<=now)return snapshot
}

function letterKey(kind,target) {
  if(!['角色','武器'].includes(kind)||!/^[\p{Script=Han}·]{2,24}$/u.test(target))throw Error('密函目标无效')
  return {category:'密函',element:kind,target}
}
export function recordLetter(info,options,dir=directory) {
  if(!info||info.target!==options.target||info.kind!==options.kind||info.pendingLetter||info.pendingPurchase||info.pendingRefill||
    !['inspect','complete','verified','refilled'].includes(info.outcome)||info.unit!==10||!info.shop||
    ![info.owned,info.letters].every(n=>Number.isSafeInteger(n)&&n>=0))return
  const {kind,target,letters,owned,badge}=info
  const name=target.replaceAll('·','')
  if(info.reward!==(kind==='角色'?'思绪片段':'设计稿')+name)return
  const grade=badge?.startsWith(name)?['0','I','II','III','IV','V','VI','VII'].indexOf(badge.slice(name.length)):-1
  const record={kind,target,checked:new Date().toISOString(),letters,shop:true,unitClues:10,
    ...(kind==='角色'?{fragments:owned}:{blueprints:owned}),
    ...(grade>=0 ? kind==='角色'?{root:grade}:{owned:true,smelt:grade}:{})}
  const file=pathFor(letterKey(kind,target),dir)
  if(kind==='武器'){
    // Reading the first reward does not refresh the other component slots.
    let old
    try{old=JSON.parse(readFileSync(file,'utf8'))}catch(e){if(e.code!=='ENOENT')throw e}
    const parts={}
    if(old?.kind===kind&&old.target===target){
      for(const slot of [1,3,4]){
        const part=old.parts?.[slot]
        if(part?.slot===slot&&Number.isFinite(Date.parse(part.checked))&&
          Number.isSafeInteger(part.owned)&&part.owned>=0)parts[slot]=part
      }
    }
    const part=info.component
    if(part&&options.gap&&part.name===options.gap.name&&part.slot===options.gap.slot&&
      [1,3,4].includes(part.slot)&&Number.isSafeInteger(part.owned)&&part.owned>=options.gap.owned)
      parts[part.slot]={name:part.name,slot:part.slot,owned:part.owned,checked:record.checked}
    if(Object.keys(parts).length)record.parts=parts
  }
  saveRecord(file,record,dir)
  return record
}

// The badge can confirm that a weapon exists. A blank area cannot prove absence.
// Letter timestamps must never refresh the separate recipe or activation check.
export function applyLetter(state,kind,target,dir=directory) {
  const group=kind==='角色'?'characters':'weapons'
  const row=state[group]?.[target]??{}
  let data
  try {data=JSON.parse(readFileSync(pathFor(letterKey(kind,target),dir),'utf8'))}
  catch(e){if(e.code==='ENOENT')return;throw e}
  if(data.kind!==kind||data.target!==target||!Number.isFinite(Date.parse(data.checked)))throw Error('密函记录无效')
  if([row.checked??state.checked,row.letterChecked].some(t=>Date.parse(t)>=Date.parse(data.checked)))return
  const update={letters:data.letters,letterChecked:data.checked,shop:data.shop,unitClues:data.unitClues}
  if(kind==='角色') {
    const newerRoot=Date.parse(row.rootChecked)>=Date.parse(data.checked)
    if(!newerRoot&&data.root!=null)update.root=data.root
    if(row.owned===false&&row.acquisition?.material==='思绪片段·'+target&&Number.isSafeInteger(data.fragments)&&data.fragments>=0)
      update.acquisition={...row.acquisition,owned:data.fragments,checked:data.checked}
    if(!newerRoot&&row.materials)update.materials=row.materials.map(x=>
      x.name==='思绪片段·'+target ? {...x,owned:data.fragments} : x)
  } else {
    if(data.owned===true)Object.assign(update,{owned:true,smelt:data.smelt})
    update.blueprints=data.blueprints
    if(row.recipe&&Date.parse(row.recipeChecked)<Date.parse(data.checked))update.recipe=row.recipe.map(x=>{
      if(x.name==='设计稿·'+target||x.name==='设计稿:'+target)return {...x,owned:data.blueprints}
      const part=data.parts?.[x.slot]
      return part?.name===x.name&&part.slot===x.slot&&[1,3,4].includes(x.slot)&&
        Date.parse(part.checked)>Date.parse(row.recipeChecked)&&Number.isSafeInteger(part.owned)&&part.owned>=0
        ?{...x,owned:part.owned}:x
    })
  }
  state[group]={...state[group],[target]:{...row,...update}}
}

// Only a fresh quote for the same character with the exact fragment debit
// and a positive ownership signal can close an outstanding recollection.
export function recordUnlock(intent,info,job,now,file=fileURLToPath(new URL('../../data/graduation.local.json',import.meta.url)),roster){
  const {target,material,owned,need}=intent
  const name=target.replaceAll('·','')
  if(!Number.isSafeInteger(need)||need<1||!Number.isSafeInteger(owned)||owned<need||
    material!=='思绪片段·'+target||info?.target!==target||info.kind!=='角色'||
    info.outcome!=='inspect'||info.execute!==false||!info.shop||info.unit!==10||
    info.reward!=='思绪片段'+name||info.owned!==owned-need||
    !(info.badge===name+'0'||!info.badge&&roster?.target===target&&roster.ownedRole===true)||
    !Number.isSafeInteger(info.letters)||info.letters<0)return false
  const data=JSON.parse(readFileSync(file,'utf8'))
  const row=data.characters?.[target],a=row?.acquisition
  if(row?.lastUnlock?.job===job&&row.owned===true)return true
  if(row?.owned!==false||row.root!=null||a?.method!=='追忆'||a.material!==material||a.need!==need)
    throw Error('角色记录已变化，请核实追忆结果')
  const checked=new Date(now).toISOString()
  Object.assign(row,{owned:true,...(info.badge&&{root:0}),checked,letters:info.letters,letterChecked:checked,shop:true,unitClues:10,
    acquisition:{...a,owned:info.owned,checked},lastUnlock:{job,checked,material,used:need,remaining:info.owned}})
  delete row.nextRoot
  delete row.materials
  const tmp=file+'.'+randomUUID()+'.tmp'
  try{
    writeFileSync(tmp,JSON.stringify(data,null,2)+'\n',{mode:0o600,flag:'wx',flush:true})
    renameSync(tmp,file)
  }finally{rmSync(tmp,{force:true})}
  return true
}
