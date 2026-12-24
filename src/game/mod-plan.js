// Shared between the local MCP process and the cloud game's browser tab.
const allowed = ['驱离','扼守','探险']
const elements = ['暗','火','水','雷','风','光']
const cleanLabel = text => String(text).normalize('NFKC').replace(/[·•・.\s:]/g,'')
const cleanName = text => cleanLabel(text).replace(/^密函/,'')
const exactName = (a,b) => !!a && !!b && cleanName(a) === cleanName(b)
function need(condition,message) {
  if (!condition) throw new Error(message)
}
function skippedModes(input){
  return Object.fromEntries(['skipExploreUntil','skipDriveUntil','skipGuardUntil']
    .filter(key=>Number.isSafeInteger(input[key])).map(key=>[key,input[key]]))
}
function modOptions(input) {
  const {target,element,execute=false,maxClues=0,maxRounds=1,stockOnly=false,firstCopy=false,onlyMode,
    upgradeOnly,refill=!stockOnly&&!onlyMode&&!firstCopy&&!upgradeOnly}=input
  if(upgradeOnly!==undefined)need(execute===true && elements.includes(element) && !input.kind &&
    !stockOnly && !firstCopy && !onlyMode && !refill && !input.cluesOnly && !maxClues &&
    [upgradeOnly?.material,upgradeOnly?.coins,upgradeOnly?.ampMaterial??0,upgradeOnly?.ampCoins??0].every(v=>Number.isSafeInteger(v)&&v>=0),
    '只升级需要明确属性及两项资源上限，不能同时刷本或购买')
  need(typeof firstCopy==='boolean' && (!firstCopy || !input.kind),'首件模式只支持魔之楔')
  need(typeof stockOnly==='boolean' && (onlyMode===undefined || allowed.includes(onlyMode)),'库存模式或指定玩法无效')
  need(!stockOnly || maxClues===0 && !refill,'只刷库存密函不得购买或补线索')
  need(!onlyMode || !refill,'指定密函玩法时不补刷其他委托')
  need(typeof target === 'string' && /^[\p{Script=Han}·]{2,24}$/u.test(target), '需要完整魔之楔名称')
  need(!element || elements.includes(element), '属性无效')
  need(typeof execute === 'boolean' && typeof refill === 'boolean', '执行开关无效')
  need(Number.isSafeInteger(maxClues) && maxClues >= 0 && maxClues <= 9990 && maxClues%10 === 0,
    '线索预算须为 0 至 9990 之间的 10 的倍数')
  need(Number.isInteger(maxRounds) && maxRounds >= 1 && maxRounds <= 100,
    '本次上限为 1 到 100 场，含首场')
  need(execute || maxClues === 0, '只读模式不接受消费预算')
  need(input.previewBase===undefined || input.previewBase===false ||
    (input.previewBase===true && !execute && elements.includes(element)),'基础升级预览仅限指定属性的只读查询')
  need(input.previewAmplify===undefined || input.previewAmplify===false ||
    (input.previewAmplify===true&&!execute&&elements.includes(element)&&!input.previewBase&&!input.previewSelection),
    '增幅预览仅限单独指定属性的只读查询')
  need(input.previewSelection===undefined || input.previewSelection===false ||
    (input.previewSelection===true && !execute && elements.includes(element) && !maxClues),'选函预览仅限指定属性的只读查询')
  return {mode:'mod',target,element:element || '',execute,maxClues,maxRounds,refill,
    ...(input.previewBase&&{previewBase:true}),
    ...(input.previewAmplify&&{previewAmplify:true}),
    ...(input.previewSelection&&{previewSelection:true}),
    ...(upgradeOnly&&{upgradeOnly:{material:upgradeOnly.material,coins:upgradeOnly.coins,
      ampMaterial:upgradeOnly.ampMaterial??0,ampCoins:upgradeOnly.ampCoins??0}}),
    ...skippedModes(input),
    ...(input.cluesOnly===true&&{cluesOnly:true}),
    ...(stockOnly&&{stockOnly}),...(firstCopy&&{firstCopy}),...(onlyMode&&{onlyMode}),
    waves:maxRounds,minutes:upgradeOnly ? 25 : execute ? 8 + maxRounds*6 : 5}
}

function pickStage(rows,onlyMode,options={}) {
  const names = rows.map(s => s.replace(/\s/g,'').replace(/[/／]无尽$/,''))
  for (const mode of allowed) {
    if (onlyMode && mode!==onlyMode) continue
    if (mode==='探险' && options.skipExploreUntil===nextRotation()) continue
    if (mode==='驱离' && options.skipDriveUntil===nextRotation()) continue
    if (mode==='扼守' && options.skipGuardUntil===nextRotation()) continue
    const index = names.indexOf(mode)
    if (index !== -1) return {mode,index}
  }
  return null
}

// The three lists refresh independently on the hour (UTC+8).
const nextRotation = () => (Math.floor(Date.now()/3600000)+1)*3600000
const currentRotation = info => info.validUntil===nextRotation()
class RotationExpired extends Error {
  constructor(){super('已跨整点，重新检查密函轮换')}
}
function requireRotation(info,options) {
  if (!currentRotation(info) || options?.rotationUntil && options.rotationUntil !== nextRotation())
    throw new RotationExpired()
}
const completeRows = rows => Array.isArray(rows) && rows.length===3 &&
  rows.every(v=>typeof v==='string' && /^[\p{Script=Han}]{2,6}(?:[/／]无尽)?$/u.test(v.trim()))
function chooseRoute(routes,rotations) {
  let missing=false
  for (const [index,route] of routes.entries()) {
    const list=rotations[route.kind??'魔之楔']
    need(list && currentRotation(list),'已跨整点，重新检查三类密函')
    if (pickStage(list.rows,route.onlyMode,route)) return {index,action:'letter'}
    if (!completeRows(list.rows)) missing=true
  }
  need(!missing,'有密函委托未读清，不能判定本小时无可刷玩法')
  return {index:0,action:routes[0].refill?'wing':'rotation'}
}

// At rollover keep the active target first. A single-target request never
// receives a candidate from a different plan or a newly inferred budget.
function renewRoute(routes,rotations,active) {
  const order=[active,...routes.map((_,i)=>i).filter(i=>i!==active)]
  const pick=chooseRoute(order.map(i=>routes[i]),rotations)
  return {...pick,index:order[pick.index]}
}

function assetOptions(input) {
  const {kind,target,gap,execute=false,maxClues=0,maxRounds=1,root,refill=false,acquiring=false}=input
  need(['角色','武器'].includes(kind),'密函类型无效')
  const {stockOnly,onlyMode}=modOptions({...input,refill,previewSelection:false})
  need(input.previewSelection===undefined||typeof input.previewSelection==='boolean'&&
    (!input.previewSelection||!execute&&maxRounds===1),'选函预览仅允许只读单场')
  if(execute||input.previewSelection) {
    need(gap && Number.isSafeInteger(gap.owned) && gap.owned>=0 &&
      Number.isSafeInteger(gap.need) && gap.need>gap.owned,'没有已核对的缺口')
    if(kind==='角色')need(gap.name==='思绪片段·'+target && (acquiring===true&&root==null&&maxRounds===1 || acquiring===false&&Number.isInteger(root)&&root>=0&&root<7),'碎片或溯源不符')
    else need(gap.name==='设计稿·'+target || gap.name==='设计稿:'+target ||
      (gap.name.startsWith(target+'的') && [1,3,4].includes(gap.slot)),'武器或部件栏不符')
  }
  return {mode:'asset',kind,target,execute,maxClues,maxRounds,root,gap,refill,acquiring,waves:maxRounds,minutes:execute?6+6*maxRounds:6,
    ...(input.previewSelection&&{previewSelection:true}),
    ...skippedModes(input),
    ...(input.cluesOnly===true&&{cluesOnly:true}),
    ...(stockOnly&&{stockOnly}),...(onlyMode&&{onlyMode})}
}

function assetAllowed(info,q,o,quantity=1) {
  return o.execute && info.shop===true && info.rounds===0 && !info.pendingLetter && !info.pendingPurchase &&
    info.stage && allowed.includes(info.stage.mode) && q.isClue===true && q.quantity===quantity && q.unit===10 &&
    Number.isSafeInteger(q.balance) && q.balance===info.balance && info.letters===q.letters &&
    (q.letters>0 ? quantity===1 : q.letters===0 && quantity>0 && quantity<=letterBatch(info,o,true)) &&
    exactName(q.target,o.target) && q.gold===true && q.identity===true &&
    q.reward===cleanLabel(o.gap.name) && q.count===o.gap.owned && q.count<o.gap.need
}

function decide(state,options) {
  if (state.level === 10) return 'complete'
  if (!options.execute) return 'inspect'
  if (options.firstCopy && state.owned>0) return 'farmed'
  if (state.rounds >= options.maxRounds) return 'limit'
  if (!state.stage) return options.refill && currentRotation(state) && completeRows(state.rows) &&
    !pickStage(state.rows,undefined,options) ? 'wing' : 'rotation'
  if(!options.kind&&!options.firstCopy&&!options.stockOnly&&state.shop&&
      (options.cluesOnly||options.maxRounds===100)&&!enoughCopies(state)){
    const missing=Math.min(options.maxRounds-state.rounds-state.letters,
      Math.floor((options.maxClues-state.spent)/10))
    if(missing>0&&options.refill&&state.balance<10*missing)return 'wing'
    if(missing>0&&letterBatch(state,options,true)>0)return 'buy'
  }
  if (state.letters > 0) return 'open'
  if (!state.shop) return 'unavailable'
  if (options.maxClues - state.spent < 10) return 'budget'
  if (state.balance < 10) return options.refill ? 'wing' : 'insufficient'
  return 'buy'
}

// Same growth table as copyGap in drop-rates.mjs. Inventory is a ceiling
// for farming. Actual material eligibility still requires a per-card check.
function missingCopies(info){
  return Math.max(0,1+[1,1,2,2,3].slice(Math.max(0,info.level-5)).reduce((n,v)=>n+v,0)-info.owned)
}
function enoughCopies(info){return missingCopies(info)===0}

// A MOD drop is random. Graduation checks the copy goal between batches.
// Guaranteed role and weapon components remain limited to the exact gap.
function letterBatch(info,o,buy=false){
  let count=o.maxRounds-info.rounds
  const batch=!o.kind&&!o.firstCopy&&!o.stockOnly&&(o.cluesOnly||o.maxRounds===100)
  if(o.firstCopy)count=Math.min(count,1)
  else if(o.kind)count=Math.min(count,o.gap.need-o.gap.owned)
  else if(batch){
    if(!Number.isInteger(info.level)||enoughCopies(info))return 0
  }
  else if(!o.stockOnly)count=Math.min(count,Number.isInteger(info.level)?missingCopies(info):1)
  if(buy){
    if(info.letters&&!batch||o.stockOnly)return 0
    count=Math.max(0,Math.min(count-info.letters,Math.floor(Math.min(o.maxClues-info.spent,info.balance)/10)))
  }else count=Math.min(count,info.letters)
  return count
}

function canConsume(candidate, target, element) {
  return elements.includes(element) && exactName(candidate.name,target) && candidate.element === element &&
    candidate.level === 0 && candidate.locked === false && candidate.equipped === false &&
    candidate.universal === false && candidate.gold === true
}

function validMaterials(info, needed, selected) {
  return Number.isInteger(info.level) && info.level>=5 && info.level<10 &&
    Number.isInteger(needed) && needed>0 && needed<=5 && info.owned>needed &&
    selected.length===needed && new Set(selected.map(m=>m.slot)).size===needed &&
    selected.every((m,i)=>Number.isInteger(m.slot) && m.slot>=0 && m.index===i &&
      canConsume(m,info.target,info.element))
}

function gearLevel(variants) {
  const text = readLabel(variants, t=>cleanLabel(t).match(/^\+(10|\d)\/5$/)?.[1])
  return text ? Number(text) : null
}

function materialCount(variants,left,right,shifted) {
  const text=readLabel(variants,t=>cleanLabel(t).match(/^(?:消耗素材)?\(([0-5]\/[1-5])\)-?$/)?.[1])
  // The slash and 1 can touch in the small counter. Never infer a missing
  // digit from the expected level or split a fused "01" string.
  const digit=v=>readLabel(v??[],t=>t.trim().match(/^[0-5]$/)?.[0],.87)
  const a=digit(left),normal=digit(right),alternate=digit(shifted)
  if(normal && alternate && normal!==alternate)return null
  const b=normal||alternate
  if(text && (a && a!==text[0] || b && b!==text[2]))return null
  if(!text && !(a && b && b!=='0'))return null
  const [selected,total]=(text?text.split('/'):[a,b]).map(Number)
  return selected <= total ? {selected,total} : null
}

function readLabel(variants, map = cleanLabel, threshold = 0.78) {
  const accepted = variants.filter(([v,s])=>v && s>=threshold).map(([v])=>map(v))
  const value = accepted.find(v => v && accepted.filter(u=>u===v).length >= 2)
  return value ?? ''
}
function numberLabel(variants) {
  const value = readLabel(variants,v=>cleanLabel(v).match(/^\d{1,8}$/)?.[0])
  return value ? Number(value) : null
}
function countLabel(variants) {
  const value = readLabel(variants,v=>cleanLabel(v).match(/^(?:魔之楔?)?持有数(\d+)$/)?.[1])
  return value ? Number(value) : null
}
function verifiedQuote(state,quote,options,quantity=1) {
  return options.execute && Number.isSafeInteger(state.letters) && state.letters>=0 && Number.isInteger(state.level) && state.level>=-1 &&
    !options.stockOnly && (!options.firstCopy || state.owned===0 && state.level===-1) &&
    (!options.onlyMode || state.stage?.mode===options.onlyMode) &&
    state.level<10 && (!options.element || options.element===state.element) && elements.includes(state.element) &&
    !state.pendingPurchase && !state.pendingUpgrade && !state.pendingLetter &&
    state.stage && allowed.includes(state.stage.mode) && state.rounds < options.maxRounds &&
    quote.isClue === true && quote.unit === 10 && quote.quantity === quantity && quote.letters === state.letters &&
    Number.isSafeInteger(quote.balance) && quote.balance >= 10 && quote.balance === state.balance &&
    quantity>0 && quantity<=letterBatch(state,options,true) && exactName(quote.target,options.target) &&
    quote.element === state.element && quote.gold === true && quote.owned === state.owned
}

function unlockOptions(input){
  const {target,element,material,need:amount,owned,execute}=input
  need(typeof target==='string'&&/^[\p{Script=Han}·]{2,16}$/u.test(target)&&elements.includes(element)&&
    material==='思绪片段·'+target&&Number.isSafeInteger(amount)&&amount>0&&
    Number.isSafeInteger(owned)&&owned>=0&&typeof execute==='boolean'&&(!execute||owned>=amount),
    '追忆目标或材料不符')
  return {mode:'unlock',target,element,material,need:amount,owned,execute,minutes:6,waves:0}
}
