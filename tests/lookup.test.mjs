import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,readdirSync,rmSync,statSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {gameInfo,modInfo,annotateInspection} from '../src/catalog/lookup.mjs'
import {loadObservation} from '../src/runtime/observations.mjs'

const read=name=>JSON.parse(readFileSync(new URL('../'+name,import.meta.url),'utf8'))
const full=read('data/mods.json')
const target='契约者之炽灼·决断'
const dark={target,element:'暗'}
const root=fileURLToPath(new URL('../',import.meta.url))

test('金色图鉴覆盖五个类别，类别、名称、适用属性联合唯一，每条都含数值或效果',()=>{
  const keys=new Set()
  const counts={}
  for (const r of full.items) {
    assert.ok(r.capacity>0 && ['D','△','⊙','◇'].includes(r.tendencyIcon))
    assert.ok(r.stats.length || r.effect)
    assert.ok(Array.isArray(r.sources))
    assert.ok(!('owned' in r || 'letters' in r))
    const key=[r.category,r.target,r.element].join('|')
    assert.ok(!keys.has(key),key)
    keys.add(key)
    counts[r.category]=(counts[r.category]??0)+1
  }
  for (const category of ['角色','近战武器','远程武器','近战同律武器','远程同律武器'])
    assert.ok(counts[category]>0)
  assert.equal(keys.size,full.items.length)
})

test('短名或全名保留同名异属性，传暗属性得到暗的 +5 预览',()=>{
  for (const q of ['密函：契约者之炽灼・决断','炽灼决断','炽灼.决断',target]) {
    const data=modInfo({target:q})
    assert.equal(data.ambiguous,true)
    const versions=full.items.filter(x=>x.target===target)
    assert.equal(data.total,versions.length)
    assert.deepEqual(new Set(data.items.map(x=>x.element)),new Set(versions.map(x=>x.element)))
    assert.equal(data.items.find(x=>x.element==='雷').capacity,versions.find(x=>x.element==='雷').capacity)
  }
  const page=modInfo(dark)
  assert.equal(page.ambiguous,false)
  assert.equal(page.total,1)
  assert.equal(page.live,false)
  assert.equal(page.previewLevel,5)
  const [item]=page.items
  const card=full.items.find(x=>x.target===target && x.element==='暗')
  assert.deepEqual(item.stats,card.stats)
  assert.equal(item.capacity,card.capacity)
  assert.ok(!('inventory' in item))
  assert.equal(item.effect,card.effect)
  assert.deepEqual(item.sources,card.sources)
})

test('全名优先和多条件查询，不丢失小数点或条件',()=>{
  assert.equal(modInfo({target:'海妖之羽翼·鼓舞'}).total,1)
  const list=modInfo({target:'海妖之羽翼',query:'技能耐久 暴击伤害',element:'暗'})
  assert.deepEqual(list.items.map(x=>x.target),['海妖之羽翼·鼓舞·盛怒'])
  const x=modInfo({query:'5.4% 暴击率',element:'暗'})
  assert.equal(x.items[0].target,'审判者之虚妄献祭')
  assert.equal(modInfo({target:'虚妄献祭',query:'54%'}).total,0)
  assert.equal(modInfo({category:'近战同律武器',element:'通用'}).total,
    full.items.filter(x=>x.category==='近战同律武器' && x.element==='通用').length)
  assert.equal(modInfo({target:'海妖之羽翼',query:'Lv.80'}).total,
    full.items.filter(x=>x.target.includes('海妖之羽翼') && x.sources.some(y=>y.includes('Lv.80'))).length)
})

test('翻页遍历全部卡片，未收录时明确说明，拒绝动作参数和无效查询',()=>{
  let offset=0,all=[]
  do {
    const page=modInfo({limit:23,offset})
    all.push(...page.items.map(x=>x.target))
    offset=page.nextOffset
  } while (offset!==null)
  assert.deepEqual(all,full.items.map(x=>x.target))
  assert.match(modInfo({target:'测试用未收录名字'}).note,/未|无匹配/)
  for(const bad of [{target:'密函'},{query:' '},{query:1},{category:[]},{element:'紫'},{limit:31},
    {offset:-1},{includeInventory:'true'},{shopOnly:0},{execute:true},null,[]])
    assert.throws(()=>modInfo(bad))
  assert.throws(()=>gameInfo({query:[]}))
})

test('玩法查询带出处，区分概率说明与个人偏好',()=>{
  assert.ok(gameInfo().items.every(x=>x.title && !x.facts))
  const [p]=gameInfo({query:'海妖 密函概率'}).items
  assert.match(p.source,/概率说明/)
  assert.match(p.facts[0],/综合概率.*%/)
  assert.ok(gameInfo({query:'探险 快速破解'}).items.some(x=>x.source.includes('用户指定')))
  assert.equal(gameInfo({query:'不存在的话题'}).total,0)
})

test('成功的游戏查询按属性单独更新，未验证、错配和不完整结果不会覆盖，未保存额外字段',t=>{
  const dir=mkdtempSync(join(tmpdir(),'dna-observations-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const input={...dark,category:'角色',outcome:'inspect',owned:8,letters:120,shop:true,unit:10,level:0,extra:'omit'}
  const live={ok:true,mod:{...input}}
  annotateInspection(live,dark,dir)
  assert.equal(live.mod.reference.previewLevel,5)
  assert.equal(live.mod.reference.target,target)
  const item=modInfo(dark).items[0]
  assert.deepEqual(live.mod.reference.stats,item.stats)
  assert.equal(loadObservation(item,dir).inventory.highestLevel,0)
  assert.equal(loadObservation({...item,element:'雷'},dir),null)
  for (const extra of [{pendingPurchase:true},{pendingLetter:true},{pendingUpgrade:{}},{category:'远程武器'},
    {element:'雷'},{element:''},{target:target+'改'},{outcome:'rotation'}])
    annotateInspection({ok:true,mod:{...input,owned:1,...extra}},dark,dir)
  annotateInspection({ok:false,mod:{...input,owned:1}},dark,dir)
  assert.throws(()=>annotateInspection({ok:true,mod:{...input,level:null}},dark,dir))
  assert.equal(loadObservation(item,dir).inventory.owned,8)
  annotateInspection({ok:true,mod:{...input,outcome:'complete',owned:1,level:10}},dark,dir)
  assert.equal(loadObservation(item,dir).inventory.highestLevel,10)
  const files=readdirSync(dir)
  assert.equal(files.length,1)
  const file=join(dir,files[0])
  assert.doesNotMatch(readFileSync(file,'utf8'),/omit|extra/)
  assert.equal(statSync(file).mode & 0o077,0)
})

test('通过实际 stdio MCP 查资料和 CLI 结果一致，无需浏览器，查询后没有运行中的游戏任务',()=>{
  const queries=[['mod_info',dark],['game_info',{query:'概率'}],['mod_info',{...dark,execute:true}],['status',{}],['mod_info',{element:'光',shopOnly:true,includeInventory:true}]]
  const messages=[{method:'initialize',params:{protocolVersion:'2025-11-25'}},{method:'tools/list'},
    ...queries.map(([name,args])=>({method:'tools/call',params:{name,arguments:args}}))]
  const input=messages.map((m,id)=>JSON.stringify({jsonrpc:'2.0',id,...m})).join('\n')+'\n'
  const proc=spawnSync(process.execPath,[join(root,'server.mjs')],{input,encoding:'utf8',timeout:5000})
  assert.equal(proc.status,0,proc.stderr)
  const results=proc.stdout.trim().split('\n').map(line=>JSON.parse(line)).sort((a,b)=>a.id-b.id).map(x=>x.result)
  for(const name of ['mod_info','game_info']) {
    const tool=results[1].tools.find(x=>x.name===name)
    assert.equal(tool.annotations.readOnlyHint,true)
    assert.equal(tool.annotations.openWorldHint,false)
    assert.equal(tool.inputSchema.additionalProperties,false)
  }
  assert.deepEqual(results[2].structuredContent,modInfo(dark))
  assert.deepEqual(results[3].structuredContent,gameInfo({query:'概率'}))
  assert.equal(results[4].isError,true)
  const state=results[5].structuredContent
  assert.equal(state.running,state.progress?.state==='running')
  assert.equal(state.result,undefined)
  assert.ok(!results[1].tools.some(x=>x.name==='dark_catalog'))
  assert.deepEqual(results[6].structuredContent,modInfo({element:'光',shopOnly:true,includeInventory:true}))
  const cli=spawnSync(process.execPath,[join(root,'cli/lookup.mjs'),'mod','炽灼决断','暗'],{encoding:'utf8',timeout:5000})
  assert.equal(cli.status,0,cli.stderr)
  assert.deepEqual(JSON.parse(cli.stdout),results[2].structuredContent)
})

test('只读预览按单档保存，未核齐素材、部分价格及执行回执不作为预览',t=>{
  const dir=mkdtempSync(join(tmpdir(),'dna-quote-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const item={...dark,category:'角色'}
  const quote={from:8,to:9,material:7500,coins:37500,verifiedCopies:2,requiredCopies:2}
  const save=extra=>{
    const mod={...item,level:8,owned:7,letters:41,shop:true,unit:10,outcome:'inspect',execute:false,
      amplifyPreview:{...quote,unrelated:'omit'},...extra}
    annotateInspection({ok:true,mod},dark,dir)
    return loadObservation(item,dir).inventory.preview
  }
  const preview=save({})
  assert.deepEqual(preview,{...quote,checked:preview.checked,owned:7})
  for(const change of [{execute:true},{owned:2},{level:9},{amplifyPreview:{...quote,verifiedCopies:1}},
    {amplifyPreview:{...quote,coins:null}}])assert.equal(save(change),undefined)
  assert.equal(save({level:0,basePreview:{from:0,to:5,material:4500,coins:22500}}).coins,22500)
})
