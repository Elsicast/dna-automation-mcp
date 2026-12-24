import {requestFor,unlockRequest} from './graduate-tools.mjs'
import {copyGap} from '../catalog/drop-rates.mjs'
import {roleBatch,roleParts} from '../runtime/commission.mjs'

// MOD batch size includes the first entry. Total budgets span every segment.
export function limits(args){
  if(args.autoUnlock!==undefined&&typeof args.autoUnlock!=='boolean')throw Error('自动追忆开关无效')
  const {maxRounds,maxClues,waves=100,refill=true,execute=false,refresh=true}=args
  if(!Number.isInteger(waves)||waves<1||waves>100)throw Error('魔之楔密函每批须为 1 至 100 场，含首场')
  if(typeof execute!=='boolean'||typeof refresh!=='boolean'||typeof refill!=='boolean'||
     maxRounds!==undefined&&(!Number.isSafeInteger(maxRounds)||maxRounds<1)||
     maxClues!==undefined&&(!Number.isSafeInteger(maxClues)||maxClues<0||maxClues%10))
    throw Error('总场次须为正整数，线索上限须为非负的 10 的倍数')
  if(execute&&!refresh)throw Error('离线计划不能启动毕业任务')
  if(args.resume!==undefined&&(!execute||typeof args.resume!=='string'||!args.resume))
    throw Error('恢复任务需要原编号和 execute=true')
  return {maxRounds:maxRounds??null,maxClues:maxClues??null,refill,waves}
}

const enough='同名件总数已够，基础升级需要其他货币，未验证重复件是否可用'
const supported=m=>m.rarity==='金'&&m.category==='角色'&&m.goal===10&&m.element&&
  m.element!=='通用'&&m.sources?.includes('密函')
const unit=m=>m.shop?.seen&&m.shop.unitClues===10
const done=(x,plan)=>x===plan.role?x.action==='已满溯':x.rarity?x.action==='已达标':x.owned===true

export function agenda(plan,p,now=Date.now()){
  const candidates=[],blocked=[],checks=[],waits=[]
  const remaining=Math.min(100,p.maxRounds==null?100:p.maxRounds-(p.rounds??0))
  const clues=p.maxClues===null?remaining*10:Math.min(remaining*10,p.maxClues-p.spent)
  const block=(target,reason,extra)=>blocked.push({target,reason,...extra})
  const check=(item,why)=>{
    if(p.inspected?.includes(item.name)||!plan.origin.verified)return
    try{
      const read=requestFor(plan,{target:item.name},now)
      checks.push({...read,why})
    }catch{} // No supported reader for this item. Keep the reason in blocked.
  }
  for(const skill of plan.role.skills??[])if(skill.current==null||skill.current<skill.target)
    block('技能 '+skill.slot,(skill.current??'待核')+' / '+skill.target+'，通缉材料与升级由本人处理',{manual:true})
  for(const row of plan.breakthrough?.manual??[])block(row.target,row.reason,{manual:true})
  for(const part of plan.breakthrough?.materials??[]){
    if(part.missing===0)continue
    const target=part.name,fail=p.retries?.[target]
    if(fail){
      block(target,fail.reason,{attempts:fail.count})
      continue
    }
    // These missions have no hourly rotation or clue cost. Never put them
    // in a letter survey, even when there are also valid letter candidates.
    const waves=part.mode==='调停'?1:roleBatch(roleParts[part.element]?.indexOf(target),part.missing??part.need,Math.min(98,remaining))
    const route={mode:part.mode,element:part.element,material:target,need:part.need,waves,execute:true}
    candidates.push({target,priority:1,route:plan.origin.verified?route:undefined})
  }
  for(const item of plan.review??[])block(item.category??'构筑',item.note??'需核对构筑分支')
  for(const x of [plan.role,...plan.weapons,...plan.mods]){
    if(done(x,plan))continue
    const target=x.name,fail=p.retries?.[target],stock=x.letters>0
    const pending=[x.pending,...(x.materials??[]).map(m=>m.pending)].filter(Boolean)
    const readyAt=pending.map(m=>Date.parse(m.readyAt)).filter(t=>t>now).sort((a,b)=>a-b)[0]
    if(readyAt)waits.push(readyAt)
    if(x.rarity&&x.pending){
      block(target,x.pending.action,{readyAt:x.pending.readyAt})
      continue
    }
    if(fail){
      block(target,fail.reason,{attempts:fail.count})
      if(fail.count<2)check(x,'retry')
      continue
    }
    if(x===plan.role&&p.autoUnlock&&!p.unlock?.verifiedAt){
      const route=unlockRequest(plan,true)
      if(route){
        candidates.push({target,priority:0,route})
        continue
      }
    }
    if(x.rarity){
      if(x.repeatedUnverified){
        block(target,'同名槽位须逐件核实，暂不自动购买或消耗')
        continue
      }
      if(!supported(x)){
        block(target,x.category+'，'+(x.goal<=5?'需核实基础升级':x.action+'，无可执行的属性密函'))
        continue
      }
      if(!unit(x)||!copyGap(x)){
        block(target,!unit(x)?'商店来源或单价未核实':'库存或持有等级待核对')
        if(x.shop?.seen!==false)check(x,'stock')
        continue
      }
      if(copyGap(x).min===0){
        block(target,x.level<5?enough:'增幅另耗普通材料和金币，需单独授权并核对重复件')
        check(x,'stock')
        continue
      }
    }else if(!x.letterGap||x.pending||x.source.state!=='shop'){
      block(target,x.source.state==='excluded'?x.source.label:x.action,readyAt?{readyAt:new Date(readyAt).toISOString()}:undefined)
      if(!readyAt&&x.source.state==='verify'&&x.letterGap)check(x,'stock')
      continue
    }
    if(!stock&&clues&&p.skipRefillUntil>now&&p.balance<10){
      waits.push(p.skipRefillUntil)
      block(target,'本轮补刷净增为零，等待轮换')
      continue
    }
    if(!stock&&!clues){
      block(target,'没有库存密函或剩余购买额度',{budget:true})
      if(x.letters==null)check(x,'stock')
      continue
    }
    const priority=stock?1:x.rarity&&x.owned===0?2:3
    if(!plan.origin.verified){
      candidates.push({target,priority})
      continue
    }
    try{
      const maxRounds=Math.min(remaining,x.rarity?(p.waves??100):x===plan.role&&x.owned===false?1:Math.min(98,Math.max(10,x.letterGap?.missing??0)))
      const route=requestFor(plan,{target,execute:true,maxRounds,maxClues:Math.min(clues,maxRounds*10),
        refill:p.refill&&!(p.skipRefillUntil>now)&&(stock||clues>0)},now)
      candidates.push({target,priority,route:{...route,cluesOnly:true,
        ...(p.skipExploreUntil>now&&{skipExploreUntil:p.skipExploreUntil}),
        ...(p.skipGuardUntil>now&&{skipGuardUntil:p.skipGuardUntil}),
        ...(p.skipDriveUntil>now&&{skipDriveUntil:p.skipDriveUntil})}})
    }catch(e){
      block(target,e.message)
      if(e.message==='请先重新核实追忆材料')check(x,'stock')
    }
  }
  candidates.sort((a,b)=>a.priority-b.priority||(p.served?.[a.target]??0)-(p.served?.[b.target]??0))
  return {candidates,blocked,checks,waitUntil:waits.length?Math.min(...waits):null}
}

export function preview(plan,args){
  const policy=limits(args)
  if(!plan.guide)return {character:plan.character,execute:false,policy,verified:false,reason:plan.action}
  policy.autoUnlock=args.autoUnlock===true
  const a=agenda(plan,{...policy,spent:0})
  return {character:plan.character,execute:false,policy,verified:plan.origin.verified,warning:plan.origin.warning,
    version:plan.guide.version,slots:plan.summary.slots,met:plan.summary.met,
    targets:a.candidates.map(x=>x.target),blocked:a.blocked}
}

export function dispatch(plan,p,now){
  const {candidates,blocked,checks,waitUntil}=agenda(plan,p,now)
  const routes=candidates.map(x=>x.route).filter(r=>r&&!r.material)
  const free=candidates.find(x=>x.route?.material)?.route
  const meta={blocked,met:plan.summary.met,slots:plan.summary.slots,targets:candidates.map(x=>x.target)}
  if(candidates[0]?.route?.mode==='unlock')return {...meta,request:candidates[0].route}
  if(!candidates.length&&!blocked.length)return {...meta,state:'completed',stage:'已核实满溯、技能、武器和全部配卡目标'}
  if(p.maxRounds!==null&&p.rounds>=p.maxRounds)return {...meta,state:'paused',stage:'已达到指定的总场次'}
  if(free&&(p.rotationAt>now||candidates[0].route===free||!routes.length))return {...meta,request:free}
  if(routes.length&&!(p.rotationAt>now)){
    // A single category shares the same rotation. Its own inspection already
    // reads and verifies the three rows, so no second survey is necessary.
    const survey=new Set(routes.map(r=>r.kind??'魔之楔')).size>1
    return {...meta,request:{...routes[0],...(survey&&{routes})}}
  }
  if(checks.length)return {...meta,request:checks[0],review:true}
  const retry=blocked.find(b=>b.attempts===1)
  if(retry)return {...meta,retry:retry.target}
  const wake=Math.min(waitUntil??Infinity,routes.length?p.rotationAt:Infinity)
  if(Number.isFinite(wake))return {...meta,wake,stage:wake===p.skipRefillUntil?'补刷未增加线索，等待下次轮换':wake===waitUntil?'等待铸造到时复核':
    (p.rotationReason?p.rotationReason+'，':'')+'等待下次密函轮换'}
  if(blocked.some(x=>x.budget))return {...meta,state:'paused',stage:'可用库存和指定的线索额度已用完，仍有缺口'}
  if(plan.origin.verified&&plan.role.activation&&!p.active&&!p.pending&&!p.retries?.[plan.character])
    return {...meta,state:'blocked',rootActivation:plan.role.activation,stage:plan.role.action}
  return {...meta,state:'blocked',stage:'可执行项已处理，复核后仍有 '+blocked.length+' 项待处理'}
}
