#!/usr/bin/env node
// Offline validation only. Shop and price observations stay on the user's machine.
import {readFileSync} from 'node:fs'
import {strict as assert} from 'node:assert'

const local=file=>new URL(file,import.meta.url)
const read=file=>JSON.parse(readFileSync(local(file),'utf8'))
function optional(file) {
  try {return read(file)}
  catch (e) {if (e.code!=='ENOENT') throw e}
}
export function readData() {
  return {mods:read('data/mods.json'),guide:read('data/guide.json'),builds:read('data/builds.json'),
    inventory:optional('data/inventory.local.json')}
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
function stock(row) {
  const n=row.owned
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

export function validateData({mods,guide,inventory,builds}) {
  for (const [file,data] of Object.entries({mods,guide,inventory})) {
    if (file==='inventory' && data===undefined) continue
    date(data.checked,file)
    if (file!=='guide') assert.ok(text(data.source),file+' 缺少采集来源')
  }
  assert.ok(mods.rarity==='金色' && mods.previewLevel===5 && text(mods.method) && mods.items.length,
    '请核对图鉴品质、预览等级和采集方法')
  const keys=new Set()
  for (const r of mods.items) {
    const label=key(r)
    checkRow(r,mods,label)
    assert.ok(text(r.target) && text(r.category) && ['暗','水','雷','火','风','光','通用'].includes(r.element),label+' 定位信息不全')
    assert.ok(!keys.has(label),'重复的图鉴条目 '+label)
    keys.add(label)
    assert.ok(count(r.capacity) && r.capacity>0 && text(r.tendencyIcon) && strings(r.stats) &&
      (r.stats.length || text(r.effect)) && strings(r.sources),label+' 的词条、效果或获取途径不完整')
    assert.ok(!['owned','letters','craftable','highestLevel','copies','clues','shop','unitClues'].some(k=>k in r),
      label+' 混入了账号库存或商店记录')
  }
  const seen=new Set()
  for (const r of inventory?.items??[]) {
    const label=key(r)
    assert.ok(keys.has(label) && !seen.has(label),'库存目标重复或未匹配图鉴 '+label)
    seen.add(label)
    checkRow(r,inventory,label)
    stock(r)
  }
  for (const e of guide.entries) {
    checkRow(e,guide,e.title)
    assert.ok(text(e.title) && text(e.method) && strings(e.keywords) && strings(e.facts) && e.facts.length,
      e.title+' 缺少采集方法、关键词或内容')
  }
  for (const id of ['probability','mod-shop'])
    assert.equal(guide.entries.filter(e=>e.id===id).length,1,'玩法条目重复或缺失 '+id)
  const rates=guide.entries.find(e=>e.id==='probability').goldRates
  for(const key of ['普通','海妖','角色','武器'])
    assert.ok(Number.isFinite(rates?.[key])&&rates[key]>0&&rates[key]<=1,key+'金色综合概率无效')
  if(builds)validateBuilds(builds,mods)
}

function run(mode) {
  // Accept the former build command for scripts that still call it.
  assert.ok(['check','build'].includes(mode),'请运行 node data.mjs check')
  const data=readData()
  validateData(data)
  console.log('校验通过，图鉴 '+data.mods.items.length+' 条，玩法 '+data.guide.entries.length+' 条。')
}
if (import.meta.main) {
  try {run(process.argv[2]??'check')}
  catch (e) {console.error(e.message); process.exitCode=1}
}
