import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {GraduationJob} from '../src/graduation/campaign.mjs'
import {dispatch,limits,preview} from '../src/graduation/campaign-plan.mjs'
import {stepRequest,unlockRequest} from '../src/graduation/graduate-tools.mjs'
import {planRoot} from '../src/graduation/graduation.mjs'
import {recordUnlock} from '../src/runtime/observations.mjs'
import {progressStore} from '../src/runtime/progress.mjs'
import {BrowserJob} from '../src/runtime/bridge.mjs'

const src=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8')
const {UnlockGame,unlockOptions}=Function(['src/game/game.js','src/game/mod-plan.js','src/game/mod-game.js','src/game/unlock.js'].map(src).join('\n')+
  '\nreturn {UnlockGame,unlockOptions}')()
const target='苏乙',material='思绪片段·苏乙'
const resolved={character:target,build:{character:target,version:'1.8',element:'光'},origin:{verified:true}}
const row={owned:false,shop:true,unitClues:10,acquisition:{material,owned:32,need:30,source:'已核对角色页',method:'追忆'}}
const plan=(r=row)=>({...resolved,guide:resolved.build,role:planRoot(resolved.build,{characters:{苏乙:r}}),weapons:[],mods:[],summary:{met:0,slots:0}})
const route=unlockRequest(plan(),true)
const asset={target,kind:'角色',outcome:'inspect',execute:false,shop:true,unit:10,owned:2,letters:1,
  reward:'思绪片段苏乙',badge:'苏乙0'}

test('追忆必须显式授权，只允许本角色的已核实碎片，不受轮换或密函总场次影响',()=>{
  const p={...limits({}),spent:0,rounds:0}
  assert.equal(dispatch(plan(),p,Date.now()).state,'blocked')
  assert.deepEqual(dispatch(plan(),{...p,autoUnlock:true,maxRounds:1,rounds:1,rotationAt:Infinity},Date.now()).request,route)
  assert.deepEqual(preview(plan(),{autoUnlock:true}).targets,[target])
  assert.equal(stepRequest(plan(),{previewUnlock:true}).execute,false)
  assert.throws(()=>stepRequest(plan(),{previewUnlock:true,execute:true}))
  assert.throws(()=>limits({autoUnlock:'true'}))
  assert.throws(()=>new BrowserJob({...route,character:target}),/原毕业任务/)
  for(const change of [{root:0},{owned:true},{shop:false},{acquisition:{...row.acquisition,owned:29}},
    {acquisition:{...row.acquisition,material:'思绪片段·其他'}}])
    assert.equal(unlockRequest(plan({...row,...change}),true),null)
  assert.throws(()=>unlockOptions({...route,need:33}))
})

test('角色和材料两处数量都核对，保存操作前不点击，预览不解锁，出战按钮不点击',async()=>{
  for(const mode of ['ok','preview','short','wrongRole','wrongMaterial','changed','noAck','owned','wrongCost']){
    const logs=[],count=mode==='short'?2:32
    const label=v=>[[v,.98],[v,.99]]
    const p={screen:{has:k=>k!=='buy',light:()=>.94},status:{track:true},log(){},read(){},press:async()=>{},
      sleep:async()=>{},mouse:async(x,y)=>logs.push([x,y]),checkpoint:async key=>{
        if(mode==='noAck')throw Error('未收到保存确认')
        logs.push(key)
      },labels:async regions=>{
        const title='替换角色/'+(mode==='wrongRole'?'其他':target)
        if(regions.length===1)return [label(regions[0][0]===187?'光属性':title)]
        if(regions.length===3)return [label(mode==='wrongMaterial'?'思绪片段·其他':material),label('持有数：'+count),label('持有数：'+count)]
        const ratio=count+'/'+(mode==='wrongCost'?20:30)
        return [title,mode==='owned'||mode==='changed'&&logs.includes('unlock')?'出战':'追忆',ratio,ratio,'光属性攻击'].map(label)
      }}
    const game=new UnlockGame(p)
    game.openJournal=game.menu=async()=>{}
    const run=()=>game.run(unlockOptions({...route,execute:mode!=='preview'}))
    if(['ok','preview'].includes(mode))await run()
    else await assert.rejects(run)
    const taps=logs.filter(([x])=>x===1198)
    assert.equal(taps.length,mode==='ok'?1:0,mode)
    if(mode==='ok')assert.deepEqual(logs.slice(-2),['unlock',[1198,606]])
    if(mode==='preview')assert.ok(!logs.includes('unlock'))
  }
})

function profile(t){
  const dir=mkdtempSync(join(tmpdir(),'dna-unlock-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const file=join(dir,'graduation.local.json')
  writeFileSync(file,JSON.stringify({characters:{苏乙:row},weapons:{保留:{owned:true}}}))
  return {dir,file,read:()=>JSON.parse(readFileSync(file))}
}

test('缺持有标记、残余碎片不符、错角色或非只读结果一律不核销',t=>{
  const {file,read}=profile(t)
  for(const change of [{badge:''},{badge:'苏乙I'},{target:'其他'},{owned:32},{owned:0},{execute:true},{reward:'其他'}])
    assert.equal(recordUnlock(route,{...asset,...change},'job',Date.now(),file),false)
  assert.deepEqual(read().characters.苏乙,row)
  assert.equal(recordUnlock(route,asset,'job',Date.now(),file),true)
  assert.equal(recordUnlock(route,asset,'job',Date.now(),file),true)
  assert.equal(read().characters.苏乙.root,0)
  assert.equal(read().characters.苏乙.acquisition.owned,2)
  assert.equal(read().weapons.保留.owned,true)
})

test('追忆提交后断线，原任务只读复查并保存持有状态，不重复提交或改动密函总账',async t=>{
  const {dir,file,read}=profile(t)
  const calls=[]
  const storage={dir,accountFile:file,plan:()=>plan(read().characters.苏乙),save:()=>{},
    create:(r,o)=>{
      calls.push([r.mode,r.execute])
      if(r.mode==='unlock'){
        o.onProgress({stage:'追忆'},{checkpoint:'unlock',info:route})
        const saved=progressStore.read(dir,o.parent.id,Date.now())
        assert.equal(saved.pending,'unlock')
        return {done:Promise.resolve({ok:false,error:'客户端连接中断',closed:true})}
      }
      return {done:Promise.resolve({ok:true,asset,closed:true})}
    }}
  const job=new GraduationJob(resolved,{execute:true,autoUnlock:true},storage)
  const before=(await job.done).progress
  assert.deepEqual([before.state,before.pending],['review','unlock'])
  const recovered=await new GraduationJob(resolved,{execute:true,resume:job.id},storage).done
  const p=recovered.progress
  assert.deepEqual(calls,[['unlock',true],['asset',false]])
  assert.deepEqual([p.rounds,p.spent,p.pending,p.state],[0,0,undefined,'blocked'])
  assert.ok(p.unlock.verifiedAt)
  assert.equal(read().characters.苏乙.owned,true)
})

test('追忆结果连续三次未核清，保留原提交并转交主 Agent',async t=>{
  const {dir,file,read}=profile(t)
  let now=Date.now(),reads=0,submits=0
  const storage={dir,clock:()=>now,accountFile:file,plan:()=>plan(read().characters.苏乙),save:()=>{},
    create:(r,o)=>{
      if(r.execute){
        submits++
        o.onProgress({stage:'追忆'},{checkpoint:'unlock',info:route})
        return {done:Promise.resolve({ok:true})}
      }
      reads++
      return {done:Promise.resolve({ok:false,error:'未能核对密函全名与库存'})}
    }}
  const job=new GraduationJob(resolved,{execute:true,autoUnlock:true},storage)
  let cmd=await job.next()
  while(!cmd.done){
    assert.ok(reads<3)
    now+=cmd.args.ms
    cmd=await job.next({run:cmd.run,seq:cmd.seq,value:{}})
  }
  const p=cmd.result.progress
  assert.deepEqual([submits,reads,p.pending,p.state,p.recheck.intervention],[1,3,'unlock','review',true])
  assert.equal(p.recheck.lastError,'未能核对密函全名与库存')
  assert.equal(read().characters.苏乙.owned,false)
})

test('没有零溯标记须另核同一角色已持有，不能据此写入零溯',t=>{
  const {file,read}=profile(t)
  const blank={...asset,badge:''}
  assert.equal(recordUnlock(route,blank,'job',Date.now(),file,{target:'其他',ownedRole:true}),false)
  assert.equal(recordUnlock(route,blank,'job',Date.now(),file,{target,ownedRole:true}),true)
  assert.equal(read().characters.苏乙.root,undefined)
  assert.equal(read().characters.苏乙.owned,true)
})

test('旧任务继续时开启追忆，读取角色列表只查持有状态，绝不再次点追忆',async t=>{
  const {dir,file,read}=profile(t)
  const calls=[]
  const storage={dir,accountFile:file,plan:()=>plan(read().characters.苏乙),save:()=>{},
    create:(r,o)=>{
      calls.push([r.mode,r.execute])
      if(r.mode==='unlock'&&r.execute){
        o.onProgress({stage:'追忆'},{checkpoint:'unlock',info:route})
        return {done:Promise.resolve({ok:true})}
      }
      if(r.mode==='asset')return {done:Promise.resolve({ok:true,asset:{...asset,badge:''}})}
      return {done:Promise.resolve({ok:true,unlock:{target,ownedRole:true}})}
    }}
  const initial=await new GraduationJob(resolved,{execute:true},storage).done
  assert.equal(calls.length,0)
  const job=new GraduationJob(resolved,{execute:true,autoUnlock:true,resume:initial.job},storage)
  const p=(await job.done).progress
  assert.deepEqual(calls,[['unlock',true],['asset',false],['unlock',false]])
  assert.equal(p.pending,undefined)
  assert.ok(p.unlock.verifiedAt)
  assert.equal(read().characters.苏乙.owned,true)
  assert.equal(read().characters.苏乙.root,undefined)
})

test('追忆通过 BrowserJob 先传完整凭据，收到持久化确认才允许页面继续',async()=>{
  const checkpoints=[],window={}
  const proof={target,material,owned:32,need:30}
  const session={tabId:'test'}
  const job=new BrowserJob({...route,character:target},{session,parent:{},onProgress:(_,event)=>{
    if(event.checkpoint)checkpoints.push([event.checkpoint,event.info])
  }})
  let reply=await job.next(),ack=false,loaded=false
  while(!reply.done){
    const {seq,name,args}=reply
    let result
    if(name==='preview_status')result={available:true}
    else{
      assert.equal(name,'preview_evaluate')
      const s=args.expression
      assert.ok(Buffer.byteLength(s)<65536)
      let value=true
      if(s.includes('window.dnaClasses={'))Function('window','return '+s)(window)
      if(s.includes('const status = window.dnaRun')){
        Function(s)
        assert.match(s,/new UnlockGame\(player\).run\(selected\)/)
        loaded=true
      }
      if(s.includes('delete s.checkpoint')){
        assert.deepEqual(checkpoints,[['unlock',proof]])
        ack=true
      }
      if(s.includes('const s = window.dnaRun;')){
        value={events:['核对追忆'],finished:0,unlock:proof,...ack?{done:true,reusable:true}:{checkpoint:{id:1,action:'unlock'}}}
        if(ack)value.unlock={...proof,submitted:true}
      }
      result={value}
    }
    reply=await job.next({seq,value:{structuredContent:result}})
  }
  assert.ok(loaded&&ack)
  assert.equal(reply.result.ok,true)
  assert.equal(reply.result.unlock.submitted,true)
})
