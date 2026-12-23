#!/usr/bin/env node
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {loadObservation,saveObservation} from './observations.mjs'
import {measuredRun} from './drop-rates.mjs'

// Read once per request so an existing MCP connection sees catalogue edits.
const read = name => JSON.parse(readFileSync(new URL(name,import.meta.url),'utf8'))
export const darkCatalog = () => read('dark.json')
// Preserve the original startup snapshot for scripts importing catalog directly.
export const catalog=darkCatalog()
const elements = ['暗','火','水','雷','风','光','通用']
const categories = [...new Set(read('data/mods.json').items.map(x=>x.category))]
const normalize = s => s.normalize('NFKC').toLowerCase().replace(/[·•・\s:]|(?<!\d)\.|\.(?!\d)/g,'')
const nameKey = s => normalize(s).replace(/^密函/,'')
const same = (a,b) => a.target===b.target && a.category===b.category && a.element===b.element
const key = (type,description,extra={}) => ({type,description,...extra})
const query = key('string','关键词，多个词用空格分隔，须同时命中',{minLength:1,maxLength:80})
const properties = {
  target:key('string','全名或短名，如炽灼·决断。同名时列出所有适用属性',{minLength:1,maxLength:64}),
  element:key('string','按适用类型筛选，通用表示卡片未标元素',{enum:elements}),
  category:key('string','装备类别',{enum:categories}),
  query,
  shopOnly:key('boolean','仅看已确认有商店入口的密函，未核实的也会被排除',{default:false}),
  includeInventory:key('boolean','附上本机上次核实的库存和日期，仅在问持有情况时传 true',{default:false}),
  offset:key('integer','跳过的结果条数',{minimum:0,default:0}),
  limit:key('integer','本页条数',{minimum:1,maximum:30,default:10})
}
const schema=properties=>({type:'object',properties,additionalProperties:false})
const annotations={readOnlyHint:true,openWorldHint:false}
export const lookupTools=[
  {name:'mod_info',description:'离线查金色魔之楔（MOD）的适用属性、图鉴 +5 数值、耐受值、效果及获取途径。可用 query 搜词条、效果和来源，按 element 或 category 筛选。不会开游戏或消费。',
    inputSchema:schema(properties),annotations},
  {name:'game_info',description:'离线查二重螺旋玩法、密函概率、强化、日常、挂机和账号偏好。传 query 关键词，留空列出主题。查采集方法和核对日期可用「数据来源」或「数据来源 库存」。',
    inputSchema:schema({query}),annotations}
]

function validate(args,fields) {
  if (!args || typeof args!=='object' || Array.isArray(args)) throw new Error('需要查询参数对象')
  for (const [k,v] of Object.entries(args)) {
    if (!Object.hasOwn(fields,k)) throw new Error('未知查询参数 '+k)
    const f=fields[k]
    const valid=f.type==='integer'
      ? Number.isSafeInteger(v) && v>=f.minimum && (f.maximum===undefined || v<=f.maximum)
      : typeof v===f.type && (!f.enum || f.enum.includes(v)) &&
        (f.type!=='string' || (!f.maxLength || v.length<=f.maxLength) && !!normalize(v))
    if (!valid) throw new Error('查询参数无效 '+k)
  }
}
function matcher(query='') {
  const terms=query.trim().split(/\s+/).map(normalize)
  return parts=>{
    const text=normalize(parts.join(' '))
    return terms.every(t=>text.includes(t))
  }
}

export function gameInfo(args={}) {
  validate(args,{query})
  const guide=read('data/guide.json')
  const run=measuredRun()
  if(run)guide.entries.push({title:'本机实测'+run.group+'魔之楔密函成品出金率',checked:run.checked,
    source:'本机云游戏单人结算、目标密函数、已完成次数与成品库存差值，data/drop-sample.local.json',
    method:'每轮只记最终取得的一项，逐批核对三种计数。满 100 封才用于同系列魔之楔估算，其他系列及角色和武器单独计算。',
    keywords:['概率','密函','出金','出货率','掉率','爆率','样本','毕业','实测','MOD','统计'],
    facts:[run.description,run.hits?'成品出现于第 '+run.hitNumbers.join('、')+' 封。设计稿不计入成品。':'本次没有直接获得成品。设计稿不计入成品。',
      run.batches.map(b=>b.stage+' '+b.trials+' 封出 '+b.hits+' 件').join('，')+'。']})
  const shopTopic=guide.entries.find(x=>x.id==='dark-shop')
  if (shopTopic) {
    const {shop,noStore,checked}=darkCatalog()
    shopTopic.facts.unshift('商店清单的整批核对日为 '+checked+'。已记录 '+shop.length+
      ' 种可兑换密函，另有 '+noStore.length+' 种未见商店入口。具体价格和单条核对日见 dark_catalog。')
  }
  const term=args.query?.trim()??''
  const routes=term.startsWith('数据来源')
  const matches=matcher(routes ? term.slice(4) : term)
  const items=guide.entries.filter(e=>matches([e.title,e.source,e.method,...e.keywords,...e.facts]))
    .map(({title,checked=guide.checked,source,method,facts})=>({title,checked,source,
      ...(term && {method}),...(term && !routes && {facts})}))
  return {checked:guide.checked,live:false,total:items.length,items,
    ...(routes && {instructions:fileURLToPath(new URL('docs/data-sources.md',import.meta.url))}),
    ...(!items.length && {note:'本地资料未收录匹配内容，可换更短的关键词。'})}
}

function privateArchive(file) {
  try {return read(file)}
  catch (e) {
    if (e.code==='ENOENT') return null
    throw new Error('库存快照读取失败，请先核实本机数据')
  }
}

function inventoryArchive() {
  return {archive:privateArchive('data/inventory.local.json'),snapshot:privateArchive('data/dark.local.json')}
}

// Dates without a time refer to the start of the stated day in China.
const time=value=>Date.parse(value.length===10 ? value+'T00:00:00+08:00' : value)
const newer=(a,b)=>!b || time(a.checked)>=time(b.checked)
function details(item,{edition,catalog,darkOffers,archive,snapshot,includeInventory}) {
  const observed=loadObservation(item)
  const dark=item.category==='角色' && item.element===catalog.element
  const offer=dark && darkOffers.get(item.target)
  let shop=null
  if (offer) shop={checked:offer.checked??catalog.checked,source:offer.source??catalog.source,
    seen:true,unitClues:offer.cost??catalog.cost}
  else if (dark && catalog.noStore.includes(item.target))
    shop={checked:catalog.noStoreChecked?.[item.target]??catalog.checked,
      source:'委托密函 → 魔之楔 → 获取途径，未见商店入口',seen:false,unitClues:null}
  if (observed && newer(observed.shop,shop)) shop=observed.shop
  if (offer) shop={...shop,number:offer.number}
  const row={checked:edition.checked,...item,shop}
  if (includeInventory) {
    const initial=archive?.items.find(x=>same(x,item))
    let inventory=initial ? {checked:initial.checked??archive.checked,source:initial.source??archive.source,
      owned:initial.owned,letters:initial.letters??null,highestLevel:initial.highestLevel??null,
      craftable:initial.craftable??null} : null
    // A price check and an inventory inspection can happen on different dates.
    const saved=dark && snapshot?.element===item.element && snapshot.shop.find(x=>x.target===item.target)
    if (saved && saved.copies!=null) {
      const stock={checked:saved.inventoryChecked??snapshot.checked,source:snapshot.source,
        owned:saved.copies,letters:saved.letters??null,highestLevel:saved.highestLevel??null}
      if (newer(stock,inventory)) {
        if (stock.checked===inventory?.checked && inventory.craftable!=null) {
          stock.craftable=inventory.craftable
          stock.craftableSource=inventory.source
        }
        inventory=stock
      }
    }
    if (observed && newer(observed.inventory,inventory)) inventory=observed.inventory
    row.inventory=inventory
  }
  return row
}

// The public catalogue keeps its fixed ordering and prices.
// Join the latest private stock only for an explicit account inventory request.
export function darkInventory(state) {
  const catalog=darkCatalog()
  const darkOffers=new Map(catalog.shop.map(x=>[x.target,x]))
  const {items,...edition}=read('data/mods.json')
  const context={edition,catalog,darkOffers,...inventoryArchive(),includeInventory:true}
  for(const item of items){
    if(item.category!=='角色'||item.element!==catalog.element||!darkOffers.has(item.target))continue
    const {inventory}=details(item,context)
    if(inventory)Object.assign(darkOffers.get(item.target),{copies:inventory.owned,letters:inventory.letters,
      highestLevel:inventory.highestLevel,inventoryChecked:inventory.checked})
  }
  const {snapshot}=context
  if(Number.isSafeInteger(snapshot?.clues)&&snapshot.clues>=0)
    Object.assign(catalog,{clues:snapshot.clues,cluesChecked:snapshot.cluesChecked??snapshot.checked})
  if(Number.isSafeInteger(state.clues)&&state.clues>=0&&state.cluesChecked&&
      (!catalog.cluesChecked||time(state.cluesChecked)>time(catalog.cluesChecked)))
    Object.assign(catalog,{clues:state.clues,cluesChecked:state.cluesChecked})
  return catalog
}

export function modInfo(args={}) {
  validate(args,properties)
  const {items,...edition}=read('data/mods.json')
  const catalog=darkCatalog()
  const darkOffers=new Map(catalog.shop.map(x=>[x.target,x]))
  const {target='',element,category,query,shopOnly,includeInventory,offset=0,limit=10}=args
  const name=nameKey(target), matches=matcher(query)
  if (target && !name) throw new Error('请输入魔之楔名称')
  let found=items.filter(x=>(!element || x.element===element) && (!category || x.category===category) &&
    nameKey(x.target).includes(name) && matches([x.target,x.category,x.element+'属性',x.tendencyIcon,...x.stats,x.effect,...x.sources]))
  const exact=found.filter(x=>nameKey(x.target)===name)
  if (exact.length) found=exact
  const context={edition,catalog,darkOffers,includeInventory,...(includeInventory && inventoryArchive())}
  if (shopOnly) {
    found=found.filter(x=>details(x,context).shop?.seen)
    if (element===catalog.element) {
      const order=x=>darkOffers.get(x.target)?.number??Infinity
      found.sort((a,b)=>order(a)-order(b))
    }
  }
  const page=found.slice(offset,offset+limit).map(x=>details(x,context))
  return {...edition,live:false,total:found.length,offset,nextOffset:found.length>offset+limit ? offset+limit : null,
    ambiguous:!!name && found.length>1,items:page,
    ...(!found.length && {note:'本次金色图鉴或筛选范围内无匹配，不能据此判断游戏中不存在。'})}
}

// Attach a reference only after the game run. The action planner never reads the archive.
export function annotateInspection(result,options,dir) {
  const m=result.mod
  if (!result.ok || !m || !['inspect','complete','verified','refilled','farmed'].includes(m.outcome) ||
      m.pendingUpgrade || m.pendingPurchase || m.pendingLetter || m.pendingRefill || !m.target ||
      nameKey(options.target)!==nameKey(m.target) || options.element && options.element!==m.element) return
  const {items,...edition}=read('data/mods.json')
  const matches=items.filter(x=>nameKey(x.target)===nameKey(m.target) && x.element===(m.element||'通用') &&
    (!m.category || m.category===x.category))
  if (matches.length!==1 || !m.element && !m.category) return
  const item=matches[0]
  m.reference={...edition,...item}
  m.recordedAt=saveObservation(item,m,dir)
}

function cli([tool,...args]) {
  if (tool!=='mod' && tool!=='guide') {
    console.log('node lookup.mjs mod [名称] [属性]\nnode lookup.mjs mod \'{"element":"暗","query":"技能威力"}\'\nnode lookup.mjs guide [关键词]')
    if (tool && !['-h','--help'].includes(tool)) process.exitCode=1
    return
  }
  let result
  if (tool==='guide') result=gameInfo(args.length ? {query:args.join(' ')} : {})
  else if (args[0]?.startsWith('{') && args.length===1) result=modInfo(JSON.parse(args[0]))
  else {
    const element=elements.includes(args.at(-1)) ? args.pop() : undefined
    if (args.length>1) throw new Error('请传名称和可选的属性，或单个 JSON 参数对象')
    result=modInfo({...(args.length && {target:args[0]}),...(element && {element})})
  }
  console.log(JSON.stringify(result,null,2))
}
if (import.meta.main) {
  try {cli(process.argv.slice(2))}
  catch (e) {console.error(e.message); process.exitCode=1}
}
