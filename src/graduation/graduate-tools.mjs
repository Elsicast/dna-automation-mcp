import {graduationPlan,planFromBuild,savePlan} from './graduation.mjs'
import {resolveBuild} from './build-source.mjs'

const character={type:'string',minLength:1,maxLength:16,description:'角色全名或已登记简称，例如贝雷。默认日常毕业，优先已有武器、满溯。'}
const schema=properties=>({type:'object',properties,required:['character'],additionalProperties:false})
export const graduateTools=[
  {name:'graduation_plan',description:'查官方社区精华攻略版本，拆分角色、同律与两把武器配卡，核对本机库存、满溯、铸造、密函商店和开放日。按实测成品率估算到 +10 的密函数和线索，返回均值与 90% 档。攻略图草稿须复核。不启动游戏，不消费。',
    inputSchema:schema({character,refresh:{type:'boolean',default:true,description:'联网查攻略。false 时仅用离线核对版。'},
      save:{type:'boolean',default:false,description:'在项目 docs 按角色覆盖本地私有计划。'}})},
  {name:'graduation_step',description:'仅做一次实时核对或有限单项执行。整套持续毕业用 graduation_run。查当下备选用 flexible=true，自动检查其他类别和金羽翼。仅刷驱离、扼守、探险。默认只读。执行需获相应授权，不打周本、不加速。角色和武器按已核实材料缺口开启自动轮次。',
    inputSchema:schema({character,target:{type:'string',description:'单项执行必填全名。灵活模式下为优先目标，会换到同一毕业计划的其他缺件。'},
      flexible:{type:'boolean',description:'无目标时默认检查整套，有 target 时请显式传 true 以保留备选。只授权单项执行时传 false。'},
      previewUnlock:{type:'boolean',description:'仅只读预览当前未解锁角色的追忆材料、数量和按钮，不提交。'},
      previewSelection:{type:'boolean',default:false,description:'仅只读核对已有密函选函面板。'},
      refill:{type:'boolean',description:'灵活模式默认开启，包括补首件时。密函不合适或线索不足就刷未满 +10 的金羽翼。计入场次。单项、限玩法或仅用库存时默认关闭。'},
      execute:{type:'boolean',default:false},maxClues:{type:'integer',minimum:0,maximum:9990,multipleOf:10,default:0},
      maxRounds:{type:'integer',minimum:1,maximum:100,default:1,description:'单项默认一场，100 表示魔之楔首场加 99 次，受库存及预算限制。'}})}
]

export async function planTool({save=false,...input}) {
  if(typeof save!=='boolean')throw Error('save 参数错误')
  const plan=await graduationPlan(input)
  if(save&&plan.guide)plan.file=savePlan(plan)
  return plan
}

function validateStep(plan,{execute,maxClues,maxRounds,refill}){
  if(!plan.guide||!plan.origin.verified)throw Error('攻略未核对、版本变更或仅有识别草稿，先查看 graduation_plan')
  if(typeof execute!=='boolean'||typeof refill!=='boolean'||!Number.isSafeInteger(maxClues)||maxClues<0||maxClues>9990||maxClues%10||
    !Number.isInteger(maxRounds)||maxRounds<1||maxRounds>100||(!execute&&maxClues!==0))throw Error('请核对执行开关、线索预算和场次')
}

// Execution receives only targets from a verified template and local observations.
// No client-supplied gaps, URLs, shop flags, stages, or presumed owner counts.
export function requestFor(plan,{target,execute=false,maxClues=0,maxRounds=1,refill=false,stockOnly=false,firstCopy=false,onlyMode,previewSelection=false},now=Date.now()) {
  validateStep(plan,{execute,maxClues,maxRounds,refill})
  if(typeof previewSelection!=='boolean'||previewSelection&&(execute||maxRounds!==1))throw Error('选函预览仅允许只读单场')
  if(typeof stockOnly!=='boolean'||stockOnly&&(maxClues||refill)||
     onlyMode!==undefined&&(!['驱离','扼守','探险'].includes(onlyMode)||refill))
    throw Error('只刷库存不能购买，指定玩法或只刷库存时不能补线索')
  if(typeof firstCopy!=='boolean')throw Error('首件模式参数无效')
  const limits={...(stockOnly&&{stockOnly}),...(firstCopy&&{firstCopy}),...(onlyMode&&{onlyMode})}
  if(execute&&!target)throw Error('执行须指定本次获授权的目标全名')
  target??=plan.summary.candidates[0]?.name??plan.character
  const matches=[plan.role,...plan.weapons,...plan.mods].filter(x=>x.name===target)
  if(matches.length!==1)throw Error('请使用计划内唯一目标全名')
  const item=matches[0]
  if(firstCopy && (!item.rarity || execute&&item.owned!==0))throw Error('首件模式只刷已核实缺件的魔之楔')
  if(item.rarity){
    if(execute&&item.pending)throw Error('魔之楔铸造尚未核对领取，禁止重复获取')
    if(item.rarity!=='金'||item.category!=='角色'||!item.element||item.element==='通用'||!item.sources?.includes('密函'))
      throw Error('该卡没有受支持的属性密函，仅可规划或核对铸造')
    if(execute&&(!item.shop?.seen||item.shop.unitClues!==10||item.action==='已达标'))
      throw Error('已达标或没有已核实的委托密函商店入口')
    return {mode:'mod',target,element:item.element,execute,maxClues,maxRounds,refill,...limits}
  }
  if(['excluded','future'].includes(item.source.state))throw Error('跳过周常、特殊来源或尚未开放的密函')
  const kind=item===plan.role?'角色':'武器'
  if(execute){
    if(item.source.state!=='shop'||!item.letterGap||item.letterGap.missing<=0||item.pending||
      (kind==='武器'&&item.owned!==false))throw Error('缺少明确的商店材料缺口，禁止消耗')
    const acquiring=kind==='角色'&&item.owned===false
    if(acquiring&&item.root!=null)throw Error('持有状态已变化，请重新核实角色')
    // The missing fragments are verified on the letter page. This observation
    // cannot refresh a root level or a weapon recipe.
    const checked=acquiring?item.acquisition?.checked??item.checked:item.checked??plan.accountChecked
    const age=now-Date.parse(checked)
    if(acquiring&&(!Number.isFinite(age)||age<0||age>86400000))throw Error('请先重新核实追忆材料')
    if(!Number.isFinite(age)||age<0||age>86400000)throw Error('请先重新核实溯源或武器铸造页')
  }
  return {mode:'asset',kind,target,execute,maxClues,maxRounds,refill,...limits,
    ...(previewSelection&&{previewSelection:true}),
    ...((execute||previewSelection)&&{gap:item.letterGap,root:item.root,...(kind==='角色'&&item.owned===false&&{acquiring:true})})}
}

// Build an ordered list locally. The page supplies only the current rotation,
// never a replacement target, material requirement, authorization or budget.
export function unlockRequest(plan,execute){
  const role=plan.role,a=role.acquisition
  if(!plan.origin.verified||plan.character!==role.name||role.owned!==false||role.root!=null||
    !['暗','光','风','水','火','雷'].includes(plan.guide?.element)||role.source?.state!=='shop'||
    a?.method!=='追忆'||a.material!=='思绪片段·'+role.name||!a.source?.trim()||
    !Number.isSafeInteger(a.owned)||a.owned<0||!Number.isSafeInteger(a.need)||a.need<=0||
    execute&&a.owned<a.need)return null
  return {mode:'unlock',target:role.name,element:plan.guide.element,material:a.material,need:a.need,owned:a.owned,execute}
}

export function stepRequest(plan,args,now=Date.now()){
  if(args.previewUnlock!==undefined&&args.previewUnlock!==false){
    const read=unlockRequest(plan,false)
    if(!read||args.previewUnlock!==true||args.execute||args.flexible||args.previewSelection||args.maxClues||
      args.target!==undefined&&args.target!==plan.character)throw Error('仅可只读预览已核实的追忆目标')
    return read
  }
  const {target,flexible=target===undefined,execute=false,maxClues=0,maxRounds=1,stockOnly=false,firstCopy=false,onlyMode,
    refill=flexible&&!stockOnly&&!onlyMode}=args
  if(typeof flexible!=='boolean')throw Error('灵活模式参数错误')
  if(typeof firstCopy!=='boolean')throw Error('首件模式参数无效')
  if(!flexible)return requestFor(plan,args,now)
  validateStep(plan,{execute,maxClues,maxRounds,refill})
  const items=[plan.role,...plan.weapons,...plan.mods]
  if(target!==undefined&&items.filter(x=>x.name===target).length!==1)throw Error('请使用计划内唯一目标全名')
  const candidates=[]
  for(const item of items){
    if(item.rarity&&(item.goal!==10||item.owned==null))continue
    // Even a read-only recommendation must correspond to a verified, unfinished goal.
    let route
    // firstCopy limits MOD farming. It must not hide a verified role or
    // weapon deficit when the whole plan was requested.
    try{route=requestFor(plan,{target:item.name,execute:true,refill,stockOnly,firstCopy:!!item.rarity&&firstCopy,onlyMode,maxClues,maxRounds},now)}
    catch{continue}
    const priority=item.name===target?0:item.letters>0?1:2
    candidates.push({priority,hasStock:item.letters>0,route:{...route,execute}})
  }
  if(!candidates.length)throw Error('本计划暂无已核实的商店密函缺口，先复核库存和铸造')
  const prioritizeStock=execute&&!maxClues&&candidates.some(x=>x.hasStock)
  const routes=candidates.filter(x=>!prioritizeStock||x.hasStock).sort((a,b)=>a.priority-b.priority).map(x=>x.route)
  return {...routes[0],routes}
}

export async function stepTool(args) {
  const resolved=await resolveBuild({character:args.character})
  const plan=planFromBuild(resolved),request=stepRequest(plan,args)
  return {...request,character:plan.character,refreshPlan:()=>savePlan(planFromBuild(resolved)),
    verifyRenewal(selected){
      const live=requestFor(planFromBuild(resolved),{target:selected.target,execute:true,
        maxClues:selected.maxClues,maxRounds:selected.maxRounds,refill:selected.refill,
        stockOnly:selected.stockOnly,firstCopy:selected.firstCopy,onlyMode:selected.onlyMode})
      if(live.kind!==selected.kind||live.element!==selected.element||
        live.root!==selected.root||JSON.stringify(live.gap)!==JSON.stringify(selected.gap))
        throw Error('整点后毕业目标或材料缺口已变化，需重新核实')
    },
    verifyAfterQueue(){
      // A long queue may outlive a recipe check or a material deficit.
      if(request.execute&&JSON.stringify(stepRequest(planFromBuild(resolved),args))!==JSON.stringify(request))
        throw Error('排队期间毕业目标或材料缺口已变化，需重新核对计划')
    }}
}
