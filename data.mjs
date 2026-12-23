#!/usr/bin/env node
// Offline only. Rebuild the public list from the reviewed data, never from account observations.
import {readFileSync,writeFileSync,renameSync,rmSync} from 'node:fs'
import {strict as assert} from 'node:assert'

const local=file=>new URL(file,import.meta.url)
const read=file=>JSON.parse(readFileSync(local(file),'utf8'))
function optional(file) {
  try {return read(file)}
  catch (e) {if (e.code!=='ENOENT') throw e}
}
export function readData() {
  return {mods:read('data/mods.json'),guide:read('data/guide.json'),dark:read('dark.json'),builds:read('data/builds.json'),
    inventory:optional('data/inventory.local.json'),snapshot:optional('data/dark.local.json')}
}

const text=s=>typeof s==='string' && s.trim().length>0
const strings=a=>Array.isArray(a) && a.every(text)
const count=n=>Number.isSafeInteger(n) && n>=0
const key=x=>[x.category,x.element,x.target].join('|')
function date(day,label) {
  assert.ok(/^\d{4}-\d\d-\d\d$/.test(day) && Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0,10)===day,label+' 的核对日期无效')
}
function checkRow(x,base,label) {
  date(x.checked??base.checked,label)
  assert.ok(text(x.source??base.source),label+' 缺少来源')
}
function stock(row,n) {
  assert.ok((n==null || count(n)) && (row.letters==null || count(row.letters)) &&
    (row.craftable==null || count(row.craftable)),row.target+' 的数量无效')
  if (row.highestLevel!=null) assert.ok(n>0 && count(row.highestLevel) && row.highestLevel<=10,
    row.target+' 的最高等级与持有数不符')
}

export function validateBuilds(builds,mods) {
  date(builds.checked,'毕业构筑')
  const aliases=new Set(),routed=new Set()
  for(const g of builds.guides) {
    for(const name of [g.character,...(g.aliases??[])]) {
      assert.ok(text(name)&&!aliases.has(name),'角色名或简称冲突 '+name)
      aliases.add(name)
    }
    date(g.updated,g.character)
    assert.ok(/^https:\/\/dnabbs\.yingxiong\.com\/pc\/detail\/\d+$/.test(g.source) &&
      /^https:\/\/herobox-img\.yingxiong\.com\/post\/\d+\.jpe?g$/.test(g.image) &&
      /^[\da-f]{64}$/.test(g.sha256)&&text(g.method)&&text(g.version),'构筑来源不完整 '+g.character)
    assert.ok(g.slots['角色']?.length===9 && g.weapons.length && g.skills?.length===3,'配卡、技能或武器缺失')
    for(const [category,slots] of Object.entries(g.slots)) {
      const used=new Map()
      for(const slot of slots) {
        const name=typeof slot==='string'?slot:slot.name
        const repeated=typeof slot==='object'&&slot.repeatedSlot===true
        assert.ok(text(name)&&(!used.has(name)||(repeated&&used.get(name))),'重名或缺失的槽位 '+name)
        used.set(name,repeated)
        if(slot.rarity&&slot.rarity!=='金'){
          assert.ok(['蓝','紫'].includes(slot.rarity)&&slot.goal===5,'低阶目标不符 '+name)
          continue
        }
        for(const value of [name,...(slot.alternatives??[])])
          assert.equal(mods.items.filter(m=>m.category===category&&m.target===value&&[g.element,'通用'].includes(m.element)).length,1,
            '构筑未匹配唯一金色图鉴条目 '+value)
      }
    }
  }
  for(const r of builds.routes){
    assert.ok(text(r.source)&&Number.isFinite(Date.parse(r.from))&&/\+08:00$/.test(r.from),'商店生效时间或出处缺失')
    for(const name of [...r.shop,...Object.keys(r.excluded??{})]){
      assert.ok(text(name)&&!routed.has(name),'轮换规则冲突 '+name)
      routed.add(name)
    }
  }
}

export function validateData({mods,guide,dark,inventory,snapshot,builds}) {
  for (const [file,data] of Object.entries({mods,guide,dark,inventory})) {
    if (file==='inventory' && data===undefined) continue
    date(data.checked,file)
    if (file!=='guide') assert.ok(text(data.source),file+' 缺少采集来源')
  }
  assert.ok(mods.rarity==='金色' && mods.previewLevel===5 && text(mods.method) && mods.items.length,
    '请核对图鉴品质、预览等级和采集方法')
  const keys=new Set(), names=new Set()
  for (const r of mods.items) {
    const label=key(r)
    checkRow(r,mods,label)
    assert.ok(text(r.target) && text(r.category) && ['暗','水','雷','火','风','光','通用'].includes(r.element),label+' 定位信息不全')
    assert.ok(!keys.has(label),'重复的图鉴条目 '+label)
    keys.add(label)
    if (r.category==='角色' && r.element===dark.element) names.add(r.target)
    assert.ok(count(r.capacity) && r.capacity>0 && text(r.tendencyIcon) && strings(r.stats) &&
      (r.stats.length || text(r.effect)) && strings(r.sources),label+' 的词条、效果或获取途径不完整')
    assert.ok(!['owned','letters','craftable','highestLevel','copies','clues'].some(k=>k in r),
      label+' 混入了账号库存')
  }
  const seen=new Set()
  for (const r of inventory?.items??[]) {
    const label=key(r)
    assert.ok(keys.has(label) && !seen.has(label),'库存目标重复或未匹配图鉴 '+label)
    seen.add(label)
    checkRow(r,inventory,label)
    stock(r,r.owned)
  }
  assert.ok(dark.element==='暗' && count(dark.cost) && dark.cost>0 && text(dark.method),'请检查暗属性商店资料')
  const privateFields=['clues','cluesChecked','inventoryChecked','copies','letters','highestLevel','owned','craftable']
  for(const row of [dark,...dark.shop])
    assert.ok(!privateFields.some(key=>key in row),'暗属性商店清单混入了账号库存或余额，请移到 data/dark.local.json')
  if(snapshot) {
    date(snapshot.checked,'暗属性库存')
    assert.ok(snapshot.element===dark.element && text(snapshot.source) && Array.isArray(snapshot.shop),'请检查暗属性库存快照')
    assert.ok(snapshot.clues==null || count(snapshot.clues),'线索余额无效')
    const targets=new Set()
    for(const r of snapshot.shop) {
      assert.ok(names.has(r.target) && !targets.has(r.target),'暗属性库存重复或未匹配图鉴 '+r.target)
      targets.add(r.target)
      date(r.inventoryChecked??snapshot.checked,r.target+' 的库存')
      stock(r,r.copies)
    }
  }
  const numbers=new Set()
  for (const r of dark.shop) {
    assert.ok(names.delete(r.target),'商店目标重复或未匹配暗属性图鉴 '+r.target)
    assert.ok(count(r.number) && r.number>0 && !numbers.has(r.number),'清单编号重复或缺失 '+r.target)
    numbers.add(r.number)
    checkRow(r,dark,r.target)
    assert.ok(count(r.cost??dark.cost) && (r.cost??dark.cost)>0,r.target+' 的报价无效')
  }
  for (const target of dark.noStore) {
    assert.ok(names.delete(target),'未见商店清单有重复、冲突或未匹配的名称 '+target)
    date(dark.noStoreChecked?.[target]??dark.checked,target)
  }
  for (const target of Object.keys(dark.noStoreChecked??{}))
    assert.ok(dark.noStore.includes(target),'未见商店核对日期已无对应条目 '+target)
  for (const e of guide.entries) {
    checkRow(e,guide,e.title)
    assert.ok(text(e.title) && text(e.method) && strings(e.keywords) && strings(e.facts) && e.facts.length,
      e.title+' 缺少采集方法、关键词或内容')
  }
  for (const id of ['probability','dark-shop'])
    assert.equal(guide.entries.filter(e=>e.id===id).length,1,'玩法条目重复或缺失 '+id)
  const rates=guide.entries.find(e=>e.id==='probability').goldRates
  for(const key of ['普通','海妖','角色','武器'])
    assert.ok(Number.isFinite(rates?.[key])&&rates[key]>0&&rates[key]<=1,key+'金色综合概率无效')
  if(builds)validateBuilds(builds,mods)
}

const cell=s=>String(s).replaceAll('|','\\|').replaceAll('\n',' ')
export function renderDark({mods,dark,guide}) {
  const cards=mods.items.filter(x=>x.category==='角色' && x.element===dark.element)
  const byName=new Map(cards.map(x=>[x.target,x]))
  const line=(target,front=[],back=[])=>{
    const x=byName.get(target)
    const fields=[...front,target,x.capacity,x.stats.join('、')||'—',x.effect||'—',x.checked??mods.checked,...back]
    return '| '+fields.map(cell).join(' | ')+' |'
  }
  const offers=[...dark.shop].sort((a,b)=>a.number-b.number)
  const covered=new Set([...offers.map(x=>x.target),...dark.noStore])
  const pending=cards.filter(x=>!covered.has(x.target))
  const probability=guide.entries.find(x=>x.id==='probability')
  const link=(name,file)=>'['+name+'](../'+file+')'
  const lines=[
    '# 暗属性金色魔之楔','',
    '图鉴共 '+cards.length+' 种，数值均为 **+'+mods.previewLevel+' 预览**。趋向图标为近似转写。表中两种日期分别对应图鉴和商店。库存与本轮委托另查。','',
    '## '+offers.length+' 种已确认可兑换的密函','',
    '价格单位为每封所需的委托密函线索。编号固定，选定目标时可引用编号。','',
    '| 编号 | 魔之楔 | 耐受值 | +5 词条 | 效果或条件 | 图鉴核对日 | 线索 | 商店核对日 |',
    '| ---: | --- | ---: | --- | --- | --- | ---: | --- |',
    ...offers.map(x=>line(x.target,[x.number],[x.cost??dark.cost,x.checked??dark.checked])),'',
    probability.source+'（'+(probability.checked??guide.checked)+' 核对）','',...probability.facts,'',
    '## '+dark.noStore.length+' 种有密函记录、未见商店入口的魔之楔','',
    '| 魔之楔 | 耐受值 | +5 词条 | 效果或条件 | 图鉴核对日 | 商店核对日 |',
    '| --- | ---: | --- | --- | --- | --- |',
    ...dark.noStore.map(t=>line(t,[],[dark.noStoreChecked?.[t]??dark.checked])),''
  ]
  if (pending.length) lines.push('## 商店情况待核对','',...pending.map(x=>'- '+x.target),'')
  lines.push('本表由 '+link('金色图鉴','data/mods.json')+'、'+link('暗属性商店清单','dark.json')+' 和 '+
    link('玩法资料','data/guide.json')+' 生成。修改原始记录后按照'+link('数据来源与更新方法','docs/data-sources.md')+'重新生成。','')
  return lines.join('\n')
}

function run(mode) {
  assert.ok(['build','check'].includes(mode),'请运行 node data.mjs check 或 node data.mjs build')
  const data=readData()
  validateData(data)
  const file=local('docs/dark-mods.md')
  const next=renderDark(data)
  if (mode==='build') {
    const temp=local('docs/.dark-mods-'+process.pid+'.tmp')
    try {
      writeFileSync(temp,next,{flag:'wx'})
      renameSync(temp,file)
    } finally {rmSync(temp,{force:true})}
  } else {
    assert.ok(readFileSync(file,'utf8')===next,'暗属性清单与原数据不一致，请运行 node data.mjs build')
  }
  console.log('校验通过，图鉴 '+data.mods.items.length+' 条，玩法 '+data.guide.entries.length+
    ' 条，已核实商店 '+data.dark.shop.length+' 条，未见入口 '+data.dark.noStore.length+' 条。')
}
if (import.meta.main) {
  try {run(process.argv[2]??'check')}
  catch (e) {console.error(e.message); process.exitCode=1}
}
