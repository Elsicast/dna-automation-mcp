// Durable execution summaries. Never serialize the browser state, OCR, or a control request.
import {mkdirSync,readFileSync,writeFileSync,renameSync,rmSync,readdirSync,rmdirSync,existsSync,statSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {copyGap} from '../catalog/drop-rates.mjs'

export const progressDir=fileURLToPath(new URL('../../data/progress.local/',import.meta.url))
const names={unlock:'追忆解锁角色',purchase:'兑换密函',letter:'使用密函出战',upgrade:'升级或增幅',refill:'补线索出战'}
const flags={purchase:'pendingPurchase',letter:'pendingLetter',upgrade:'pendingUpgrade',refill:'pendingRefill'}
const labels={running:'进行中',completed:'已完成',paused:'已暂停',interrupted:'已中断',review:'待核对',checked:'已复查',blocked:'仍有缺口',stopped:'已停止'}
const reasons={budget:'达到线索预算',limit:'达到场次上限',insufficient:'线索不足',rotation:'等待轮换',
  unavailable:'暂无商店入口',no_wing:'没有合适的羽翼本',base_currency:'基础升级需要其他货币',
  amp_currency:'增幅需要普通材料和金币',materials:'须复核可用重复件'}
export function failure(error='',fallback='未确认任务完成，请检查最近一次结算'){
  if(['未能核对密函全名与库存','线索数核对失败','进度缺少库存或余额'].includes(error))return error
  if(error==='云游戏因长时间未操作断开连接'||error==='自动轮次未等到驱离结算')return error
  if(['追忆角色、按钮或数量未核实','追忆需求已变化','追忆材料或持有数未核实','追忆库存已变化',
      '追忆数量不足或库存已变化','角色列表未定位到目标全名','角色筛选未核实'].includes(error))return error
  if(error==='金羽翼补刷结算或线索增量未核实，需只读复查')return error
  if(/^(?:扼守|探险)机关定位停止，(?:绕障后仍受阻|未到达交互范围|台阶路线未确认|机关定位超时|小地图位置未变化|视野方向或目标不稳定|未找到目标文字和标记)$/.test(error))return error
  if(error==='密函自动轮次长时间未见战斗恢复或结算')return error
  if(/^无法核实自动轮次，目标追加 \d{1,2} 次，读到 (?:\d{1,2}|未知)，未出战$/.test(error))return error
  if(/^魔之楔奖励(?:全名未核实|持有数未核实|或数量核对失败)$/.test(error))return error
  if(error==='未确认适用属性'||error==='无法核对魔之楔适用类型'||error==='未找到对应属性，已停止')return error
  if(['用户已接管浏览器','已停止','后台任务已停止'].includes(error))return error
  if(['整备与库存件数不一致','无法确定本次增幅素材件数','增幅所需件数与当前等级不符',
    '未识别增幅素材计数行','未核实基础升级所需资源数量','单件基础资源用量超过本次上限',
    '素材并非可核验的 +0 金色重复件','未能核实提升后的等级与件数，未重试',
    '无法定位同名、同属性、最高等级的金色魔之楔','已选素材与逐件核对的卡片不符',
    '拒绝状态不明、异名、异属性、强化过或受保护的增幅素材','无法确认角色属性筛选',
    '增幅按钮或素材数量不符','未核实消耗当前所选素材的增幅确认弹窗','增幅确认弹窗已变化',
    '增幅已选槽位未核实','增幅素材勾选状态未核实','未确认增幅选中件数逐一增加',
    '持有等级的零级读数不一致','有一档等级未读清，暂停消费','购买窗口的密函名不一致',
    '增幅所需材料和金币未核实','增幅材料或金币超出本次上限'].includes(error))return error
  if(/无法识别密函持有数/.test(error))return '密函列表库存读数不一致，需核对库存和余额'
  if(/自动轮次设置时关卡或配队变化/.test(error))return '自动轮次设置时关卡或配队变化，未出战'
  if(/自动轮次/.test(error))return '自动轮次设置或结算未核实'
  if(/引信|大烟花/.test(error))return '未核实调停机关、引信位置或击破状态'
  if(/遁逃|魔灵|撤离点/.test(error))return '未核实调停配队或魔灵支援撤离'
  if(/突破材料|调停部件|材料持有数/.test(error))return '未核实突破材料或实际持有数'
  if(/密函报酬.*其他项/.test(error))return '密函报酬已勾选其他项，未确认'
  if(/密函报酬.*未点击/.test(error))return '密函报酬未核实默认勾选，未确认'
  if(/未等到.*当前为 puzzle/.test(error))return '快速破解后仍停在连线页'
  if(/未能核对目标密函图标/.test(error))return '选函面板多帧未匹配到库存图标，未出战'
  if(['无法确认密函选择面板','无法确认目标密函选中边框','目标密函图标不唯一，未确认出战','密函选择已变化','已离开密函选择'].includes(error))return error
  if(/未能核对目标密函/.test(error))return '选函面板全名或数量未核实，未出战'
  if(/未等到 result/.test(error))return '未等到委托完成画面'
  if(/委托结算返回/.test(error))return '已见结算，返回页未识别，需复查库存和线索'
  if(/未返回主菜单|云端搜索框/.test(error))return '返回主菜单受阻，请先核对库存'
  if(/客户端中断|控制端已断开/.test(error))return '客户端中断'
  if(/排队达到/.test(error))return '云游戏排队达到上限，未进入游戏'
  if(/排队已中止/.test(error))return '云游戏排队已中止，未进入游戏'
  if(/排队期间毕业目标/.test(error))return '毕业计划发生变化，请复核缺口'
  if(/启动失败|未等到云游戏视频/.test(error))return '云游戏启动失败，尚未进入游戏'
  if(/配队/.test(error))return '未核实所选关卡的配队'
  if(/密函委托类别|密函目标关卡/.test(error))return '未核实当前密函委托或目标关卡'
  if(/接管|已停止$/.test(error))return '游戏控制已停止'
  if(/登录|验证|时长|设备/.test(error))return '请本人检查登录或云游戏状态'
  if(/进度|保存|EACCES|ENOSPC|EROFS/.test(error))return '进度写入或核验失败'
  if(/视频|重载|连接|浏览器|已有云游戏/.test(error))return '云游戏画面或连接不可用'
  if(/超时|未等到|时限/.test(error))return '等待游戏响应超时'
  return fallback
}
const count=n=>Number.isSafeInteger(n)&&n>=0
// A low or zero yield is valid with a complete settlement and verified wing.
function verifiedRefill(p,info,settled){
  const gain=info.balance-p.balance, wing=p.wing
  if(!count(p.balance)||!count(info.balance)||info.letters!==p.letters||gain<0||settled<1)return false
  if(wing&&wing.target!==p.target&&(info.owned!==p.owned||info.level!==p.level))return false
  if(gain>=10*settled)return true
  return settled===p.pendingCount&&p.finished-p.beforeIntentFinished===settled&&
    wing?.presetVerified===true&&wing.target?.startsWith('海妖之羽翼·鼓舞·')&&
    Number.isInteger(wing.level)&&wing.level>=-1&&wing.level<10&&
    ['扼守','探险','驱离'].includes(wing.mode)&&info.shop===true&&info.unit===10&&
    info.owned===p.owned&&info.level===p.level
}
function recordRefill(p,info){
  p.lastRefillGain=info.balance-p.balance
  p.cluesGained=(p.cluesGained??0)+p.lastRefillGain
}
// Bounded visual telemetry only. Never persist frames, OCR, or arbitrary browser fields.
const phases=new Set(['定位','台阶','落地','过桥','左转','重定位','小地图引导','绕障','受阻','接近机关','暴露引信',
  '操作机关','快速破解','已启动','画面未更新','绕障后仍受阻','台阶路线未确认','小地图位置未变化',
  '视野方向或目标不稳定','未找到目标文字和标记','未到达交互范围','机关定位超时'])
function navigationLog(nav){
  if(!nav||!['扼守','探险','调停'].includes(nav.mode)||!phases.has(nav.phase)||
    !count(nav.moves)||!count(nav.recoveries)||!Array.isArray(nav.history))return
  const point=v=>Array.isArray(v)&&v.length===3&&v.every(count)&&v[0]<1280&&v[1]<720&&v[2]<=100?v:null
  const score=v=>count(v)&&v<=100?v:0
  const history=nav.history.slice(-5).filter(r=>r&&phases.has(r.phase)&&
    ['w','wa','wd','s','sa','sd','a','d','f','click','wait'].includes(r.action)).map(r=>({
      phase:r.phase,action:r.action,ms:count(r.ms)?r.ms:undefined,jump:r.jump===true,
      source:['label','diamond'].includes(r.source)?r.source:undefined,
      goal:point(r.goal),mini:point(r.mini),key:score(r.key),word:score(r.word),
      plinth:r.plinth===undefined?undefined:score(r.plinth),
      heading:Number.isInteger(r.heading)&&Math.abs(r.heading)<=180?r.heading:null
    }))
  return {mode:nav.mode,phase:nav.phase,moves:nav.moves,recoveries:nav.recoveries,history,
    ...([1,2].includes(nav.quickAttempts)&&{quickAttempts:nav.quickAttempts})}
}
function rewardLog(r){
  const triple=(a,max)=>Array.isArray(a)&&a.length===3&&a.every(n=>count(n)&&n<=max)
  if(!r||!triple(r.checks,100)||!triple(r.bars,255)||![-1,0,1,2].includes(r.selected)||
     !count(r.attempt)||r.attempt>12)return
  return {selected:r.selected,checks:[...r.checks],bars:[...r.bars],attempt:r.attempt,confirmed:r.confirmed===true}
}
const slot=id=>typeof id==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)
const stamp=now=>new Date(now).toISOString()
const same=(a,b)=>a.mode===b.mode&&a.target?.replaceAll('·','')===b.target?.replaceAll('·','')&&
  a.kind===b.kind&&(!a.element||!b.element||a.element===b.element)

function write(dir,data) {
  const path=join(dir,data.job+'.json'),tmp=path+'.'+randomUUID()
  try {
    writeFileSync(tmp,JSON.stringify(data,null,2)+'\n',{mode:0o600,flag:'wx',flush:true})
    renameSync(tmp,path)
  } finally {rmSync(tmp,{force:true})}
}
function read(dir,job,now){
  if(!slot(job))throw Error('任务编号无效')
  let data
  try {data=JSON.parse(readFileSync(join(dir,job+'.json'),'utf8'))}
  catch(e){if(e.code==='ENOENT')return null;throw Error('任务进度损坏，请核对记录')}
  if(data.job!==job||!Object.hasOwn(labels,data.state)||!Number.isFinite(Date.parse(data.updatedAt)))
    throw Error('任务进度不完整，请核对记录')
  if(data.state==='running'){
    let stale=now-Date.parse(data.updatedAt)>90000
    try{process.kill(data.pid,0)}catch(e){if(e.code==='ESRCH')stale=true}
    if(stale){
      if(data.readOnly)return null
      data.state=data.pending?'review':'interrupted'
      data.lastStage=data.stage
      data.stage='进度已停止更新，需核对游戏状态'
    }
  }
  return data
}
function materialLog(p,m){
  if(!p.material)return
  const safe={...p.material}
  if(m&&m.name===safe.name&&m.need===safe.need)
    for(const key of ['before','owned','aims','shots','verifiedRounds'])if(count(m[key]))safe[key]=m[key]
  // A settlement survives a disconnect. Its loot is unknown until another
  // inventory reading, even if the previous count is still on screen.
  if(safe.name&&count(safe.verifiedRounds)&&safe.verifiedRounds!==p.rounds){
    delete safe.gained
    delete safe.enough
  }else if(count(safe.before)&&count(safe.owned)&&safe.owned>=safe.before){
    safe.gained=safe.owned-safe.before
    safe.enough=safe.owned>=safe.need
  }
  p.material=safe
}

function summary(data){
  if(!data)return null
  const {pid,...p}=data
  if(p.mode==='graduation'){
    delete p.run
    delete p.base
    delete p.buildHash
    delete p.retries
    delete p.inspected
    p.remainingRounds=p.maxRounds===null||['letter','refill'].includes(p.pending)?null:p.maxRounds-p.rounds
    p.remainingClues=p.maxClues===null||p.pending==='purchase'?null:p.maxClues-p.spent
    p.lettersOpened=p.rounds-p.refillRounds-(p.materialRounds??0)
    p.summary=p.character+'毕业'+labels[p.state]+'，配卡 '+p.met+'/'+p.slots+'，已核实 '+p.rounds+
      (p.maxRounds===null?'':'/'+p.maxRounds)+' 场，密函 '+p.lettersOpened+' 封，补线索 '+p.refillRounds+
      ' 场，突破材料 '+(p.materialRounds??0)+' 场，花费 '+p.spent+(p.maxClues===null?'':'/'+p.maxClues)+' 线索，补得 '+p.cluesGained+
      (p.pending?'，'+names[p.pending]+'待核实':'')+
      (p.pending==='letter'&&p.observedWave&&!p.stage.includes('当前轮次')?
        '，最近看到'+p.lastMode+'第 '+p.observedWave+'/'+p.pendingCount+' 波':'')+'。'+p.stage
    if(p.state!=='running'&&p.state!=='completed')p.next='继续原任务用 graduation_run，传原角色、execute=true 和 resume='+p.job+'。先核对未确认操作，沿用原总额度。'
    if(p.recheck?.intervention)p.next='主 Agent 立即介入，核对原回执、失败画面和最新库存，排障后只读核账。禁止重放或原样循环续跑。'+p.next
    if(p.state==='blocked'&&p.rootActivation&&!p.pending&&!p.active){
      const a=p.rootActivation
      p.next='执行代理按 docs/root-check.md 实机核对'+p.character+'从 '+a.from+' 到 '+a.to+' 溯，仅消耗'+a.material+
        ' × '+a.need+'。条件相符直接激活，无需再次询问。核实新溯源和余量，更新私有记录及下一级需求，结果不明只复查不重按。'+p.next
    }else delete p.rootActivation
    return p
  }
  if(p.readOnly)return {...p,summary:'只读核对 '+p.target+'。'+p.stage}
  // Older checked records kept the timestamp of the pre-battle observation.
  if(p.state==='checked')p.verifiedAt=p.updatedAt
  const unsettled=p.pending
  p.remainingRounds=p.dailyComplete||p.material?.enough?0:['letter','refill'].includes(unsettled)?null:Math.max(0,p.maxRounds-p.rounds)
  p.remainingClues=unsettled==='purchase'?null:Math.max(0,p.maxClues-p.spent)
  const mode=p.mode==='daily'?'日常':p.mode
  const target=(p.character?p.character+' · ':'')+(p.element?p.element+'属性':'')+(p.target||mode)
  const unit=p.mode==='sample'?'封':['扼守','探险','角色突破'].includes(p.mode)?'波':'场'
  p.summary=target+(p.mode==='sample'?'掉率采样':'')+labels[p.state]+(p.mode==='daily'?'，已结算 '+p.rounds+' 场，上限 3 场':'，已核实 '+p.rounds+'/'+p.maxRounds+' '+unit)+
    (p.target?(p.stockOnly&&!p.spent?'，本次未购买':'，已花 '+p.spent+(p.maxClues?'/'+p.maxClues:'')+' 线索'):'')+
    (count(p.letters)?'，库存密函 '+p.letters+' 封':'')+(p.level>=0&&count(p.level)?'，最高 +'+p.level:'')+
    (unsettled?'，'+names[unsettled]+'待核实':'')+'。'+p.stage
  if(p.upgradeOnly){
    p.remainingRounds=0
    p.summary=target+'单件强化'+labels[p.state]+(count(p.level)?'，最高 +'+p.level:'')+
      (count(p.owned)?'，持有 '+p.owned+' 件':'')+'，已核实 '+p.upgrades+' 次提升'+
      (unsettled?'，升级结果待核实':'')+'。'+p.stage
    if(p.state==='review')p.next='先只读核实等级与持有件数，禁止重复提交。'
    return p
  }
  if(p.material?.name&&count(p.material.owned))
    p.summary+='。'+p.material.name+' '+p.material.owned+'/'+p.material.need+
      (count(p.material.gained)?'，增加 '+p.material.gained:'，结算后库存待复查')
  if(p.state==='review')p.next='先对同一目标只读核对库存、余额和等级，禁止重复提交。'
  else if(p.remainingRounds===0&&p.state==='checked')p.next='本次场次已用完，复查已记账，勿重放这笔操作。'
  else if(p.state==='interrupted'||p.state==='checked')p.next='按最新游戏状态复查剩余场次和预算，不自动续跑。'
  if(p.character && ['mod','asset'].includes(p.mode) && !unsettled && p.state!=='running'){
    p.nextCheck={character:p.character,flexible:true,execute:false}
    p.next=(p.next??'')+(p.parent?'按毕业任务 '+p.parent+' 查询总进度。':'继续整套计划用 graduation_run。仅查本小时备选时用 graduation_step。')
  }
  if(p.refillRounds>0){
    p.summary+='。其中金羽翼补线索 '+p.refillRounds+' 场，密函 '+(p.rounds-p.refillRounds)+' 场'+
      (count(p.cluesGained)?'，补得 '+p.cluesGained+' 线索':'')
    if(p.wing)p.summary+='。最近补刷'+p.wing.element+'属性「'+p.wing.target+'」Lv.'+p.wing.stageLevel+' '+p.wing.mode
  }
  if(p.reward?.confirmed&&p.reward.selected===0)p.summary+='。脚本已确认第一项报酬'
  if(p.failure&&!p.stage.includes(p.failure))p.summary+='。'+(p.state==='checked'?'复查前':'')+(p.lastMode??'')+
    (p.failure==='客户端中断'&&p.reward?.confirmed&&p.finished?'结算后客户端中断':'中断原因是'+p.failure)
  if(p.firstCopy&&p.mode==='mod'&&count(p.owned))p.summary+='。成品持有 '+p.owned+' 件'+
    (['completed','checked'].includes(p.state)&&p.rounds>p.refillRounds&&!p.owned?'，尚未获得首件':'')
  return p
}

export function latestProgress({job,character,match=()=>true,includeReadOnly=false}={},dir=progressDir,now=Date.now()){
  let last=job===undefined?undefined:read(dir,job,now)
  if(job!==undefined&&(!last?.target||last.readOnly||last.mode==='graduation'))return summary(last)
  let files
  try{files=readdirSync(dir)}catch(e){if(e.code==='ENOENT')return null;throw e}
  const attempts=[]
  for(const name of files){
    if(!name.endsWith('.json')||!slot(name.slice(0,-5)))continue
    const p=read(dir,name.slice(0,-5),now)
    if(!p||p.readOnly&&!includeReadOnly||character&&character!==p.character||!match(p))continue
    if(p.target&&(p.lastMode||p.spent>0||p.refillRounds>0))attempts.push(p)
    if(job===undefined&&(!last||p.updatedAt>last.updatedAt))last=p
  }
  const result=summary(last)
  if(last?.target&&!last.readOnly&&last.mode!=='graduation'){
    const previous=attempts.filter(p=>p.job!==last.job&&same(p,last)&&p.updatedAt<=last.startedAt)
      .sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).slice(0,2)
    if(previous.length)result.previousAttempts=previous.map(({job,updatedAt,lastMode,rounds,spent,failure,state,trial,refillRounds,cluesGained})=>
      ({job,updatedAt,lastMode,rounds,spent,failure,state,...(refillRounds>0&&{refillRounds,cluesGained}),
        ...(trial?.selection?.startsWith('手动')&&{manual:true})}))
    const prior=previous[0]
    if(last.firstCopy&&last.stockOnly&&prior?.firstCopy&&prior.character===last.character&&
       prior.spent>0&&!prior.pending&&prior.letters>0&&!prior.rounds)
      result.summary+='。上次同目标购买已花 '+prior.spent+' 线索'
  }
  return result
}

export function progressStatus(args={},dir=progressDir,now=Date.now()){
  const progress=latestProgress({match:p=>!p.parent,...args,includeReadOnly:true},dir,now)
  return progress?{running:progress.state==='running',progress}:{running:false}
}

// A second MCP process can see a read-only queue without replacing the last
// execution record or interfering with an unresolved transaction.
export function previewQueue(job,options,update,{dir=progressDir,clock=Date.now}={}){
  if(!slot(job))throw Error('任务编号无效')
  if(!update){
    rmSync(join(dir,job+'.json'),{force:true})
    return
  }
  const {stage,queue}=update
  const {target,mode,kind,element}=options
  const data={job,pid:process.pid,readOnly:true,mode,kind,element,target,
    startedAt:queue.startedAt,updatedAt:stamp(clock()),state:'running',stage,queue}
  mkdirSync(dir,{recursive:true,mode:0o700})
  write(dir,data)
  return summary(data)
}

// Atomically publish a nonempty directory. Reclaim only the previous owner's
// named marker, so another process cannot accidentally delete a new owner's lock.
function acquire(dir,job,now){
  mkdirSync(dir,{recursive:true,mode:0o700})
  const lock=join(dir,'active'),temp=join(dir,'starting-'+job)
  mkdirSync(temp,{mode:0o700})
  try{
    writeFileSync(join(temp,job),'',{mode:0o600})
    if(existsSync(lock)){
      const [owner]=readdirSync(lock)
      if(owner){
        const previous=read(dir,owner,now)
        if(previous?.state==='running'||!previous&&now-statSync(join(lock,owner)).mtimeMs<90000)
          throw Error('已有 DNA 任务在执行，请先查 status')
        rmSync(join(lock,owner))
      }
    }
    renameSync(temp,lock)
  }finally{rmSync(temp,{recursive:true,force:true})}
  return ()=>{if(!existsSync(join(lock,job)))throw Error('任务已切换，暂停执行')}
}

function release(dir,job){
  const lock=join(dir,'active')
  rmSync(join(lock,job))
  try{rmdirSync(lock)}catch(e){if(!['ENOENT','ENOTEMPTY'].includes(e.code))throw e}
}
export const progressStore={read,write,acquire,release,summary}

export class RunProgress {
  constructor(job,options,{dir=progressDir,clock=Date.now,parent}={}){
    if(!slot(job))throw Error('任务编号无效')
    this.dir=dir
    this.clock=clock
    const now=clock()
    const {mode,kind,element,target,character,maxClues=0}=options
    const maxRounds=mode==='daily'?3:options.maxRounds??options.waves
    this.data={job,mode,kind,element,target,character,pid:process.pid,startedAt:stamp(now),updatedAt:stamp(now),
      ...(options.gap&&{assetGap:options.gap.need-options.gap.owned}),
      ...(options.upgradeOnly&&{upgradeOnly:options.upgradeOnly}),
      ...(options.stockOnly&&{stockOnly:true}),...(options.firstCopy&&{firstCopy:true}),...(options.onlyMode&&{onlyMode:options.onlyMode}),
      ...(options.refill!==undefined&&{refill:options.refill}),
      state:'running',stage:'准备启动',maxClues,maxRounds,rounds:0,finished:0,spent:0,upgrades:0,refillRounds:0}
    if(['调停','角色突破'].includes(mode)){
      this.data.material={name:options.material,need:options.need}
      this.data.materialRounds=0
    }
    if(target&&latestProgress({match:p=>p.state==='review'&&same(p,this.data)},dir,now))
      throw Error('该目标有未确认操作，请先执行同一目标的只读检查并核对剩余预算')
    if(parent){
      this.data.parent=parent.id
      this.assertOwner=parent.assertOwner
    }else this.assertOwner=acquire(dir,job,now)
    try {write(dir,this.data)}catch(e){this.release();throw e}
  }
  release(){
    this.assertOwner()
    if(!this.data.parent)release(this.dir,this.data.job)
  }
  get view(){return summary(this.data)}
  update({stage,finished,info,checkpoint,route,selection,rotations,queue,navigation,reward,material,renew,previousUntil}={}){
    const old=this.data
    if(old.state!=='running')throw Error('任务已结束')
    const now=this.clock(),p={...old}
    if(now-Date.parse(old.updatedAt)>90000)throw Error('进度心跳超时，暂停执行')
    if(route){
      if(old.stockOnly&&!route.stockOnly||old.firstCopy&&route.mode!=='asset'&&!route.firstCopy||
          old.refill===false&&route.refill||old.onlyMode&&old.onlyMode!==route.onlyMode)
        throw Error('轮换不能变更库存限制或指定玩法')
      const started=old.selection||old.verifiedAt||old.finished||old.rounds||old.spent||old.upgrades
      if(!old.target||old.pending||!renew&&started||checkpoint||!selection||selection.target!==route.target||!route.execute||
        route.maxClues>old.maxClues-old.spent||route.maxRounds>old.maxRounds-old.rounds)
        throw Error('已开始核实或执行，不能切换毕业目标')
      if(latestProgress({match:q=>q.state==='review'&&same(q,route)},this.dir,now))
        throw Error('备选目标有未确认操作，请先只读核对')
      const {mode,kind,element,target,maxRounds,maxClues}=route
      if(renew){
        const until=(Math.floor(now/3600000)+1)*3600000
        if(!Number.isSafeInteger(previousUntil)||previousUntil%3600000||previousUntil<=Date.parse(old.startedAt)||
          previousUntil>now||old.selection&&old.selection.validUntil!==previousUntil||
          selection.validUntil!==until||rotations?.[selection.kind]?.validUntil!==until||
          !maxRounds||old.finished>old.rounds)throw Error('整点、上一轮结果或剩余额度不符')
        p.rotation={state:'refreshed',count:(old.rotation?.count??0)+1,from:previousUntil,validUntil:until,
          previousTarget:old.target,previousMode:old.lastMode,action:selection.action,
          mode:rotations[selection.kind].stage?.mode,verifiedRounds:old.rounds,spent:old.spent}
        // Never carry the previous target's inventory into a new decision.
        for(const k of ['verifiedAt','letters','owned','level','balance','lastMode','wing','refillReason'])delete p[k]
      }else Object.assign(p,{maxRounds,maxClues})
      Object.assign(p,{mode,kind,element,target,selection,rotations})
      if(route.gap)p.assetGap=route.gap.need-route.gap.owned
      else delete p.assetGap
      if(route.firstCopy)p.firstCopy=true
      if(route.refill!==undefined)p.refill=route.refill
    }
    if(stage)p.stage=stage.slice(0,100)
    if(queue)p.queue=queue
    const nav=navigationLog(navigation)
    if(nav)p.navigation=nav
    const cards=rewardLog(reward)
    if(cards)p.reward=cards
    if(count(finished)&&finished>=old.finished&&finished<=old.maxRounds)p.finished=finished
    if(!p.target)p.rounds=p.finished
    if(p.material){
      p.materialRounds=p.rounds
      materialLog(p,material)
    }
    if(checkpoint&&!p.target&&checkpoint!=='wave')throw Error('未知的委托进度')
    if(checkpoint&&p.target){
      if(!info||!count(info.owned)||!count(info.letters)||!count(info.balance))throw Error('进度缺少库存或余额')
      if(!same(p,{...info,mode:p.mode})||!count(info.rounds)||info.rounds>p.maxRounds||info.rounds<p.rounds||
        !count(info.spent)||info.spent>p.maxClues||info.spent<p.spent)throw Error('进度与目标或预算不符')
      if(Object.hasOwn(names,checkpoint)){
        const size=info.batchSize??1
        if(!count(size)||size<1||size>100)throw Error('批次数量无效')
        const batch=p.mode==='mod'&&!p.firstCopy&&!p.stockOnly&&(p.parent||p.maxRounds===100)
        if(p.upgradeOnly){
          const u=info.pendingUpgrade,c=info.baseCost
          if(checkpoint!=='upgrade'||!p.verifiedAt||p.level!==info.level||p.owned!==info.owned||
            p.letters!==info.letters||p.balance!==info.balance||u?.from!==p.level||!count(p.level)||p.level>=10||
            (p.level<5?(p.baseCost||p.upgrades||u.to!==5||u.materials!==0||
              !count(c?.material)||!c.material||c.material>p.upgradeOnly.material||
              !count(c?.coins)||!c.coins||c.coins>p.upgradeOnly.coins):
              (u.to!==p.level+1||u.materials!==[1,1,2,2,3][p.level-5]||p.owned<=u.materials)))
            throw Error('只升级的操作、库存或资源上限不符')
          if(p.level<5)p.baseCost={material:c.material,coins:c.coins}
          else{
            const fee=info.amplifyPreview
            if(!fee||fee.from!==p.level||fee.to!==u.to||!count(fee.material)||!fee.material||
              !count(fee.coins)||!fee.coins||fee.material+(p.ampMaterial??0)>(p.upgradeOnly.ampMaterial??0)||
              fee.coins+(p.ampCoins??0)>(p.upgradeOnly.ampCoins??0))
              throw Error('增幅材料或金币超出本次上限')
            p.ampIntent={material:fee.material,coins:fee.coins}
          }
        }
        if(p.parent){
          if(!p.verifiedAt||p.letters!==info.letters||p.owned!==info.owned||p.balance!==info.balance||
            p.level!==info.level||!info.shop||info.unit!==10)throw Error('毕业任务的库存、报价或等级未核实')
          if(p.mode==='mod'&&['purchase','letter'].includes(checkpoint)&&
            !(copyGap({rarity:'金',goal:10,owned:p.owned,level:p.level})?.min>0))
            throw Error('未核实同名件缺口，禁止继续开函或购买')
          if(checkpoint==='upgrade')throw Error('毕业任务禁止花费其他货币或消耗主体')
          if(checkpoint!=='refill'&&(!['驱离','扼守','探险'].includes(info.stage?.mode)||
            info.presetVerified!==true||!info.validUntil||(checkpoint==='purchase'?info.balance<10:info.letters<1)))
            throw Error('毕业任务出战、库存或购买条件不符')
        }
        if(p.stockOnly&&checkpoint!=='letter')throw Error('只允许使用库存密函')
        if(checkpoint==='refill'&&(p.refill===false||(p.firstCopy||p.parent)&&(
          !p.refill||!p.verifiedAt||p.letters!==info.letters||p.balance!==info.balance||
          !info.wing?.presetVerified||!['驱离','扼守','探险'].includes(info.wing.mode)||
          !Number.isInteger(info.wing.level)||info.wing.level < -1||info.wing.level>=10||
          !info.wing.target?.startsWith('海妖之羽翼·鼓舞·'))))throw Error('补线索未授权或金羽翼未核实')
        if(p.firstCopy&&p.mode==='mod'&&checkpoint!=='refill'&&(!['letter','purchase'].includes(checkpoint)||info.owned!==0||p.owned!==0||
          info.letters!==p.letters||checkpoint==='purchase'&&p.letters>0||
          !info.stage||!['驱离','扼守','探险'].includes(info.stage.mode)||p.onlyMode&&info.stage.mode!==p.onlyMode))
          throw Error('首件模式仅在缺件且玩法已核实时允许出战，库存用完才能购买')
        if(p.onlyMode&&(checkpoint==='refill'||checkpoint==='letter'&&p.onlyMode!==info.stage?.mode))
          throw Error('指定玩法与出战关卡不符')
        if(p.pending)throw Error('上一笔尚未核实')
        if(p.rotation&&!p.verifiedAt)throw Error('整点后尚未重新核实库存')
        if(!info[flags[checkpoint]]||info.spent!==p.spent||info.rounds!==p.rounds||
          checkpoint!=='upgrade'&&p.rounds+size>p.maxRounds||
          checkpoint==='purchase'&&((info.letters>0&&(!batch||info.letters!==p.letters||!p.verifiedAt))||
            info.letters+size>p.maxRounds-p.rounds||p.spent+10*size>p.maxClues||info.balance<10*size)||
          checkpoint==='letter'&&info.letters<size||
          ['letter','purchase'].includes(checkpoint)&&(p.firstCopy&&p.mode==='mod'&&size>1||
            p.mode==='asset'&&size>(p.assetGap??1))||
          size>1&&(!p.verifiedAt||p.letters!==info.letters||p.owned!==info.owned||p.balance!==info.balance))
          throw Error('待确认操作与已核实进度不符')
        p.pending=checkpoint
        if(checkpoint!=='upgrade'){
          p.pendingCount=size
          // The hour may change while the intent is in transit. In that case
          // the page checks the clock again before clicking and verifies no use.
          const hour=Math.floor(now/3600000)*3600000
          const inTransit=info.validUntil===hour&&Date.parse(old.updatedAt)<hour&&now-hour<20000
          if(info.validUntil!==undefined&&info.validUntil!==hour+3600000&&!inTransit)
            throw Error('密函委托已过期，未授权执行')
          p.intentUntil=info.validUntil
          if(checkpoint==='letter'){
            p.lastMode=info.stage?.mode
            delete p.reward
            delete p.navigation
          }
          p.beforeIntentFinished=p.finished
        }
        if(checkpoint==='upgrade'){
          const {from,to,materials}=info.pendingUpgrade
          p.upgrade={from,to,materials}
        }
      }else if(checkpoint==='unused'){
        if(!['letter','purchase','refill'].includes(p.pending)||!Number.isSafeInteger(p.intentUntil)||p.intentUntil>now||
          p.intentUntil<=Date.parse(p.startedAt)||p.intentUntil%3600000||p.finished!==p.beforeIntentFinished||
          info.rounds!==p.rounds||info.spent!==p.spent||info.owned!==p.owned||info.letters!==p.letters||
          info.level!==p.level||info.balance!==p.balance||!info.shop||info.unit!==10||
          Object.values(flags).some(k=>info[k]))throw Error('整点中断未核实，保留待核对记录')
        delete p.pending
        p.unusedAfterRefresh=(p.unusedAfterRefresh??0)+1
        p.verifiedAt=stamp(now)
      }else if(checkpoint==='verified'){
        if(info.pendingPurchase||info.pendingLetter||info.pendingUpgrade||info.pendingRefill)throw Error('尚未核实此次结果')
        const size=p.pendingCount??1,rounds=info.rounds-p.rounds
        const partial=p.pending==='letter'&&p.intentUntil&&p.intentUntil<=now
        if(info.spent!==p.spent+(p.pending==='purchase'?10*size:0)||
          (partial?rounds<1||rounds>size:rounds!==(['letter','refill'].includes(p.pending)?size:0))||
          p.pending==='purchase'&&(info.letters!==p.letters+size||info.balance!==p.balance-10*size||info.owned!==p.owned)||
          p.pending==='letter'&&(info.letters!==p.letters-rounds||info.owned<p.owned||p.finished-p.beforeIntentFinished>rounds)||
          p.pending==='upgrade'&&(info.level!==p.upgrade.to||info.owned!==p.owned-p.upgrade.materials||
            p.upgradeOnly&&(info.balance!==p.balance||info.letters!==p.letters))||
          p.pending==='refill'&&(!verifiedRefill(p,info,size)||
            info.refillRounds!==p.refillRounds+size))throw Error('核实结果与进度不一致')
        if(p.pending==='refill')recordRefill(p,info)
        if(p.pending==='upgrade')settleUpgradeCost(p)
        p.verifiedAt=stamp(now)
        delete p.pending
        delete p.upgrade
      }else throw Error('未知进度节点')
      if(!p.pending){delete p.pendingCount;delete p.intentUntil;delete p.beforeIntentFinished}
      for(const key of ['rounds','spent','refillRounds','upgrades','letters','owned','level','balance','drops'])
        if(count(info[key])||key==='level'&&[null,-1].includes(info.level))p[key]=info[key]
      if(!p.element&&['暗','光','火','雷','水','风'].includes(info.element))p.element=info.element
      if(checkpoint==='refill'){
        p.refillReason=info.refillReason
        p.wing=info.wing
      }
    }
    const changed=p.stage!==old.stage||p.finished!==old.finished||checkpoint||route||p.queue?.state!==old.queue?.state||
      p.reward?.attempt!==old.reward?.attempt||p.reward?.confirmed!==old.reward?.confirmed||
      p.navigation?.quickAttempts!==old.navigation?.quickAttempts||
      p.navigation?.phase!==old.navigation?.phase||p.navigation?.moves!==old.navigation?.moves
    if(!changed&&now-Date.parse(old.updatedAt)<15000)return this.view
    if(changed)p.changedAt=stamp(now)
    p.updatedAt=stamp(now)
    this.assertOwner()
    write(this.dir,p)
    this.data=p
    return this.view
  }
  finish(result){
    const p={...this.data},outcome=result.mod?.outcome??result.asset?.outcome
    if(p.state!=='running')return this.view
    const nav=navigationLog(result.navigation)
    if(nav)p.navigation=nav
    const cards=rewardLog(result.reward)
    if(cards)p.reward=cards
    materialLog(p,result.material)
    if(!result.ok&&result.error)p.failure=failure(result.error)
    if(result.queue)p.queue=result.queue
    else if(p.queue&&p.queue.state!=='entered')p.queue={...p.queue,state:'interrupted'}
    p.lastStage=p.stage
    const queueStopped=['timeout','ended'].includes(p.queue?.state)
    p.state=p.pending?'review':result.ok?'completed':queueStopped||Object.hasOwn(reasons,outcome)?'paused':'interrupted'
    p.stage=p.pending?'操作结果未确认':outcome==='refilled'?'已核实金羽翼结算与余额，重新按缺口选本':
      result.ok?'已核对任务结果':reasons[outcome]||failure(result.error)
    if(!result.ok&&p.navigation&&p.navigation.phase!=='已启动')
      p.stage+='，'+p.navigation.mode+'机关最后阶段为'+p.navigation.phase
    if(p.mode==='daily')p.dailyComplete=result.dailyComplete===true
    p.changedAt=p.updatedAt=stamp(this.clock())
    this.assertOwner()
    try {write(this.dir,p);this.data=p}finally{this.release()}
    return this.view
  }
}

// Only a new, successful read-only inspection can clear an uncertain action.
// The old job stays terminal. A new call never inherits authority to spend.
// A read-only check after a disconnect can reconnect inside the original
// endless battle. Derive the observer only from a matching durable intent.
export function pendingBattle(options,dir=progressDir,now=Date.now()){
  if(options.execute!==false||!['mod','asset'].includes(options.mode))return
  const p=latestProgress({match:q=>q.state==='review'&&same(q,options)},dir,now)
  if(p?.pending==='letter'&&['探险','扼守'].includes(p.lastMode)&&p.navigation?.phase==='已启动'&&
      Number.isInteger(p.pendingCount)&&p.pendingCount>1&&p.pendingCount<=100)
    return {mode:p.lastMode,waves:p.pendingCount}
}

export function reconcile(options,info,dir=progressDir,now=Date.now()){
  if(options.execute!==false||info?.outcome!=='inspect'||info.target!==options.target||!info.shop||
    Object.values(flags).some(field=>info[field])||
    ![info.owned,info.letters,info.balance].every(count)||info.unit!==10)return
  const key={...options,element:info.element}
  if(options.mode==='mod'&&(!info.element||options.element&&info.element!==options.element||!Number.isInteger(info.level)))return
  if(options.mode==='asset'&&info.kind!==options.kind)return
  const last=latestProgress({match:p=>p.state==='review'&&same(p,key)},dir,now)
  if(!last)return
  const p=read(dir,last.job,now)
  const delta=info.letters-p.letters,paid=p.balance-info.balance,used=p.owned-info.owned
  const before=p.beforeIntentFinished??p.rounds
  const size=p.pendingCount??1,settled=p.finished-before
  if(!count(size)||size<1||size>100||!count(settled)||settled>size)return last
  const unchanged=delta===0&&paid===0&&used===0&&p.level===info.level&&p.finished===before
  // A stale frame immediately after submission cannot prove there was no
  // debit. In a campaign only a confirmed navigation failure is safe to
  // release on the first unchanged inspection.
  if(unchanged&&p.parent&&p.pending!=='upgrade'&&
      !(p.pending==='letter'&&['绕障后仍受阻','快速破解'].includes(p.navigation?.phase))){
    if(!p.sameStockAt){
      p.sameStockAt=stamp(now)
      write(dir,p)
    }
    if(now-Date.parse(p.sameStockAt)<5000)return last
  }else if(p.sameStockAt){
    delete p.sameStockAt
    write(dir,p)
  }
  if(!unchanged){
    if(p.pending==='purchase'&&delta===size&&paid===10*size&&used===0&&settled===0)p.spent+=paid
    else if(p.pending==='letter'&&delta<0&&-delta<=size&&-delta>=settled&&used<=0&&paid<=0){
      p.rounds-=delta
      p.drops=(p.drops??0)-used
    }
    else if(p.pending==='upgrade'&&delta===0&&(!p.upgradeOnly||paid===0)&&info.level===p.upgrade?.to&&used===p.upgrade.materials){
      settleUpgradeCost(p)
      p.upgrades++
    }
    else if(p.pending==='refill'&&verifiedRefill(p,info,settled)){
      recordRefill(p,info)
      p.refillRounds+=settled;p.rounds+=settled
    }
    else return last
  }
  if(p.rounds>p.maxRounds||p.spent>p.maxClues)return last
  p.finished=p.rounds
  if(unchanged&&p.pending==='upgrade'){
    if(p.upgrade?.from<5)delete p.baseCost
    delete p.ampIntent
  }
  p.stage=unchanged?'已复查，库存与操作前一致':p.pending==='refill'?
    '已复查金羽翼 '+settled+' 场，实得 '+(-paid)+' 线索':'已复查并计入核实的消耗'
  delete p.sameStockAt
  p.state='checked'
  p.verifiedAt=p.updatedAt=p.changedAt=stamp(now)
  for(const key of ['owned','letters','balance','level'])p[key]=info[key]
  delete p.pending
  delete p.pendingCount
  delete p.upgrade
  delete p.intentUntil
  delete p.beforeIntentFinished
  write(dir,p)
  return summary(p)
}

function settleUpgradeCost(p){
  if(!p.ampIntent)return
  p.ampMaterial=(p.ampMaterial??0)+p.ampIntent.material
  p.ampCoins=(p.ampCoins??0)+p.ampIntent.coins
  delete p.ampIntent
}
