import {randomUUID,createHash} from 'node:crypto'
import {existsSync,writeFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {BrowserRelay,BrowserJob,launch} from '../runtime/bridge.mjs'
import {progressDir,progressStore as store,latestProgress,failure} from '../runtime/progress.mjs'
import {planFromBuild,savePlan} from './graduation.mjs'
import {requestFor,unlockRequest} from './graduate-tools.mjs'
import {recordUnlock} from '../runtime/observations.mjs'
import {dispatch,limits} from './campaign-plan.mjs'

const stamp=t=>new Date(t).toISOString()
const counters=['rounds','refillRounds','materialRounds','cluesGained','spent','upgrades','drops']
const totals=p=>Object.fromEntries(counters.map(k=>[k,p[k]??0]))
const hash=build=>createHash('sha256').update(JSON.stringify(build)).digest('hex')
const stopFile=(dir,p)=>join(dir,p.job+'.'+p.run+'.stop')
const terminal=(state,stage)=>({state,stage})
const readLimit=3

// Only retry observations. A transport failure, takeover or login challenge
// must never be mistaken for an unreadable number.
const balanceError=message=>message==='线索数核对失败'||message==='进度缺少库存或余额'
function sessionFailed(result,session){
  if(result.expired||['queue','launch'].includes(result.failedAt)||result.closed===false&&!session.tabId)return true
  if(balanceError(result.error)||result.error==='未能核实线索扣除数，已停止且不重试')return false
  return /接管|已停止|登录|验证|时长|设备|进度|客户端|连接|浏览器|重载|视频|目标或缺口/.test(result.error)
}

export function stopCampaign({job},dir=progressDir,now=Date.now()){
  const p=store.read(dir,job,now)
  if(p?.mode!=='graduation')throw Error('没有对应的毕业任务')
  if(p.state!=='running')return {requested:false,progress:store.summary(p)}
  writeFileSync(stopFile(dir,p),'stop',{mode:0o600})
  return {requested:true,job,stage:'已请求停止，正在等待当前操作回执和清理'}
}

function initial(resolved,args,prior,now,id){
  const policy=limits(args),{character,build,origin}=resolved
  if(!args.execute||!build||!origin.verified||build.character!==character)
    throw Error('毕业执行需要经核对的当前构筑和 execute=true')
  const buildHash=hash(build)
  let p
  if(args.resume){
    p=prior
    if(p?.mode!=='graduation'||p.character!==character||buildHash!==p.buildHash)
      throw Error('恢复编号、角色或攻略版本不符，不继承旧任务')
    if(['completed','running'].includes(p.state))throw Error('任务已完成或仍在执行，请查 status')
    // Older receipts predate ordinary material missions.
    p.materialRounds??=0
    if(p.base)p.base.materialRounds??=0
    p.waves=args.waves??p.waves??policy.waves
    if(!Number.isInteger(p.waves)||p.waves<1||p.waves>100)throw Error('原任务批量异常')
    for(const k of Object.keys(policy))if(args[k]!==undefined&&p[k]!==policy[k])
      throw Error('恢复须沿用原任务总额度和补刷设置')
    if(!counters.every(k=>Number.isSafeInteger(p[k])&&p[k]>=0)||p.refillRounds+p.materialRounds>p.rounds||
        p.maxRounds!==null&&(!Number.isSafeInteger(p.maxRounds)||p.maxRounds<1)||
        p.maxClues!==null&&(!Number.isSafeInteger(p.maxClues)||p.maxClues%10)||typeof p.refill!=='boolean'||
        p.maxRounds!==null&&p.rounds>p.maxRounds||p.maxClues!==null&&p.spent>p.maxClues)
      throw Error('原总账异常，停止恢复')
  }else{
    p={job:id,mode:'graduation',character,buildHash,version:build.version,startedAt:stamp(now),
      ...policy,...totals({}),served:{},blocked:[],met:0,slots:0}
  }
  return {...p,recheck:undefined,rootActivation:undefined,autoUnlock:args.autoUnlock??p.autoUnlock??false,pid:process.pid,run:randomUUID(),updatedAt:stamp(now),state:'running',stage:'正在复核整套毕业计划',
    maxQueueMinutes:launch.limit(args.maxQueueMinutes??p.maxQueueMinutes),retries:{},inspected:[],waitUntil:null}
}

// The relay has one public id and one strictly increasing browser sequence.
// Segment receipts reuse the single-action journal under the parent's lock.
export class GraduationJob extends BrowserRelay {
  constructor(resolved,args,storage={}){
    super()
    this.dir=storage.dir??progressDir
    this.clock=storage.clock??Date.now
    this.storage=storage
    this.plan=storage.plan??(()=>planFromBuild(resolved,{includeProgress:false}))
    this.save=storage.save??savePlan
    this.session={}
    const now=this.clock()
    const prior=args.resume&&store.read(this.dir,args.resume,now)
    const p=this.data=initial(resolved,args,prior,now,this.id)
    this.id=p.job
    const owner=store.acquire(this.dir,this.id,now)
    this.assertOwner=()=>{
      owner()
      const record=store.read(this.dir,this.id,this.clock())
      if(record?.run!==p.run||record.state!=='running'&&!this.expired)throw Error('毕业任务锁或心跳已失效')
    }
    try{
      if(prior&&store.read(this.dir,this.id,now)?.run!==prior.run)throw Error('任务已由另一连接恢复，请查 status')
      store.write(this.dir,p)
      this.progress=store.summary(p)
    }catch(e){store.release(this.dir,this.id);throw e}
    this.done=this.run().then(end=>this.finish(end),()=>this.finish(terminal('interrupted','任务异常中断，请先核对总账')))
  }

  stopped=()=>this.expired||this.cancelled||existsSync(stopFile(this.dir,this.data))

  async next(response){
    // The ledger id survives a restart. The browser sequence belongs only
    // to this invocation, so a late packet cannot advance a resumed job.
    if(response&&response.run!==this.data.run)throw Error('过期的毕业任务连接')
    const msg=await super.next(response)
    return msg.done?msg:{...msg,run:this.data.run}
  }

  get relayProgress(){
    // A poll only needs the changing totals. Keep the complete agenda on disk,
    // in status and in the terminal receipt.
    const {stage,summary,finished,rounds,spent,upgrades,pending,queue}=this.progress
    return {stage,summary,finished,rounds,spent,upgrades,pending,queue}
  }

  publish(fields={},save=false){
    this.assertOwner()
    const p=this.data
    Object.assign(p,fields,{updatedAt:stamp(this.clock())})
    store.write(this.dir,p)
    this.progress=store.summary(p)
    if(save)this.planFile=this.save({...this.plan(),progress:this.progress})
  }

  // Always add the segment counters to the immutable pre-segment baseline.
  // Reading the same receipt after a crash or a reconciliation is idempotent.
  account(child){
    const p=this.data
    if(!p.active||child.job!==p.active||child.parent!==p.job||!p.base)throw Error('子任务不属于本次毕业')
    const delta=totals(child)
    const {maxRounds=1,maxClues=10}=p.base
    if(delta.rounds>maxRounds||delta.spent>maxClues||
       p.maxRounds!==null&&p.base.rounds+delta.rounds>p.maxRounds||
       p.maxClues!==null&&p.base.spent+delta.spent>p.maxClues)throw Error('子任务超过剩余额度')
    for(const k of counters){
      const v=p.base[k]+delta[k]
      if(!Number.isSafeInteger(v)||v<p[k])throw Error('子任务计数倒退')
      p[k]=v
    }
    if(p.rounds<p.refillRounds+p.materialRounds||
      child.material&&(delta.spent||delta.upgrades||delta.materialRounds!==delta.rounds))
      throw Error('子任务超过剩余额度')
    for(const k of ['target','pending','pendingCount','lastMode','wing','queue','rotation','navigation','reward','failure'])
      p[k]=child[k]
    if(Number.isSafeInteger(child.balance))p.balance=child.balance
    if(p.pending!=='letter')delete p.observedWave
    if(child.material){
      p.target=child.material.name
      p.material=child.material
      p.lastMode=child.mode
    }
    p.finished=p.base.rounds+(child.finished??0)
  }

  seal(child){
    const p=this.data
    if(child){
      this.account(child)
      if(child.pending||child.state==='running')throw Error('不能结清待核对的操作')
      p.lastJob=child.job
      if(child.lastRefillGain===0)
        p.skipRefillUntil=(Math.floor(this.clock()/3600000)+1)*3600000
      if(child.lastMode==='扼守'&&child.rounds>child.refillRounds)delete p.guardBlockedUntil
      if(child.rounds||child.upgrades)p.served[p.target]=p.rounds+1
    }
    delete p.active
    delete p.base
    delete p.pending
    this.publish({stage:'已核对本段，重新计算缺口'},true)
  }

  defer(target,reason){
    const p=this.data
    const count=p.inspected.includes(target)?2:1
    p.retries[target]={count,reason}
    this.publish({stage:'暂记「'+target+'」'+reason+'，检查其他目标'})
  }

  async segment(request,readOnly=false){
    const p=this.data,now=this.clock(),id=randomUUID()
    if(this.stopped())throw Error('停止执行')
    const unlocking=request.mode==='unlock'
    const verify=selected=>{
      if(unlocking){
        if(!p.autoUnlock||p.pending||p.active||p.unlock||request.target!==p.character||
            JSON.stringify(unlockRequest(this.plan(),true))!==JSON.stringify(request))
          throw Error('追忆目标或缺口已变化')
        return
      }
      if(selected.material){
        const part=this.plan().breakthrough?.materials.find(x=>x.name===selected.material)
        if(!part||part.mode!==selected.mode||part.element!==selected.element||part.need!==selected.need||part.missing===0)
          throw Error('突破目标或缺口已变化')
        return
      }
      const live=requestFor(this.plan(),{target:selected.target,execute:true,maxClues:selected.maxClues,
        maxRounds:selected.maxRounds,refill:selected.refill},this.clock())
      if(live.kind!==selected.kind||live.element!==selected.element||live.root!==selected.root||
         JSON.stringify(live.gap)!==JSON.stringify(selected.gap))throw Error('毕业目标或缺口已变化')
    }
    const input={...request,character:p.character,maxQueueMinutes:p.maxQueueMinutes,verifyRenewal:verify,
      verifyAfterQueue:()=>{if(!readOnly)for(const r of request.routes??[request])verify(r)}}
    const target=unlocking?request.target:request.material??request.target
    const stage=(readOnly?'只读复查「':'本段优先「')+target+'」'
    if(unlocking&&readOnly&&request.execute!==false)throw Error('持有状态复查仅允许只读')
    if(unlocking&&!readOnly)verify(request)
    else if(!readOnly){
      if(p.active||p.pending||!request.execute)throw Error('仍有未结清的操作')
      p.active=id
      const routes=request.routes??[request]
      p.base={...totals(p),maxRounds:Math.max(...routes.map(r=>r.maxRounds??r.waves)),
        maxClues:Math.max(...routes.map(r=>r.maxClues??0))}
    }
    this.publish({stage,current:target,waitUntil:null,queue:undefined},true)
    let last=now
    const options={dir:this.dir,clock:this.clock,observations:this.storage.observations,id,
      parent:this,relay:this,session:this.session,cancelled:this.stopped,onProgress:(child,update)=>{
        if(unlocking&&update.checkpoint){
          if(readOnly)throw Error('只读核对不能提交追忆')
          verify(request)
          const {material,owned,need}=request
          if(this.stopped()||update.checkpoint!=='unlock'||update.info?.target!==target||
             update.info.material!==material||update.info.owned!==owned||update.info.need!==need)
            throw Error('追忆提交凭据不符')
          this.publish({pending:'unlock',target,unlock:{target,element:request.element,material,owned,need,requestedAt:stamp(this.clock())},
            stage:'已登记追忆，等待核对持有状态和碎片消耗'},true)
          return
        }
        if(!readOnly&&!unlocking)this.account(child)
        const stage=child.stage??'核对游戏状态'
        const hud=stage.match(/^(探险|扼守)当前轮次 (\d{1,3})\/(\d{1,3})，结算后核对扣函$/)
        const advanced=p.pending==='letter'&&hud&&hud[1]===p.lastMode&&Number(hud[3])===p.pendingCount&&
          Number(hud[2])<=p.pendingCount&&Number(hud[2])>(p.observedWave??0)
        if(advanced)p.observedWave=Number(hud[2])
        const save=!!(update.checkpoint||update.selection||child.queue?.state!==this.progress.queue?.state||advanced)
        if(save||stage!==p.stage||this.clock()-last>=15000){
          this.publish({stage,queue:child.queue,current:child.target??target},save)
          last=this.clock()
        }
      }}
    const create=this.storage.create??((input,options)=>new BrowserJob(input,options))
    this.child=create(input,options)
    const result=await this.child.done
    this.child=null
    if(this.result||this.expired)throw Error('任务已过期')
    if(result.recordWarning)throw Error('账本或库存未保存')
    this.cleanup={closed:result.closed,ended:result.ended,exitError:result.exitError}
    return result
  }

  async waitForRead(target,reason,attempt){
    const delay=5*2**(attempt-1)
    this.data.recheck={target,reason,attempt}
    await this.wait(this.clock()+delay*1000,
      '「'+target+'」'+reason+'，'+delay+' 秒后只读复查')
  }

  intervene(target,reason,result){
    const p=this.data, info=result.asset??result.mod
    const lastError=failure(result.error,reason)
    const observed={}
    if(info?.target===target)for(const key of ['letters','owned','balance'])
      if(Number.isSafeInteger(info[key])&&info[key]>=0)observed[key]=info[key]
    p.recheck={target,reason,attempt:readLimit,intervention:true,lastError,observed}
    return terminal(p.pending?'review':'interrupted',
      '「'+target+'」连续 '+readLimit+' 次只读复查仍未核实，需主 Agent 介入。'+lastError)
  }

  async recover(){
    const p=this.data
    let child=store.read(this.dir,p.active,this.clock())
    if(!child){
      // A crash between recording the id and creating the segment is safe
      // only if no counter or intent could have been acknowledged.
      if(p.pending||!p.base||counters.some(k=>p[k]!==p.base[k]))throw Error('缺少回执')
      this.seal()
      return
    }
    this.account(child)
    const pending=child.pending
    const until=child.intentUntil
    const planned=child.pendingCount, before=child.rounds
    if(pending){
      this.publish({stage:'先只读复查「'+child.target+'」的未确认操作'},true)
      const read=requestFor(this.plan(),{target:child.target})
      for(let attempt=1;!this.stopped();attempt++){
        const result=await this.segment(read,true)
        child=store.read(this.dir,p.active,this.clock())
        if(this.stopped()||result.exitError||result.ended===false&&!this.session.tabId||sessionFailed(result,this.session))
          return terminal('review','会话中断，保留原操作等待核对')
        if(result.ok&&!child.pending&&child.state==='checked')break
        if(child.pending!==pending||!['purchase','letter','refill'].includes(pending))
          return terminal('review','原操作仍待复查，未重放任何操作')
        const reason=pending==='purchase'?'到账数量与扣款待核对':
          pending==='refill'?'补刷结算与余额待核对':'出战结果与扣函待核对'
        if(attempt>=readLimit)return this.intervene(child.target,reason,result)
        await this.waitForRead(child.target,reason,attempt)
      }
      if(this.stopped())return terminal('review','停止复查，保留原操作')
    }
    delete p.recheck
    this.seal(child)
    // Guard approaches vary by map. Give the next spawn a chance before
    // routing the remaining letters away from this mode for this hour.
    if(pending==='letter'&&child.state==='checked'&&!child.rounds&&child.lastMode==='扼守'&&
        child.navigation?.phase==='绕障后仍受阻'&&until>this.clock()){
      if(p.guardBlockedUntil===until){
        p.skipGuardUntil=until
        this.publish({stage:'两次扼守绕障受阻，已核实未扣函，本小时改查其他密函玩法和金羽翼'},true)
      }else{
        p.guardBlockedUntil=until
        this.publish({stage:'扼守绕障受阻，已核实未扣函，按当前轮换再选一次关卡'},true)
      }
      return
    }
    if(pending==='letter'&&child.state==='checked'&&child.lastMode==='驱离'&&
        planned>1&&child.rounds-before===1&&until>this.clock()){
      p.skipDriveUntil=until
      this.publish({stage:'自动驱离仅扣一封，本小时改查其他密函玩法和金羽翼'},true)
      return
    }
    // All letters share the same puzzle. Only skip this mode after the
    // unchanged inventory was reconciled, and only for the failed rotation.
    if(pending==='letter'&&child.state==='checked'&&!child.rounds&&child.lastMode==='探险'&&
        child.failure==='快速破解后仍停在连线页'&&child.navigation?.quickAttempts===2){
      if(until>this.clock()){
        p.skipExploreUntil=until
        this.publish({stage:'探险快速破解未生效，已核实未扣函，本小时改查其他玩法和金羽翼'},true)
      }
      return
    }
    if(!child.rounds&&!child.upgrades&&child.state!=='completed'&&(!child.spent||pending==='letter'))
      this.defer(child.material?.name??child.target,child.failure??'原操作未核实产生进展')
  }

  async close(){
    if(this.session.close){
      const {closed,ended,exitError}=await this.session.close()
      this.cleanup={closed,ended,exitError}
    }
  }

  async wait(until,stage){
    this.publish({waitUntil:stamp(until),stage,current:null},true)
    await this.close()
    if(this.cleanup?.closed===false||this.cleanup?.exitError)throw Error('云游戏未退出')
    while(!this.stopped()){
      const ms=Math.min(15000,until-this.clock())
      if(ms<=0)break
      await this.request('dna_wait',{ms})
      this.publish()
    }
    if(this.data.rotationAt<=this.clock()){
      delete this.data.rotationAt
      delete this.data.rotationReason
    }
  }

  async verifyUnlock(){
    const p=this.data
    if(!p.unlock||p.unlock.target!==p.character||p.active)throw Error('追忆记录不符')
    const read=requestFor(this.plan(),{target:p.character})
    for(let attempt=1;!this.stopped();attempt++){
      const check=await this.segment(read,true)
      if(check.exitError||sessionFailed(check,this.session))return terminal('review','追忆后连接中断，等待复查')
      const info=check.asset
      let roster
      if(check.ok&&info&&!info.badge&&info.owned===p.unlock.owned-p.unlock.need){
        const inspect=await this.segment({mode:'unlock',target:p.character,element:p.unlock.element,
          material:p.unlock.material,need:p.unlock.need,owned:info.owned,execute:false},true)
        if(inspect.exitError||sessionFailed(inspect,this.session))return terminal('review','持有状态复查中断')
        if(inspect.ok)roster=inspect.unlock
      }
      if(check.ok&&recordUnlock(p.unlock,info,p.job,this.clock(),this.storage.accountFile,roster)){
        p.unlock.verifiedAt=stamp(this.clock())
        delete p.pending
        delete p.recheck
        this.publish({stage:'已核实追忆解锁和碎片扣除，重新核对溯源'},true)
        return
      }
      const reason='追忆结果与持有标记待核实'
      if(attempt>=readLimit)return this.intervene(p.character,reason,check)
      await this.waitForRead(p.character,reason,attempt)
    }
    return terminal('review','停止复查，保留原追忆记录')
  }

  async loop(){
    const p=this.data
    if(p.active){
      const stop=await this.recover()
      if(stop)return stop
    }
    if(latestProgress({match:q=>q.state==='review'&&(q.mode!=='graduation'||
        q.job!==p.job&&q.pending==='unlock'&&q.character===p.character)},this.dir,this.clock()))
      return terminal('review','存在其他任务的未确认操作，需先复查原目标')
    if(p.pending==='unlock'){
      const stop=await this.verifyUnlock()
      if(stop)return stop
    }
    let finalPass=false
    while(!this.stopped()){
      if(p.skipRefillUntil<=this.clock())delete p.skipRefillUntil
      if(p.skipExploreUntil<=this.clock())delete p.skipExploreUntil
      if(p.skipDriveUntil<=this.clock())delete p.skipDriveUntil
      if(p.guardBlockedUntil<=this.clock())delete p.guardBlockedUntil
      if(p.skipGuardUntil<=this.clock())delete p.skipGuardUntil
      const plan=this.plan()
      const {request,review,state,stage,wake,retry,...view}=dispatch(plan,p,this.clock())
      Object.assign(p,view)
      if(state){
        if(!finalPass&&state==='blocked'){
          finalPass=true
          this.publish({stage:'复查暂存的满溯、武器、配卡与铸造缺口'},true)
          continue
        }
        return terminal(state,stage)
      }
      finalPass=false
      if(wake){await this.wait(wake,stage);continue}
      if(retry){
        p.inspected.push(retry)
        delete p.retries[retry]
        continue
      }
      const result=await this.segment(request,review)
      if(request.mode==='unlock'){
        if(this.stopped()||result.exitError||sessionFailed(result,this.session))
          return terminal('interrupted','追忆时会话中断，保留进度')
        if(p.pending==='unlock'){
          const stop=await this.verifyUnlock()
          if(stop)return stop
        }else{
          p.inspected.push(request.target)
          this.defer(request.target,failure(result.error,'追忆页面未核实，未提交'))
        }
        continue
      }
      // A failed, read-only attribute lookup is local to that card. Only
      // classify it this way after a clean exit and no session failure.
      const attributeMiss=review&&result.error==='未找到对应属性，已停止'&&
        result.failedAt==='game'&&result.ended===true&&result.closed===true&&
        !result.exitError&&!result.expired&&!this.session.tabId&&!this.stopped()
      const sessionError=!attributeMiss&&sessionFailed(result,this.session)
      const globalError=sessionError||result.exitError
      const child=review?null:store.read(this.dir,p.active,this.clock())
      if(!review&&!child)throw Error('缺少子任务回执')
      if(!globalError&&!this.stopped()&&balanceError(result.error)&&!child?.pending){
        // The current segment has no outstanding intent. A delayed check
        // is always read-only, even if the original request allowed spending.
        const target=child?.target??request.target
        if(child)this.seal(child)
        const read=requestFor(this.plan(),{target})
        for(let attempt=1;!this.stopped();attempt++){
          await this.waitForRead(target,'余额未读清',attempt)
          if(this.stopped())break
          const check=await this.segment(read,true)
          if(check.exitError||sessionFailed(check,this.session))
            return terminal('interrupted','复查余额时会话中断')
          if(check.ok)break
          if(!balanceError(check.error)){
            if(review&&!p.inspected.includes(target))p.inspected.push(target)
            this.defer(target,failure(check.error,'库存仍待核对'))
            break
          }
          if(attempt>=readLimit)return this.intervene(target,'余额未读清',check)
        }
        delete p.recheck
        continue
      }
      delete p.recheck
      if(review){
        p.inspected.push(request.target)
        if(!result.ok)this.defer(request.target,failure(result.error,'只读复查仍无法核实'))
        else delete p.retries[request.target]
      }else{
        this.account(child)
        if(child.pending){
          // A closed tab can leave the server-side game alive. Let recover()
          // inspect the original inventory only. The runner refuses a second tab.
          const canInspect=!sessionError&&result.closed===true&&!this.session.tabId&&
            ['找不到云游戏菜单「退出游戏」','preview_snapshot 操作失败'].includes(result.exitError)&&
            result.error==='扼守机关定位停止，绕障后仍受阻'&&child.pending==='letter'&&
            child.lastMode==='扼守'&&child.navigation?.phase==='绕障后仍受阻'&&!child.rounds&&!child.finished
          const endedIdle=result.idleDisconnected===true&&result.error==='云游戏因长时间未操作断开连接'&&
            result.failedAt==='game'&&!result.expired&&result.ended===true&&result.closed===true&&
            !result.exitError&&!this.session.tabId&&child.pending==='letter'&&child.pendingCount>1&&
            child.finished>child.beforeIntentFinished
          if(this.stopped()||globalError&&!canInspect&&!endedIdle)return terminal('review','已停止，原操作等待核对')
          const stop=await this.recover()
          if(stop)return stop
          continue
        }
        this.seal(child)
        const info=result.mod??result.asset
        if(!this.stopped()&&!globalError){
          // The same free wing is offered to every unavailable letter.
          // A failure before its intent must not exhaust their retries.
          const wingFailed=result.error&&info?.refillReason==='rotation'&&!info.stage&&!info.batchSize&&
            !info.pendingRefill&&!child.rounds&&!child.spent&&!child.upgrades
          if(request.material){
            // Random loot can yield zero. A settled round still counts. Only
            // verified holdings determine the next target and completion.
            if(!result.ok||!child.material||child.material.name!==request.material||
              child.material.need!==request.need||child.material.enough===undefined||
              !child.rounds&&(!child.material.enough||dispatch(this.plan(),p,this.clock()).targets.includes(request.material)))
              this.defer(request.material,child.failure??'未核实突破材料持有数')
          }else if(result.error&&!wingFailed){
            this.defer(child.target,child.failure??'本段执行失败，待复核')
          }else if(wingFailed||info?.outcome==='rotation'||info?.outcome==='no_wing'&&!info.stage){
            const next=(Math.floor(this.clock()/3600000)+1)*3600000
            p.rotationAt=Math.min(info.validUntil??next,next)
            p.rotationReason=wingFailed?'金羽翼'+failure(result.error,'出战前未能核实关卡'):undefined
          }else if(!child.rounds&&!child.upgrades&&info?.outcome!=='complete'){
            this.defer(child.target,child.failure??child.stage)
          }else if(!child.rounds&&!child.upgrades&&view.targets.includes(child.target)&&
              dispatch(this.plan(),p,this.clock()).targets.includes(child.target)){
            this.defer(child.target,'结算未更新此目标的毕业缺口')
          }
        }
      }
      if(globalError&&!this.stopped())
        return terminal('interrupted',p.queue?.state==='timeout'?'云游戏排队达到上限，未重新排队':
          result.error||result.exitError ? failure(result.error||result.exitError,'云游戏会话中断，已保留进度') :
            p.failure??'云游戏会话中断，已保留进度')
    }
    return terminal('stopped','收到停止请求，已停止派发')
  }

  async run(){
    let end
    try{end=await this.loop()}
    catch{end=terminal('interrupted','未能核实进度或游戏状态，已停止派发')}
    try{await this.close()}catch{this.cleanup={closed:false}}
    return end
  }

  finish(end){
    if(this.result)return this.result
    clearTimeout(this.timer)
    const p=this.data
    if(this.child&&!this.child.result)this.child.expire()
    let warning
    try{
      if(p.active){
        const child=store.read(this.dir,p.active,this.clock())
        if(child)this.account(child)
      }
      if(end.expired)end=terminal('interrupted','控制端中断，需按原编号复查')
      else if(this.stopped())end=terminal('stopped','收到停止请求，已停止派发')
      if(p.pending&&!p.recheck?.intervention)end=terminal('review','原操作仍待核实，禁止重放')
      this.publish({...end,current:null,waitUntil:null},true)
    }catch{warning='最终进度或计划写入失败，先查原任务状态'}
    finally{
      try{
        const current=store.read(this.dir,this.id,this.clock())
        if(current?.run===p.run)store.release(this.dir,this.id)
        rmSync(stopFile(this.dir,p),{force:true})
      }catch{warning='任务锁需核对'}
    }
    this.result={job:p.job,ok:!warning&&p.state==='completed',progress:this.progress,
      ...this.cleanup,planFile:this.planFile,expired:this.expired,recordWarning:warning}
    this.notify?.()
    return this.result
  }
}
