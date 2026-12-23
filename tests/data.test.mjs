import test from 'node:test'
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {copyFileSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {tmpdir} from 'node:os'
import {readData,validateData} from '../src/catalog/data.mjs'
import {gameInfo} from '../src/catalog/lookup.mjs'

test('来源和方法支持按主题检索，查询入口指向现有的更新说明',()=>{
  const routes=gameInfo({query:'数据来源'})
  assert.ok(routes.items.length>=8)
  assert.ok(routes.items.every(x=>x.checked && x.source && x.method))
  assert.match(readFileSync(routes.instructions,'utf8'),/node cli\/data\.mjs check/)
  const info=gameInfo({query:'数据来源 最高等级'})
  assert.ok(info.items.some(x=>x.method.includes('highestLevel')))
  assert.ok(gameInfo({query:'怎么更新'}).items.some(x=>x.facts.join('').includes('node cli/data.mjs check')))
})

test('离线校验拒绝错误日期、无来源、重复图鉴和混入公开资料的库存或商店记录',()=>{
  validateData(readData())
  for (const [change,reason] of [
    [x=>x.mods.items[0].checked='2026-02-30',/日期/],
    [x=>x.guide.entries[0].method='',/采集方法/],
    [x=>x.guide.entries.find(row=>row.id==='probability').goldRates.普通=4,/概率/],
    [x=>x.mods.items[0].source='',/来源/],
    [x=>x.mods.items.push({...x.mods.items[0]}),/重复/],
    [x=>x.mods.items[0].letters=0,/库存/],
    [x=>x.mods.items[0].shop={seen:true},/商店/],
    [x=>x.mods.items[0].unitClues=10,/商店/],
    [x=>x.inventory={checked:x.mods.checked,source:'示例',items:[{...x.mods.items[0],owned:0,highestLevel:5}]},/最高等级/]
  ]) {
    const data=readData()
    change(data)
    assert.throws(()=>validateData(data),reason)
  }
})

test('六属性按目标独立缓存，离线查询区分未核实、未见入口和有报价，跨进程可复用',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'dna-source-test-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  mkdirSync(join(dir,'data'))
  const save=(name,value)=>writeFileSync(join(dir,name),JSON.stringify(value))
  for (const name of ['cli/lookup.mjs','src/catalog/lookup.mjs','src/runtime/observations.mjs','src/catalog/drop-rates.mjs']) {
    mkdirSync(join(dir,dirname(name)),{recursive:true})
    copyFileSync(new URL('../'+name,import.meta.url),join(dir,name))
  }
  const key={category:'角色',target:'示例'}
  const checked='2026-01-01'
  const elements=['水','火','风','雷','光','暗']
  const atlas={checked,source:'图鉴',items:elements.map(element=>({...key,element,stats:['攻击+1%'],sources:['密函']}))}
  const inventory={checked,source:'铸造行',items:[{...key,element:'暗',owned:3,craftable:6}]}
  const guide={checked,entries:[{title:'概率',source:'游戏弹窗',method:'按行读取',facts:['测试值'],keywords:[]}]}
  save('data/mods.json',atlas)
  save('data/guide.json',guide)
  const url=pathToFileURL(join(dir,'src/catalog/lookup.mjs'))
  const api=await import(url)
  const row=element=>api.modInfo({...key,element,includeInventory:true}).items[0]
  const offers={shopOnly:true,limit:2}
  assert.equal(api.modInfo(offers).total,0)
  for(const e of elements){
    assert.equal(row(e).inventory,null)
    assert.equal(row(e).shop,null)
  }
  save('data/inventory.local.json',inventory)
  assert.equal(row('暗').inventory.craftable,6)
  assert.equal(row('暗').shop,null)
  const inspect=(element,shop,letters)=>{
    const options={...key,element,execute:false}
    const mod={...options,shop,unit:shop?10:null,owned:0,level:-1,letters,outcome:'inspect'}
    api.annotateInspection({ok:true,mod},options)
    return mod.recordedAt
  }
  const observed=inspect('暗',true,4)
  assert.equal(row('光').shop,null)
  assert.equal(row('暗').inventory.craftable,undefined)
  assert.equal(row('暗').shop.checked,observed)
  assert.equal(row('暗').shop.unitClues,10)
  assert.equal(row('暗').inventory.letters,4)
  assert.equal(row('暗').checked,checked)
  for(const [i,e] of elements.slice(0,-1).entries())inspect(e,e!=='光',i)
  assert.equal(row('光').shop.seen,false)
  assert.equal(row('光').shop.unitClues,null)
  assert.equal(row('光').inventory.letters,4)
  const page=api.modInfo(offers)
  assert.equal(page.total,5)
  assert.equal(page.nextOffset,2)
  assert.ok(page.items.every(x=>x.shop.seen&&!('inventory' in x)))
  assert.deepEqual(api.modInfo({...offers,offset:page.nextOffset}).items.map(x=>x.element),['风','雷'])
  assert.deepEqual(api.modInfo({...offers,offset:4}).items.map(x=>x.element),['暗'])
  inspect('光',true,7)
  inspect('暗',false,0)
  assert.equal(api.modInfo({...offers,element:'暗'}).total,0)
  assert.equal(row('光').inventory.letters,7)
  assert.equal(row('暗').inventory.letters,0)
  const saved=spawnSync(process.execPath,[join(dir,'cli/lookup.mjs'),'mod',JSON.stringify({...key,element:'光',shopOnly:true})],
    {encoding:'utf8',timeout:5000})
  assert.equal(saved.status,0,saved.stderr)
  assert.equal(JSON.parse(saved.stdout).items[0].shop.unitClues,10)
  Object.assign(atlas.items.at(-1),{checked:'2026-03-03',stats:['攻击+2%']})
  Object.assign(guide.entries[0],{checked:'2026-03-04',facts:['更新值']})
  save('data/mods.json',atlas)
  save('data/guide.json',guide)
  assert.deepEqual(row('暗').stats,['攻击+2%'])
  assert.equal(row('暗').checked,'2026-03-03')
  assert.equal(row('暗').shop.seen,false)
  assert.equal(api.gameInfo({query:'更新值'}).items[0].checked,'2026-03-04')
})
