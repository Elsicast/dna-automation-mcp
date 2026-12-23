import {strict as assert} from 'node:assert'
import test from 'node:test'
import {budget,summarizeRun,estimateMods,copyGap,dropRate,renderEstimates,exportDraws} from '../src/catalog/drop-rates.mjs'

// Synthetic inputs for tests only. Never overwrite measured rewards.
function fixture(){
  const data={target:'样本',category:'角色',element:'暗',checked:'2026-01-05',
    initial:{completed:300,letters:121,owned:2},batches:[]}
  const draws=Array(100).fill(20)
  draws[1]='成品';draws[2]='设计稿';draws[54]='成品';draws[98]='成品'
  data.batches.push({stage:'扼守',draws:draws.slice(0,20),after:{completed:320,letters:101,owned:3}},
    {stage:'探险',draws:draws.slice(20),after:{completed:400,letters:21,owned:5}})
  return data
}

test('只认实际取得的成品，整批密函、完成数、持有数三方核对',()=>{
  const sample=summarizeRun(fixture())
  assert.equal(sample.trials,100)
  assert.deepEqual(sample.hitNumbers,[2,55,99])
  assert.equal(sample.hits,3)
  assert.equal(sample.rate,.03)
  assert.equal(sample.blueprints,1)
  assert.deepEqual(sample.batches.map(x=>[x.trials,x.hits,x.blueprints]),[[20,1,1],[80,2,0]])
  assert.equal(sample.final.owned-sample.initial.owned,sample.hits)
  assert.deepEqual(sample.interval95.map(n=>Math.round(n*10000)),[103,845])
  for(const field of ['completed','owned','letters']){
    const a=fixture()
    a.batches[0].after[field]++
    assert.throws(()=>summarizeRun(a),/不一致/)
  }
  for(const changed of [{draws:[]},{draws:[null]},{stage:'追缉'}]){
    const a=fixture()
    Object.assign(a.batches[1],changed)
    assert.throws(()=>summarizeRun(a))
  }
})
test('满 100 封才外推同类，海妖单独参考，零命中不伪造有限均值',()=>{
  const sample=summarizeRun(fixture())
  assert.equal(dropRate('普通金卡',sample).rate,.03)
  assert.equal(dropRate('样本',sample,undefined,'暗').basis,'本次实测')
  assert.equal(dropRate('样本',sample,undefined,'光').basis,'同系列实测外推')
  assert.equal(dropRate('海妖之羽翼·鼓舞·追袭',sample).rate,.02)
  assert.equal(dropRate('普通金卡',{...sample,trials:99}).rate,.04)
  assert.equal(budget(10,0).meanLetters,null)
  assert.equal(budget(10,0).p90Clues,null)
  assert.throws(()=>budget(10,-.01))
  assert.throws(()=>budget(10,.10,-1))
})
test('逐封明细在多批之间连续编号，累计出货只计成品',()=>{
  const data=fixture(),rows=exportDraws(data).trim().split('\r\n')
  assert.equal(rows.length,101)
  assert.match(rows[3],/设计稿,1,1,1,33.33%$/)
  assert.match(rows[21],/^21,2,1,探险/)
  assert.match(rows.at(-1),/,3,1,3%$/)
  data.target='=x'
  assert.throws(()=>exportDraws(data))
})
test('增幅按 1+9 的用量计算，已增幅的主体只算剩余等级，未知持有不当作零',()=>{
  const row={goal:10,rarity:'金',owned:1}
  assert.equal(copyGap({...row,owned:0}).min,10)
  assert.deepEqual([0,5,6,7,8,9,10].map(level=>copyGap({...row,level}).max),[9,9,8,7,5,3,0])
  assert.deepEqual(copyGap({...row,level:0,owned:8}),{min:2,max:9,base:0,duplicates:9})
  for(const changed of [{owned:null,level:0},{level:null},{level:5,rarity:'紫'}])
    assert.equal(copyGap({...row,...changed}),null)
})
test('目标达成即停。平均与九成门槛分列，扣库存时保留尾部风险',()=>{
  assert.equal(budget(1,.04).meanLetters,25)
  assert.equal(budget(1,.04).p90Letters,57)
  assert.equal(budget(10,.04).p90Letters,353)
  assert.equal(budget(40,.04).p90Letters,1203)
  assert.equal(budget(10,.03).meanLetters,334)
  assert.equal(budget(40,.03).meanLetters,1334)
  assert.deepEqual([1,4,10,40].map(k=>budget(k,.05).p90Letters),[45,132,282,962])
  assert.deepEqual(budget(10,1,6),{meanLetters:10,meanPurchases:4,meanClues:40,p90Letters:10,p90Clues:40})
  assert.equal(budget(1,.5,2).meanPurchases,1)
  assert.equal(budget(10,.02,10000).p90Clues,0)
  assert.equal(budget(0,0).meanClues,0)
})
test('只汇总空库存且已核对商店的目标，合计从总缺口计算',()=>{
  const x={rarity:'金',category:'角色',owned:0,letters:0,shop:{seen:true,unitClues:10},
    action:'候选购买',sources:['密函'],goal:10}
  const items=['羽蛇','狮鹫','审判者','契约者','海妖之羽翼'].map(name=>({...x,name}))
  items.push({...x,name:'未确认',shop:null},{...x,name:'无入口',shop:{seen:false}},
    {...x,name:'有库存',owned:2,level:5,letters:6,action:'核对重复件'})
  const summary=estimateMods(items,summarizeRun(fixture()))
  assert.equal(summary.candidates.length,5)
  assert.deepEqual(summary.totals.map(x=>[x.group,x.copies,x.meanClues]),[['普通',40,13340],['海妖',10,5000]])
  assert.equal(summary.totals[0].firstCopy.meanLetters,34)
  assert.equal(summary.totals[0].firstCopy.p90Letters,76)
  assert.equal(summary.totals[0].firstSet.meanLetters,134)
  assert.equal(summary.partial.length,1)
  assert.equal(items.at(-1).forecast.ifNoEligibleCopies.meanClues,2940)
  const md=renderEstimates(summary).join('\n')
  assert.ok(!md.includes('试一封'))
  assert.match(md,/4 种各一件，平均需 134 封/)
  assert.match(md,/金色奖励综合概率为 4%/)
  const none=fixture()
  for(const batch of none.batches){
    batch.draws.fill(20)
    batch.after.owned=none.initial.owned
  }
  assert.match(renderEstimates(estimateMods(items,summarizeRun(none))).join('\n'),/实测未出成品/)
})
