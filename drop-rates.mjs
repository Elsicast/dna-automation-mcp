// Direct finished-item drops only. No game actions and no purchasing authority.
import {readFileSync,writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
const valid=n=>Number.isSafeInteger(n)&&n>=0
const series=target=>target.startsWith('海妖之')?'海妖':'普通'
const counts=[1,1,2,2,3]
function gameRates(){
  const {entries}=JSON.parse(readFileSync(new URL('data/guide.json',import.meta.url),'utf8'))
  const rates=entries.find(x=>x.id==='probability')?.goldRates
  if(!['普通','海妖'].every(group=>Number.isFinite(rates?.[group])&&rates[group]>0&&rates[group]<=1))
    throw Error('游戏内金色综合概率待核对')
  return rates
}
const pct=value=>Number((100*value).toFixed(2))+'%'
const roundUp=x=>Math.ceil(x-1e-9)
const growthSource='https://dnabbs.yingxiong.com/pc/detail/775523859121047821'

function wilson(hits,n){
  const z=1.95996398454,p=hits/n,scale=1+z*z/n
  const center=(p+z*z/(2*n))/scale
  const half=z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n))/scale
  return [Math.max(0,center-half),Math.min(1,center+half)]
}

export function summarizeRun({target,element,category,initial,batches,checked}){
  if(typeof target!=='string'||!target||!element||category!=='角色'||!Array.isArray(batches)||
    !batches.length||!Number.isFinite(Date.parse(checked)))throw Error('实测目标或日期缺失')
  const rewards=[]
  let before=initial
  for(const {after,stage,draws} of batches){
    if(!['驱离','扼守','探险'].includes(stage)||!draws?.length||!Array.isArray(draws)||
      !draws.every(v=>['成品','设计稿',20,30,50,100].includes(v)))throw Error('结算奖励未核实')
    const hits=draws.filter(x=>x==='成品').length
    if(![before,after].every(x=>x&&[x.owned,x.letters,x.completed].every(valid))||
      before.letters-after.letters!==draws.length||after.completed-before.completed!==draws.length||
      after.owned-before.owned!==hits)throw Error('密函扣减、完成数和成品库存不一致')
    rewards.push(...draws)
    before=after
  }
  const n=rewards.length,hits=before.owned-initial.owned
  const interval=wilson(hits,n)
  return {checked,target,category,element,group:series(target),trials:n,hits,rate:hits/n,
    initial,final:before,batches:batches.map(({stage,draws})=>({stage,trials:draws.length,
      hits:draws.filter(x=>x==='成品').length,blueprints:draws.filter(x=>x==='设计稿').length})),
    blueprints:rewards.filter(x=>x==='设计稿').length,interval95:interval,
    hitNumbers:rewards.flatMap((v,i)=>v==='成品'?[i+1]:[]),
    description:element+'属性「'+target+'」实测 '+n+' 封，直接获得 '+hits+' 件成品（'+pct(hits/n)+
      '），另得 '+rewards.filter(v=>v==='设计稿').length+' 张设计稿。按独立试验近似的 95% Wilson 区间为 '+interval.map(pct).join(' 至 ')+'。'}
}

export function measuredRun(){
  let input
  try{input=readFileSync(new URL('data/drop-sample.local.json',import.meta.url),'utf8')}
  catch(e){if(e.code==='ENOENT')return null;throw e}
  return summarizeRun(JSON.parse(input))
}

export function exportDraws(sample){
  const run=summarizeRun(sample)
  const records=['序号,批次,本批轮次,关卡,密函名称,属性,本封奖励,数量,累计成品,累计设计稿,累计直接出货率']
  let used=0,products=0,blueprints=0
  if(!/^[\p{Script=Han}·]+$/u.test(run.target)||!/^[暗光火水风雷]$/.test(run.element))throw Error('目标或属性无效')
  for(const [batch,{stage,draws}] of sample.batches.entries()){
    for(const [wave,v] of draws.entries()){
      if(v==='成品')products++
      if(v==='设计稿')blueprints++
      used++
      records.push([used,batch+1,wave+1,stage,run.target,run.element,typeof v==='number'?'深红凝珠':v,
        typeof v==='number'?v:1,products,blueprints,pct(products/used)].join(','))
    }
  }
  return '\ufeff'+records.join('\r\n')+'\r\n'
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const data=JSON.parse(readFileSync(new URL('data/drop-sample.local.json',import.meta.url),'utf8'))
  const summary=summarizeRun(data)
  console.log(summary.description)
  if(process.argv.includes('--csv')){
    const path=new URL('docs/密函实测.local.csv',import.meta.url)
    writeFileSync(path,exportDraws(data),{mode:0o600})
    console.log(fileURLToPath(path))
  }
}

export function dropRate(target,run,rates=gameRates(),element){
  const group=series(target)
  const measured=run?.group===group&&run.trials>=100
  return {group,rate:measured?run.rate:rates[group],gameRate:rates[group],
    basis:measured?(run.target===target&&run.element===element?'本次实测':'同系列实测外推'):'游戏综合概率参考'}
}

// With t letters left in stock, E[additional purchases] = E[max(k-X,0)]/p,
// X ~ Binomial(t,p). Subtracting t from the mean could incorrectly imply no risk.
export function budget(k,p,t=0,unit=10) {
  if(!valid(k)||k>500||!valid(t)||!valid(unit)||unit===0||!Number.isFinite(p)||p<0||p>1)throw Error('测算参数无效')
  if(!k)return {meanLetters:0,meanPurchases:0,meanClues:0,p90Letters:0,p90Clues:0}
  if(!p)return {meanLetters:null,meanPurchases:null,meanClues:null,p90Letters:null,p90Clues:null}
  // Exact distribution of remaining successes, truncated above the target.
  const prob=new Float64Array(k)
  prob[0]=1
  let p90=null,remaining=t?null:k
  for(let n=1;n<=200000;n++){
    let miss=0,short=0
    for(let j=Math.min(n,k-1);j>=0;j--){
      prob[j]=prob[j]*(1-p)+(j?prob[j-1]*p:0)
      miss+=prob[j]
      short+=(k-j)*prob[j]
    }
    if(p90===null&&miss<=.1+1e-14)p90=n
    if(n===t)remaining=short
    if(miss===0&&remaining===null)remaining=0
    if(p90!==null&&remaining!==null)break
  }
  const meanPurchases=remaining===null?null:roundUp(remaining/p)
  return {meanLetters:roundUp(k/p),meanPurchases,meanClues:meanPurchases===null?null:meanPurchases*unit,
    p90Letters:p90,p90Clues:p90===null?null:Math.max(0,p90-t)*unit}
}

// Inventory totals do not prove that the copies are unlocked, +0 and unequipped.
// Give a range when the eligibility of any duplicate has not been inspected.
export function copyGap(row) {
  if(row.rarity!=='金'||row.goal!==10||!valid(row.owned))return null
  if(!row.owned)return {min:10,max:10,base:1,duplicates:9}
  if(!valid(row.level)||row.level>10)return null
  const duplicates=counts.slice(Math.max(0,row.level-5)).reduce((a,b)=>a+b,0)
  const min=Math.max(0,duplicates-(row.owned-1))
  return {min,max:duplicates,base:0,duplicates}
}

export function estimateMods(mods,run=measuredRun()){
  const candidates=[],rates=gameRates()
  for(const row of mods){
    const gap=copyGap(row)
    if(!gap)continue
    row.copiesNeeded=gap
    if(!gap.max||row.category!=='角色'||!row.shop?.seen||row.shop.unitClues!==10||
      !row.sources?.includes('密函')||!valid(row.letters))continue
    const model=dropRate(row.name,run,rates,row.element)
    const cost=budget(gap.min,model.rate,row.letters,row.shop.unitClues)
    row.forecast={...model,...cost,...(gap.min!==gap.max&&{ifNoEligibleCopies:budget(gap.max,model.rate,row.letters,row.shop.unitClues)})}
    if(row.action==='候选购买')candidates.push({name:row.name,number:row.shop.number,unitClues:row.shop.unitClues,
      copies:gap.min,...model,...cost})
  }
  candidates.sort((a,b)=>(a.number??Infinity)-(b.number??Infinity))
  // Only rows with zero stock and zero letters enter this subtotal. Stop each
  // target when it is met, then use the remaining budget on the next one.
  const totals=[]
  for(const group of ['普通','海妖']){
    const groupRows=candidates.filter(x=>x.group===group)
    if(!groupRows.length)continue
    const {rate,unitClues}=groupRows[0]
    const copies=groupRows.reduce((n,row)=>n+row.copies,0)
    totals.push({group,rate,gameRate:rates[group],targets:groupRows.length,copies,firstCopy:budget(1,rate,0,unitClues),
      firstSet:budget(groupRows.length,rate,0,unitClues),
      ...budget(copies,rate,0,unitClues)})
  }
  const partial=mods.filter(x=>x.owned>0&&x.forecast).map(x=>({name:x.name,letters:x.letters,...x.copiesNeeded}))
  return {candidates,totals,sample:run,growthSource,partial,
    note:'仅计缺件且没有库存密函的商店候选。按同系列单封独立、每次命中一件、凑齐即换目标估算。均值按总缺口向上取整，90% 档只反映模型内的随机波动，不含概率估计误差。设计稿不计入成品。估算值不会设为购买额度。'}
}

export function renderEstimates(summary){
  const {sample,candidates,totals,note}=summary
  const fmt=n=>n==null?'无法估计':n
  const lines=['## 升至 +10 的密函和线索估算','',
    '按[增幅用量参考]('+summary.growthSource+')，从零开始要 1 件主体和 9 件重复件，增幅五次分别消耗 1、1、2、2、3 件。实际操作以游戏预览为准。','']
  if(sample)lines.push(sample.checked.slice(0,10)+' '+sample.description,
    '实测前后，密函 '+sample.initial.letters+' → '+sample.final.letters+' 封，完成次数 '+sample.initial.completed+' → '+
    sample.final.completed+'，成品 '+sample.initial.owned+' → '+sample.final.owned+' 件。','')
  if(candidates.length){
    for(const {group,rate,gameRate,firstCopy,firstSet,targets} of totals){
      lines.push('游戏内「委托密函 → 概率说明」标注'+group+'系列金色奖励综合概率为 '+pct(gameRate)+'。'+
        (rate?'本计划按单封 '+pct(rate)+' 估算，获得指定的第一件平均需 '+firstCopy.meanLetters+' 封，90% 档需 '+fmt(firstCopy.p90Letters)+' 封。'
          :'实测未出成品，暂无法估算需要多少封。'),'')
      if(targets>1&&rate)lines.push('仅凑齐 '+targets+' 种各一件，平均需 '+firstSet.meanLetters+' 封（'+firstSet.meanClues+
        ' 线索），90% 档需 '+fmt(firstSet.p90Letters)+' 封（'+fmt(firstSet.p90Clues)+' 线索）。下表按每种都升至 +10 计算。','')
    }
    lines.push('| 商店候选 | 缺成品 | 采用概率 | 平均封数 | 平均线索 | 90% 档封数 | 90% 档线索 |',
      '|---|---:|---|---:|---:|---:|---:|')
    for(const x of [...candidates,...totals])lines.push('| '+[x.name??x.group+'系列合计',x.copies,
      pct(x.rate)+(x.basis?' '+x.basis:''),fmt(x.meanLetters),fmt(x.meanClues),fmt(x.p90Letters),fmt(x.p90Clues)].join(' | ')+' |')
    lines.push('',note,'')
  } else lines.push('没有同时缺件、缺密函且已核实商店的目标。','')
  const partial=summary.partial??[]
  if(partial.length)lines.push('已有主体的卡按在库总件数给出缺口范围。下限假设其余库存全部可用，上限假设均不可用。未核对锁定、装备和强化状态前不计入上表。','',
    ...partial.map(x=>'- '+x.name+' 还需 '+x.min+' 至 '+x.max+' 件，库存密函 '+x.letters+' 封。'),'')
  return lines
}
