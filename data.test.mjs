import test from 'node:test'
import assert from 'node:assert/strict'
import {copyFileSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {tmpdir} from 'node:os'
import {readData,renderDark,validateData} from './data.mjs'
import {gameInfo} from './lookup.mjs'

test('来源和方法支持按主题检索，查询入口指向现有的更新说明',()=>{
  const routes=gameInfo({query:'数据来源'})
  assert.ok(routes.items.length>=8)
  assert.ok(routes.items.every(x=>x.checked && x.source && x.method))
  assert.match(readFileSync(routes.instructions,'utf8'),/node data.mjs check/)
  const info=gameInfo({query:'数据来源 最高等级'})
  assert.ok(info.items.some(x=>x.method.includes('highestLevel')))
  assert.ok(gameInfo({query:'怎么更新'}).items.some(x=>x.facts.join('').includes('node data.mjs build')))
})

test('生成的暗属性清单可复现，更新报价或概率时无需改表格或手填总数',()=>{
  const data=readData()
  validateData(data)
  assert.equal(renderDark(data),readFileSync(new URL('docs/dark-mods.md',import.meta.url),'utf8'))
  data.dark.shop[0].cost=27
  data.dark.shop[0].checked='2027-02-01'
  data.guide.entries.find(x=>x.id==='probability').facts=['仅用于测试的概率说明']
  data.mods.items.push({...data.mods.items.find(x=>x.element==='暗'),target:'用于测试的新记录'})
  validateData(data)
  const doc=renderDark(data)
  assert.doesNotMatch(doc,/\]\(\//)
  assert.match(doc,/\| 27 \| 2027-02-01 \|/)
  assert.match(doc,/仅用于测试的概率说明/)
  assert.match(doc,/商店情况待核对[\s\S]*用于测试的新记录/)
  assert.ok(!doc.includes('highestLevel'))
})

test('拒绝错误日期、无来源、重复编号、混入账号数据和商店状态冲突',()=>{
  for (const [change,reason] of [
    [x=>x.mods.items[0].checked='2026-02-30',/日期/],
    [x=>x.guide.entries[0].method='',/采集方法/],
    [x=>x.guide.entries.find(row=>row.id==='probability').goldRates.普通=4,/概率/],
    [x=>x.mods.items[0].source='',/来源/],
    [x=>x.dark.shop[1].number=x.dark.shop[0].number,/编号/],
    [x=>x.mods.items[0].letters=0,/库存/],
    [x=>x.dark.shop[0].copies=0,/库存/],
    [x=>x.dark.clues=0,/余额/],
    [x=>x.snapshot={checked:x.dark.checked,source:'示例',element:'暗',
      shop:[{target:x.dark.shop[0].target,copies:0,highestLevel:5}]},/最高等级/],
    [x=>x.dark.noStore.push(x.dark.shop[0].target),/冲突/]
  ]) {
    const data=readData()
    change(data)
    assert.throws(()=>validateData(data),reason)
  }
})

test('同一进程读到单条修订，商店、库存、图鉴和玩法的日期相互独立',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'dna-source-test-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  mkdirSync(join(dir,'data'))
  const save=(name,value)=>writeFileSync(join(dir,name),JSON.stringify(value))
  for (const name of ['lookup.mjs','observations.mjs','drop-rates.mjs']) copyFileSync(new URL(name,import.meta.url),join(dir,name))
  const key={category:'角色',element:'暗',target:'示例'}
  const checked='2026-01-01'
  const atlas={checked,source:'图鉴',items:[{...key,stats:['攻击+1%'],sources:['铸造']}]}
  const shop={checked,element:'暗',source:'密函',cost:10,noStore:[],shop:[{number:8,target:key.target}]}
  const snapshot={checked,element:'暗',source:'密函',clues:20,
    shop:[{target:key.target,copies:3,letters:4,highestLevel:0}]}
  const inventory={checked,source:'铸造行',items:[{...key,owned:3,craftable:6}]}
  const guide={checked,entries:[{title:'概率',source:'游戏弹窗',method:'按行读取',facts:['测试值'],keywords:[]}]}
  save('data/mods.json',atlas)
  save('data/guide.json',guide)
  save('dark.json',shop)
  const api=await import(pathToFileURL(join(dir,'lookup.mjs')))
  const row=()=>api.modInfo({...key,includeInventory:true}).items[0]
  assert.equal(row().inventory,null)
  assert.deepEqual(api.darkInventory({}),shop)
  save('data/inventory.local.json',inventory)
  save('data/dark.local.json',snapshot)
  assert.deepEqual(api.darkCatalog(),shop)
  assert.equal(api.darkInventory({}).clues,20)
  assert.equal(api.darkInventory({clues:0,cluesChecked:'2026-01-02'}).clues,0)
  assert.equal(row().shop.unitClues,10)
  assert.equal(row().inventory.craftableSource,'铸造行')
  Object.assign(shop.shop[0],{cost:12,checked:'2026-02-02'})
  save('dark.json',shop)
  const changed=row()
  assert.equal(changed.shop.unitClues,12)
  assert.equal(changed.shop.number,8)
  assert.equal(changed.shop.checked,'2026-02-02')
  assert.equal(changed.checked,checked)
  assert.equal(changed.inventory.checked,checked)
  assert.equal(changed.inventory.letters,4)
  Object.assign(atlas.items[0],{checked:'2026-03-03',stats:['攻击+2%']})
  Object.assign(guide.entries[0],{checked:'2026-03-04',facts:['更新值']})
  Object.assign(snapshot.shop[0],{inventoryChecked:'2026-03-05',letters:1})
  save('data/mods.json',atlas)
  save('data/guide.json',guide)
  save('data/dark.local.json',snapshot)
  const latest=row()
  assert.equal(latest.checked,'2026-03-03')
  assert.deepEqual(latest.stats,['攻击+2%'])
  assert.equal(latest.inventory.checked,'2026-03-05')
  assert.equal(latest.inventory.letters,1)
  assert.equal(latest.inventory.craftable,undefined)
  assert.equal(latest.shop.checked,'2026-02-02')
  assert.equal(api.gameInfo({query:'更新值'}).items[0].checked,'2026-03-04')
})
