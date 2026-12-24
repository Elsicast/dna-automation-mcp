import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { annotateInspection } from '../catalog/lookup.mjs'
import { recordBalance,recordLetter,recordRotations,recordMaterial } from './observations.mjs'
import { optionsFor } from './commission.mjs'
import { RunProgress,reconcile,previewQueue,pendingBattle } from './progress.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const files = new Set([
  'src/game/unlock.js','src/game/vision.js','src/game/controls.js',
  'src/game/game.js','assets/marks.json','assets/modmarks.json',
  'src/game/mod-plan.js','src/game/mod-game.js','src/game/mod-actions.js',
  'src/game/enhance.js','src/game/leave.js','src/game/asset.js',
  'src/game/launch.js','src/game/breakthrough.js','assets/breakthrough-marks.json'
])
const read = file => readFileSync(root+file,'utf8')
const run = Function('return ('+read('runner.js')+')')()
export const launch=Function('return ('+read('src/game/launch.js')+')()')()
const {modOptions,assetOptions,unlockOptions} = Function(read('src/game/mod-plan.js')+'\nreturn {modOptions,assetOptions,unlockOptions}')()

function worker() {
  let proc, pending
  async function recognize(images) {
    if (!Array.isArray(images) || !images.length || images.length>24 ||
        images.some(i=>typeof i!=='string'||!/^\/9j\/[a-zA-Z0-9+/=]+$/.test(i)) ||
        images.join('').length>52000) throw new Error('识别区域异常')
    if (!proc) {
      proc=spawn(root+'.venv/bin/python',['-u',root+'ocr/ocr.py'],{cwd:root,stdio:['pipe','pipe','ignore'],
        env:{PATH:'/usr/bin:/bin',HOME:process.env.HOME,OMP_NUM_THREADS:'1',OPENBLAS_NUM_THREADS:'1',MKL_NUM_THREADS:'1'}})
      const fail=()=>pending?.reject(new Error('本地 OCR 进程异常'))
      proc.on('error',fail).on('exit',fail)
      proc.stdin.on('error',fail)
      createInterface({input:proc.stdout}).on('line',line=>{
        try {
          const value=JSON.parse(line)
          if (value.labels) pending?.resolve(value.labels)
          else fail()
        } catch {fail()}
      })
    }
    if (pending) throw new Error('OCR 正忙')
    const timeout=setTimeout(()=>pending?.reject(new Error('OCR 超时')),20000)
    try {
      return await new Promise((resolve,reject)=>{
        pending={resolve,reject}
        proc.stdin.write(JSON.stringify(images)+'\n')
      })
    } finally {clearTimeout(timeout);pending=null}
  }
  return {recognize,close:()=>proc?.kill()}
}

export const allowedTools = ['preview_status','preview_open','preview_resize','preview_navigate','preview_evaluate',
  'preview_snapshot','preview_act','t3_preview_close']
const normalize=input=>input.mode==='unlock'?unlockOptions(input):input.mode==='asset'?assetOptions(input):input.mode==='mod'?modOptions(input):optionsFor(input)

export class BrowserRelay {
  id=randomUUID()
  sequence=0
  get relayProgress(){return this.progress}
  request(name,args) {
    if (this.expired) return Promise.reject(new Error('浏览器连接已过期'))
    if (this.pending) throw new Error('浏览器调用尚未完成')
    return new Promise((resolve,reject)=>{
      this.pending={name,args,resolve,reject,seq:++this.sequence}
      this.timer=setTimeout(()=>this.expire(),90000)
      this.notify?.()
    })
  }

  async next(response) {
    if (this.busy) throw new Error('上一步仍在运行')
    // A late reply can collect the terminal receipt once. Its browser
    // payload must never resume the expired run or authorize a checkpoint.
    if (this.result && response) {
      if (!this.expired || !this.pending || this.pending.seq!==response.seq) throw Error('过期或重复的控制请求')
      this.pending=null
      return {done:true,result:this.result}
    }
    this.busy=true
    try {
      if (response) {
        const prev=this.pending
        if (!prev || response.seq!==prev.seq) throw new Error('过期或重复的控制请求')
        if(response.cancel===true)this.cancelled=true
        this.pending=null
        clearTimeout(this.timer)
        prev.resolve(response.value)
      }
      if (!this.pending && !this.result) await new Promise(resolve=>{this.notify=resolve})
      this.notify=null
      if (this.result) return {done:true,result:this.result}
      const {name,args,seq}=this.pending
      return {done:false,job:this.id,seq,name,args,progress:this.relayProgress}
    } finally {this.busy=false}
  }

  expire() {
    if(this.result)return
    this.expired=true
    this.pending?.reject(new Error('客户端中断'))
    this.finish({ok:false,expired:true,error:'客户端中断'})
  }
}

export class BrowserJob extends BrowserRelay {
  constructor(input,storage={}) {
    super()
    if(storage.id)this.id=storage.id
    const maxQueueMinutes=launch.limit(input.maxQueueMinutes)
    this.options=normalize(input)
    this.routes=input.routes?.map(normalize)
    this.candidates=this.routes??[this.options]
    this.verifyRenewal=input.verifyRenewal
    this.character=input.character
    this.storage=storage
    this.refreshPlan=input.refreshPlan
    this.verifyAfterQueue=input.verifyAfterQueue
    if(this.options.mode==='unlock'){
      if(this.routes||this.options.execute&&(!storage.parent||!storage.onProgress||this.options.target!==input.character))
        throw Error('追忆仅允许由原毕业任务提交')
    }else if(this.options.execute!==false){
      const caps=this.routes?{maxClues:Math.max(...this.routes.map(x=>x.maxClues)),maxRounds:Math.max(...this.routes.map(x=>x.maxRounds))}:{}
      this.tracker=new RunProgress(this.id,{...this.options,...caps,character:input.character},storage)
      this.progress=this.tracker.view
    }
    this.reader=worker()
    const tools={
      dnaRecognize:this.reader.recognize,
      dnaDiagnostic:rows=>{
        const dir=join(homedir(),'.cache','automation-dna','diagnostics',this.id)
        mkdirSync(dir,{recursive:true,mode:0o700})
        const records=rows.map(({image,...record},i)=>{
          if(typeof image!=='string'||!/^\/9j\/[a-zA-Z0-9+/=]+$/.test(image)||image.length>1000000)throw Error('诊断画面无效')
          const file=join(dir,i+'.jpg')
          writeFileSync(file,Buffer.from(image,'base64'),{mode:0o600})
          return {...record,file}
        })
        writeFileSync(join(dir,'candidates.json'),JSON.stringify(records,null,2),{mode:0o600})
        return dir
      },
      dnaBattle:!this.routes&&pendingBattle(this.options,storage.dir,storage.clock?.()),
      dnaSession:storage.session,
      dnaCancelled:()=>this.cancelled||storage.cancelled?.(),
      exec_command:async ({cmd})=>{
        const path=cmd.slice(4)
        if (!cmd.startsWith('cat ') || !files.has(path)) throw new Error('只允许读取指定项目文件')
        return {output:read(path),exit_code:0}
      }
    }
    for (const name of allowedTools) tools['mcp__t3_code__'+name]=args=>(storage.relay??this).request(name,args)
    this.done=run(tools, {...this.options,routes:this.routes,maxQueueMinutes}, info=>this.report(info))
      .then(result=>this.finish(result),e=>this.finish({ok:false,error:e.message}))
      .then(()=>this.result)
  }

  report(update) {
    if(this.expired||this.result||this.storage.cancelled?.())throw Error('后台任务已停止')
    const {stage,finished,resolution,checkpoint,info,queue}=update
    if(queue?.state==='entered')this.verifyAfterQueue?.()
    if(update.selection){
      let selected=(update.renew?this.candidates:this.routes)?.[update.index]
      if(!selected||selected.target!==update.selection.target||selected.execute!==this.options.execute||
        (selected.kind??'魔之楔')!==update.selection.kind)
        throw Error('毕业目标不在本次计划内')
      if(update.renew){
        const p=this.progress
        if(!this.tracker||p.pending||!selected.execute||!p.remainingRounds||p.remainingClues===null)
          throw Error('跨整点前仍有未确认操作或已到上限')
        this.verifyRenewal?.(selected)
        selected=normalize({...selected,maxRounds:Math.min(selected.maxRounds,p.remainingRounds),
          maxClues:Math.min(selected.maxClues,p.remainingClues)})
      }
      update.route=selected
    }
    if(this.routes&&checkpoint)throw Error('尚未确定本次毕业目标')
    if(!this.tracker){
      this.progress={stage,finished,resolution,queue}
      if(!this.storage.parent&&queue&&['waiting','admitting','loading'].includes(queue.state)){
        this.progress=previewQueue(this.id,this.options,update,this.storage)
        this.showingQueue=true
      }else if(this.showingQueue){
        previewQueue(this.id,this.options,null,this.storage)
        this.showingQueue=false
      }
      this.storage.onProgress?.(this.progress,update)
      if(update.selection){
        this.options=update.route
        this.routes=null
        recordRotations(this.character,update.rotations,update.selection,this.storage.observations)
        this.refreshPlan?.()
      }
      return
    }
    const previous=this.progress
    if(info&&this.base){
      // Browser counters start at zero for each freshly inspected target.
      // The writer always receives totals for the entire original job.
      if(!Number.isSafeInteger(info.rounds)||!Number.isSafeInteger(info.spent)||
        info.rounds<0||info.spent<0||info.rounds>this.options.maxRounds||info.spent>this.options.maxClues)
        throw Error('刷新后单段场次或线索超出授权')
      update.info=this.totals(info)
    }
    this.progress=this.tracker.update(update)
    if(update.selection){
      if(update.renew)this.base=previous
      this.options=update.route
      this.routes=null
      recordRotations(this.character,update.rotations,update.selection,this.storage.observations)
    }
    if(checkpoint==='refill'&&info?.wing&&this.progress.selection)
      recordRotations(this.character,this.progress.rotations,{...this.progress.selection,wing:info.wing},this.storage.observations)
    if(checkpoint==='verified'){
      // The immediate post-letter count can precede the level/quote inspection.
      // Keep the count in progress, without inventing an inventory level or a new balance.
      const checked={...info,outcome:'verified'}
      if(this.options.mode==='asset')recordLetter(checked,this.options,this.storage.observations)
      else annotateInspection({ok:true,mod:checked},this.options,this.storage.observations)
      if(previous.pending!=='letter')recordBalance(info,this.storage.observations)
    }
    this.storage.onProgress?.(this.progress,update)
    const queueChanged=queue&&(queue.state!==previous.queue?.state||
      Math.floor(queue.waitedSeconds/60)!==Math.floor(previous.queue?.waitedSeconds/60))
    if(checkpoint||update.selection||queueChanged)this.refreshPlan?.()
    if(update.renew)return this.options
  }

  totals(info){
    const total={...info}
    for(const key of ['rounds','spent','refillRounds','upgrades','drops'])
      total[key]=(this.base[key]??0)+(info[key]??0)
    return total
  }

  finish(result) {
    if(this.result)return
    this.reader.close()
    if(this.showingQueue){
      try{previewQueue(this.id,this.options,null,this.storage)}
      catch{result.recordWarning='排队状态清理失败，请核对最近更新时间'}
    }
    if(this.base){
      const field=this.options.mode==='asset'?'asset':'mod'
      if(result[field]?.target===this.options.target&&result[field].kind===this.options.kind){
        // A failed handoff may still contain the previous segment's last frame.
        // Only the acknowledged counters are authoritative in the final receipt.
        for(const key of ['rounds','spent','refillRounds','upgrades','drops'])
          result[field][key]=this.progress[key]??0
        result.waves=this.progress.maxRounds
      }
    }
    if(result.ok&&this.options.mode!=='unlock'&&this.options.material){
      try { recordMaterial(result.material,this.options,this.storage.observations) }
      catch {result.ok=false;result.recordWarning='突破材料核对结果未能保存'}
    }
    const info=result.mod??result.asset
    if(info&&result.ok){
      try {
        if(result.mod)annotateInspection(result,this.options,this.storage.observations)
        else info.snapshot=recordLetter(info,this.options,this.storage.observations)
        if(info.wing&&result.selection)recordRotations(this.character,result.rotations,
          {...result.selection,wing:info.wing},this.storage.observations)
        if(this.options.execute===false&&(info.recordedAt||info.snapshot)){
          recordBalance(info,this.storage.observations)
          result.review=reconcile(this.options,info,this.storage.dir)
        }
      }catch {result.recordWarning='未能保存本次核对结果，请以游戏内实际库存为准'}
    }
    if(this.tracker){
      result.job=this.id
      try {
        this.progress=this.tracker.finish(result)
        result.progress=this.progress
      } catch {
        result.recordWarning='最终进度保存失败，先核对库存与消耗，禁止自动重试'
      }
    }
    if(this.tracker||result.review||info?.recordedAt||info?.snapshot){
      try {if(this.refreshPlan)result.planFile=this.refreshPlan()}
      catch {result.planWarning='毕业计划未能重建，请查询 status 并重新生成计划'}
    }
    this.result=result
    clearTimeout(this.timer)
    this.notify?.()
  }
}
