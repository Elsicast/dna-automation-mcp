import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {randomUUID} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {GraduationJob,stopCampaign} from '../src/graduation/campaign.mjs'
import {dispatch,limits} from '../src/graduation/campaign-plan.mjs'
import {RunProgress,progressStatus,progressStore,reconcile} from '../src/runtime/progress.mjs'
import {planRoot} from '../src/graduation/graduation.mjs'
import {copyGap} from '../src/catalog/drop-rates.mjs'
import {recordLetter,applyLetter,materialInventory} from '../src/runtime/observations.mjs'

const character='贝蕾妮卡'
const resolved={character,build:{character,version:'1.8',skills:[8,10,8],maxRoot:7},origin:{verified:true}}
const name='羽蛇之昂扬',other='契约者之炽灼·昂扬'
const card=(name,overrides={})=>({name,category:'角色',element:'暗',sources:['密函'],shop:{seen:true,unitClues:10},
  rarity:'金',goal:10,level:null,owned:0,letters:0,action:'候选购买',...overrides})
const start=Date.parse('2026-12-17T13:59:55+08:00')
const source=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8')
const {enoughCopies,EnhancementGame,modOptions}=Function(['src/game/game.js','src/game/mod-plan.js','src/game/mod-game.js','src/game/mod-actions.js','src/game/enhance.js']
  .map(source).join('\n')+'\nreturn {enoughCopies,EnhancementGame,modOptions}')()

// Drive the actual durable intent and receipt writer with synthetic game
// events. Neither this harness nor the MCP preview starts a browser.
function setup(t,mods=[card(name)]){
  const dir=mkdtempSync(join(tmpdir(),'dna-graduate-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const plan={character,origin:resolved.origin,guide:{version:'1.8'},mods,weapons:[],
    role:planRoot(resolved.build,{characters:{[character]:{root:7,skills:[8,8,8]}}})}
  const calls=[],saved=[],errors=[]
  const env={plan,mods,dir,now:start,calls,saved,errors,balance:3000}
  const clock=()=>env.now
  const storage={dir,clock,observations:dir,plan:()=>({...plan,
      summary:{met:mods.filter(x=>x.action==='已达标').length,slots:mods.length}}),
    save:plan=>{saved.push(structuredClone(plan.progress));return 'test.md'}}
  env.storage=storage
  env.job=(args={})=>new GraduationJob(resolved,{character,execute:true,...args},storage)
  env.status=job=>progressStatus(job?{job}:{},dir,clock()).progress
  storage.create=(r,o)=>{
    calls.push([r.execute?'打':'查',r.target])
    const item=mods.find(x=>x.name===r.target)
    const tracker=r.execute?new RunProgress(o.id,r,o):null
    const info={target:r.target,element:r.element,rounds:0,refillRounds:0,spent:0,upgrades:0,drops:0,
      level:item.level??-1,owned:item.owned,letters:item.letters,balance:env.balance,shop:true,unit:10,
      stage:{mode:'探险'},presetVerified:true,validUntil:(Math.floor(clock()/3600000)+1)*3600000}
    const point=checkpoint=>{
      const event={stage:'核实'+checkpoint,checkpoint,info,finished:info.rounds}
      const child=tracker.update(event)
      o.onProgress(child,event)
    }
    const finish=(outcome='farmed',fields={})=>{
      info.outcome=outcome
      const result={ok:['farmed','complete','refilled','inspect'].includes(outcome),started:true,mod:info,...fields}
      if(tracker)result.progress=tracker.finish(result)
      else if(outcome==='inspect')result.review=reconcile(r,info,dir,clock())
      return result
    }
    const buy=(ack=true)=>{
      info.pendingPurchase=true
      point('purchase')
      item.letters++
      env.balance-=10
      if(!ack)return
      Object.assign(info,{pendingPurchase:false,letters:item.letters,balance:env.balance,spent:10})
      point('verified')
    }
    const letter=(drop=0,ack=true)=>{
      if(!item.letters)buy()
      info.pendingLetter=true
      point('letter')
      item.letters--
      item.owned+=drop
      if(item.owned)item.level??=0
      if(!ack)return
      Object.assign(info,{pendingLetter:false,letters:item.letters,rounds:1,owned:item.owned,level:item.level??-1,drops:drop})
      point('verified')
    }
    const wing=()=>{
      info.wing={element:'暗',target:'海妖之羽翼·鼓舞·追袭',level:0,mode:'扼守',presetVerified:true,stageLevel:75}
      info.pendingRefill=true
      point('refill')
      env.balance+=15
      Object.assign(info,{pendingRefill:false,rounds:1,refillRounds:1,balance:env.balance})
      point('verified')
    }
    const done=Promise.resolve().then(async()=>{
      if(calls.length>150)throw Error('空转')
      if(!tracker&&!env.check)return finish('inspect')
      if(!tracker)return env.check({r,o,info,item,finish})
      assert.ok(r.maxRounds>=1&&r.maxRounds<=100)
      assert.equal(r.cluesOnly,true)
      point('verified')
      return env.act({r,o,tracker,item,info,point,buy,letter,wing,finish})
    }).catch(e=>{errors.push(e);throw e})
    return {done}
  }
  t.after(()=>assert.deepEqual(errors,[]))
  return env
}

// Simulate the client clock and stop an unresolved review at a chosen
// number of reads. A timer is only allowed while the job is still running.
async function driveReads(env,job,stopAfter=Infinity){
  let cmd=await job.next(), ticks=0
  while(!cmd.done){
    assert.equal(cmd.name,'dna_wait')
    assert.ok(++ticks<30)
    const p=env.status(job.id)
    assert.equal(p.state,'running')
    assert.ok(p.recheck?.attempt>0)
    if(p.recheck.attempt>=stopAfter)stopCampaign({job:job.id},env.dir,env.now)
    env.now+=cmd.args.ms
    cmd=await job.next({run:cmd.run,seq:cmd.seq,value:{}})
  }
  return cmd.result
}

test('跨 99 场，连续补线索、逐封购买、确认 10 件后停止，最后只读复核',async t=>{
  const env=setup(t)
  let draws=0
  env.act=({letter,wing,finish,r})=>{
    assert.equal(r.maxClues,1000)
    if(env.calls.length===1){wing();return finish('refilled')}
    letter(++draws%12===0?1:0)
    return finish()
  }
  const job=env.job()
  const {progress:p}=await job.done
  assert.equal(p.state,'blocked')
  assert.deepEqual([p.rounds,p.lettersOpened,p.refillRounds,p.spent,p.cluesGained,p.drops],[121,120,1,1200,15,10])
  assert.equal(p.maxRounds,null)
  assert.equal(p.maxClues,null)
  assert.match(p.blocked[0].reason,/其他货币/)
  assert.equal(env.calls.length,122)
  assert.deepEqual(env.calls.at(-1),['查',name])
  assert.equal(env.status().job,job.id)
  assert.equal(env.status(job.id).rounds,121)
  assert.ok(env.saved.some(x=>x.pending==='purchase'&&x.spent===1190))
  assert.ok(env.saved.some(x=>x.pending==='letter'&&x.rounds===120))
  assert.equal(existsSync(join(env.dir,'active')),false)
})

test('记录失败后先处理其他目标，最后再查一次，持续失败有清单且不无限循环',async t=>{
  const env=setup(t,[card(name),card(other,{owned:9,level:0})])
  env.act=({r,letter,finish})=>{
    if(r.target===name)return finish('unavailable')
    letter(1)
    return finish()
  }
  const p=(await env.job().done).progress
  assert.equal(p.state,'blocked')
  assert.equal(p.spent,10)
  assert.equal(p.blocked.find(x=>x.target===name).attempts,2)
  assert.deepEqual(env.calls.slice(0,3),[['打',name],['打',other],['查',name]])
  assert.equal(env.calls.filter(x=>x[0]==='打'&&x[1]===name).length,2)
})

test('属性未找到保留具体原因，控制接管及其他停止仍立即中断',async t=>{
  for(const mode of ['attribute','takeover','unknown','open','queue','exit']){
    const env=setup(t,[card(name,{shop:null}),card(other,{shop:null})])
    env.check=({r,finish})=>r.target===name ? finish('error',{
      error:mode==='attribute'||mode==='open'||mode==='queue'||mode==='exit'?'未找到对应属性，已停止':
        mode==='takeover'?'用户已接管浏览器':'未知原因，已停止',
      failedAt:mode==='queue'?'queue':'game',closed:mode!=='open',
      ...(mode==='exit'&&{exitError:'退出失败'})
    }):finish('inspect')
    const p=(await env.job().done).progress
    assert.equal(p.state,'interrupted',mode)
    assert.deepEqual(env.calls,[['查',name]],mode)
    assert.equal(p.spent,0)
    if(mode==='attribute')assert.equal(p.stage,'未找到对应属性，已停止')
    if(mode==='takeover')assert.equal(p.stage,'用户已接管浏览器')
  }
})

test('只读属性未找到且正常退出时留待核并继续检查其他目标',async t=>{
  const env=setup(t,[card(name,{shop:null}),card(other,{shop:null})])
  env.check=({r,finish})=>r.target===name?finish('error',{
    error:'未找到对应属性，已停止',failedAt:'game',ended:true,closed:true
  }):finish('inspect')
  const p=(await env.job().done).progress
  assert.notEqual(p.state,'interrupted')
  assert.ok(env.calls.some(call=>call[0]==='查'&&call[1]===other))
  assert.ok(p.blocked.some(x=>x.target===name&&x.reason==='未找到对应属性，已停止'))
})

test('整套上限按总账扣，库存和补刷均计入场次，不能重置原预算',async t=>{
  const env=setup(t,[card(name,{letters:1})])
  env.act=({wing,letter,finish})=>{
    if(env.calls.length===1){wing();return finish('refilled')}
    letter()
    return finish()
  }
  const job=env.job({maxRounds:3,maxClues:10})
  const {progress:p}=await job.done
  assert.deepEqual([p.state,p.rounds,p.spent,p.remainingRounds,p.remainingClues],['paused',3,10,0,0])
  assert.throws(()=>env.job({resume:p.job,maxRounds:4}),/原任务总额度/)
  assert.throws(()=>new GraduationJob({...resolved,build:{...resolved.build,version:'2'}},{execute:true,resume:p.job},env.storage),/版本不符/)
  assert.equal((await env.job({resume:p.job}).done).progress.rounds,3)
  assert.equal(env.calls.length,3)
  assert.equal((await env.job({maxClues:0}).done).progress.spent,0)
  assert.equal(env.calls.length,3)
})

test('购买后断线，恢复只核对一次并使用到账库存，不重购，不超预算',async t=>{
  const env=setup(t)
  env.act=({buy,finish})=>{buy(false);return finish('error',{error:'客户端连接中断'})}
  const first=await env.job({maxClues:10,maxRounds:1}).done
  assert.equal(first.progress.state,'review')
  assert.equal(first.progress.pending,'purchase')
  assert.equal(first.progress.spent,0)
  assert.equal(first.progress.remainingClues,null)
  env.act=({r,letter,finish})=>{
    assert.equal(r.maxClues,0)
    letter()
    return finish()
  }
  const last=await env.job({resume:first.job}).done
  assert.equal(last.job,first.job)
  assert.deepEqual([last.progress.spent,last.progress.rounds,last.progress.remainingClues],[10,1,0])
  assert.deepEqual(env.calls,[['打',name],['查',name],['打',name]])
})

test('扣函后中断且库存可对账，原场次只记一次，不重放',async t=>{
  const env=setup(t)
  env.act=({letter,finish})=>{letter(1,false);return finish('error',{error:'未等到 result'})}
  const {progress:p}=await env.job({maxRounds:1}).done
  assert.deepEqual([p.spent,p.rounds,p.drops,p.remainingRounds,p.state],[10,1,1,0,'paused'])
  assert.deepEqual(env.calls,[['打',name],['查',name]])
})

test('差额无法解释时等待复查，可停止且不切换其他消费目标',async t=>{
  const env=setup(t,[card(name),card(other)])
  env.act=({buy,finish})=>{buy(false);env.balance-=5;return finish('error')}
  const {progress:p}=await driveReads(env,env.job(),1)
  assert.equal(p.state,'review')
  assert.equal(p.pending,'purchase')
  assert.deepEqual(env.calls,[['打',name],['查',name]])
})

test('同一时间只有一个执行者，允许跨连接停止并按编号恢复',async t=>{
  const env=setup(t)
  const gate=Promise.withResolvers()
  env.act=async({finish})=>{await gate.promise;return finish('budget')}
  const job=env.job({maxRounds:1})
  assert.throws(()=>env.job(),/已有 DNA/)
  assert.throws(()=>new RunProgress(randomUUID(),{mode:'daily'},env.storage),/已有 DNA/)
  assert.equal(env.status().job,job.id)
  assert.ok(stopCampaign({job:job.id},env.dir,env.now).requested)
  gate.resolve()
  assert.equal((await job.done).progress.state,'stopped')
  env.act=({letter,finish})=>{letter();return finish()}
  assert.equal((await env.job({resume:job.id}).done).progress.rounds,1)
})

test('轮换和羽翼均无合适目标，释放会话等到整点再检查，不唤醒模型',async t=>{
  const env=setup(t)
  let closed=0
  env.act=({info,o,letter,finish})=>{
    if(env.calls.length===1){
      info.stage=null
      o.session.close=()=>{closed++;delete o.session.close;return {closed:true,ended:true}}
      return finish('no_wing')
    }
    letter()
    return finish()
  }
  const job=env.job({maxRounds:1})
  const cmd=await job.next()
  assert.equal(closed,1)
  assert.deepEqual([cmd.name,cmd.job,cmd.seq,cmd.args.ms],['dna_wait',job.id,1,5000])
  assert.throws(()=>env.job(),/已有 DNA/)
  env.now+=5000
  await assert.rejects(job.next({run:randomUUID(),seq:1,value:{}}),/过期的毕业任务连接/)
  const last=await job.next({run:cmd.run,seq:1,value:{}})
  assert.equal(last.result.progress.rounds,1)
  assert.equal(env.calls.length,2)
})

test('未到时铸造与技能只记录，等待期间先做其他目标，时间到不假定已铸造',async t=>{
  const env=setup(t,[card(name,{owned:9,level:0})])
  env.plan.role.skills[1].current=6
  env.plan.weapons=[{name:'万古的诀别',owned:false,action:'铸造中',source:{state:'shop'},
    pending:{readyAt:new Date(start+5000).toISOString()}}]
  env.act=({letter,finish})=>{letter(1);return finish()}
  const job=env.job()
  const cmd=await job.next()
  assert.equal(cmd.name,'dna_wait')
  assert.deepEqual(env.calls,[['打',name],['查',name]])
  env.now+=5000
  const {result}=await job.next({run:cmd.run,seq:cmd.seq,value:{}})
  assert.equal(result.progress.state,'blocked')
  assert.ok(result.progress.blocked.some(x=>x.target==='技能 2'&&x.manual&&x.reason.includes('通缉')))
  assert.ok(result.progress.blocked.some(x=>x.target==='万古的诀别'))
})

test('技能目标统一 +8，原推荐可追溯。未打通缉，超出目标也算满足',async t=>{
  const env=setup(t,[])
  assert.deepEqual(env.plan.role.skills.map(x=>x.guideTarget),[8,10,8])
  assert.deepEqual(env.plan.role.skills.map(x=>x.target),[8,8,8])
  env.plan.role.skills[0].current=9
  assert.equal((await env.job().done).progress.state,'completed')
  assert.deepEqual(env.calls,[])
})

test('专属片段达标后交给执行代理逐级核实，原编号续跑时清除上级提示，满溯后仍核对技能',async t=>{
  const env=setup(t,[])
  const material='思绪片段·'+character
  const row={owned:true,root:5,nextRoot:6,skills:[8,8,7],materials:[{name:material,owned:44,need:30}]}
  const role=()=>planRoot(resolved.build,{characters:{[character]:row}},start)
  env.plan.role=role()
  const p=(await env.job().done).progress
  assert.equal(p.state,'blocked')
  assert.deepEqual(p.rootActivation,{target:character,from:5,to:6,material,owned:44,need:30,remaining:14})
  assert.match(env.status(p.job).next,/条件相符直接激活/)
  assert.equal(progressStore.summary({...p,pending:'letter',state:'review'}).rootActivation,undefined)
  row.root=6
  row.nextRoot=7
  row.materials[0].owned=14
  env.plan.role=role()
  const second=(await env.job({resume:p.job}).done).progress
  assert.equal(second.rootActivation,undefined)
  assert.doesNotMatch(second.next,/直接激活/)
  row.root=7
  env.plan.role=role()
  const third=(await env.job({resume:p.job}).done).progress
  assert.equal(third.state,'blocked')
  assert.deepEqual(third.blocked.map(x=>x.target),['技能 3'])
  assert.deepEqual(env.calls,[])
})

test('材料不足、混合消耗、非本角色专属材料、未持有及非相邻根源都没有直接激活提示',()=>{
  const part={name:'思绪片段·'+character,owned:44,need:30}
  for(const change of [{materials:[{...part,owned:29}]},{materials:[part,{name:'铜币',owned:12,need:1}]},
    {materials:[{...part,name:'思绪片段·其他'}]},{owned:false},{nextRoot:3},{root:7}]){
    const row={owned:true,root:1,nextRoot:2,materials:[part],...change}
    assert.equal(planRoot(resolved.build,{characters:{[character]:row}},start).activation,undefined)
  }
})

test('按计划仅选可用类别，排除周常、已持有武器、无关装备及过期配方',t=>{
  const env=setup(t)
  const role={name:character,source:{state:'shop'},root:6,action:'碎片',checked:new Date(start).toISOString(),
    letterGap:{owned:5,need:30,missing:25,name:'思绪片段·'+character}}
  env.plan.role=role
  env.plan.weapons=[{...role,name:'武器甲',owned:false,letterGap:{owned:0,need:1,missing:1,name:'设计稿·武器甲'}},
    {...role,name:'武器乙',owned:true},{...role,name:'每周武器',source:{state:'excluded',label:'跳过周常'}},
    {...role,name:'旧配方',owned:false,checked:'2026-12-01'}]
  const next=dispatch(env.storage.plan(),{...limits({}),rounds:0,spent:0},start)
  assert.deepEqual(next.request.routes.map(x=>x.target),[name,character,'武器甲'])
  assert.deepEqual(next.request.routes.map(x=>x.maxRounds),[100,25,10])
  assert.ok(next.request.routes.every(x=>x.maxClues===x.maxRounds*10&&x.cluesOnly&&x.refill))
  assert.equal(next.blocked.length,2)
})

test('基础升级在页面和持久化操作前均被拦截，同名件数上限与成长模型一致',async t=>{
  const env=setup(t,[card(name,{owned:1,level:0})])
  for(let level=0;level<=9;level++)for(let owned=1;owned<=12;owned++){
    assert.equal(enoughCopies({level,owned}),copyGap(card(name,{level,owned})).min===0)
  }
  const game=new EnhancementGame({status:{}})
  game.options=modOptions({target:name,execute:true,cluesOnly:true,element:'暗'})
  await assert.rejects(game.baseUpgrade({}),/基础升级货币/)
  for(const level of [0,5,9])
    await assert.rejects(game.strengthen({target:name,element:'暗',owned:10,level}),/仅线索模式/)
  let upgraded=false
  game.strengthen=()=>{upgraded=true}
  const info={level:0,owned:10,stage:null,rounds:0}
  await game.farm(info)
  assert.equal(upgraded,false)
  assert.equal(info.outcome,'base_currency')
  env.act=({info,point,finish})=>{
    info.pendingUpgrade={from:0,to:5,materials:0}
    assert.throws(()=>point('upgrade'),/其他货币/)
    delete info.pendingUpgrade
    return finish('unavailable')
  }
  await env.job().done
})

test('MCP 默认预览，离线执行、无效额度和传入计划外目标一律拒绝',()=>{
  const args={character:'贝雷',refresh:false}
  const requests=[args,{...args,execute:true},{...args,maxClues:15},{...args,maxRounds:0},{...args,target:'别的'}]
  const input=requests.map((a,id)=>JSON.stringify({id,method:'tools/call',params:{name:'graduation_run',arguments:a}})).join('\n')+'\n'
  const p=spawnSync(process.execPath,['server.mjs'],{cwd:new URL('../',import.meta.url),encoding:'utf8',timeout:5000,input})
  assert.equal(p.status,0,p.stderr)
  const [first,...errors]=p.stdout.trim().split('\n').map(x=>JSON.parse(x)).sort((a,b)=>a.id-b.id).map(x=>x.result)
  assert.equal(first.structuredContent.execute,false)
  assert.equal(first.structuredContent.slots,27)
  assert.ok(errors.every(x=>x.isError))
})

test('整套 relay 走真实 BrowserJob，两次出战只打开并退出一个模拟标签，完成后仅回调一次',async t=>{
  const env=setup(t,[card(name,{letters:2})])
  delete env.storage.create
  const job=env.job({maxRounds:2,maxClues:0})
  t.after(()=>{if(!job.result)job.expire()})
  const client=Function('return ('+source('client.js')+')')()
  let seq=0,opens=0,visits=0,closes=0,boots=0,monitor=0,callbacks=0
  const ok=structuredContent=>({structuredContent})
  const calls={
    mcp__dna__browser_step:async a=>{
      assert.equal(a.job,job.id)
      assert.equal(a.seq,++seq)
      return ok(await job.next(a))
    },
    mcp__t3_code__preview_status:async()=>ok({available:true,control:{owner:'agent',ownedByCaller:true},
      ...(opens?{url:'https://dna.yingxiong.com/cloudgame/',tabId:'a'}:{})}),
    mcp__t3_code__preview_open:async()=>{opens++;return ok({tabId:'a'})},
    mcp__t3_code__preview_resize:async()=>ok({}),
    mcp__t3_code__preview_navigate:async()=>{visits++;return ok({})},
    mcp__t3_code__t3_preview_close:async()=>{closes++;return ok({})},
    mcp__t3_code__preview_evaluate:async({expression:s})=>{
      if(s.includes('function readLobby('))return ok({value:'ready'})
      if(s==="!!document.querySelector('video')")return ok({value:false})
      if(s.includes('const status = window.dnaRun')){
        Function('return '+s)
        boots++
        monitor=0
        assert.ok(s.includes('"cluesOnly":true'))
      }
      if(!s.includes('const s = window.dnaRun;'))return ok({value:true})
      monitor++
      const done=monitor===4,rounds=monitor>=3?1:0
      const info={target:name,category:'角色',element:'暗',shop:true,unit:10,owned:0,level:-1,
        stage:{mode:'驱离'},presetVerified:true,validUntil:(Math.floor(start/3600000)+1)*3600000,
        letters:3-boots-rounds,rounds,spent:0,balance:100,pendingLetter:monitor===2,...(done&&{outcome:'farmed'})}
      env.mods[0].letters=info.letters
      return ok({value:{events:['模拟'],finished:rounds,done,reusable:done,mod:info,
        ...(!done&&{checkpoint:{id:monitor,action:monitor===2?'letter':'verified'}})}})
    }
  }
  const result=await client(calls,'graduation_run',{character,execute:true},undefined,await job.next(),{onFinish:()=>callbacks++})
  assert.deepEqual([opens,visits,closes,boots,callbacks],[1,1,1,2,1])
  assert.equal(result.progress.rounds,2)
  assert.equal(result.progress.state,'paused')
  assert.equal(result.ended,true)
  assert.equal(result.closed,true)
  assert.ok(env.saved.some(x=>x.rounds===1&&x.pending==='letter'))
  assert.ok(!JSON.stringify(env.status()).includes('preview_evaluate'))
})

test('恢复时发现上一段已经写入扣函回执但尚未汇总，仍只结算一次',async t=>{
  const env=setup(t)
  env.act=({letter,finish})=>{letter();return finish()}
  const job=env.job({maxRounds:1})
  await job.done
  const p=progressStore.read(env.dir,job.id,env.now)
  const base={rounds:0,spent:0,refillRounds:0,upgrades:0,drops:0,cluesGained:0}
  progressStore.write(env.dir,{...p,state:'running',pid:99999999,active:p.lastJob,base,rounds:0,pending:'letter'})
  const out=await env.job({resume:job.id}).done
  assert.deepEqual([out.progress.rounds,out.progress.spent,out.progress.remainingRounds],[1,10,0])
  assert.equal(env.calls.length,1)
})

test('只花线索时即便已到 +9 且重复件足够，也不能提交另收费的增幅',async t=>{
  const env=setup(t,[card(name,{level:9,owned:4})])
  env.act=()=>assert.fail('不消耗普通货币')
  const p=(await env.job().done).progress
  assert.deepEqual([p.state,p.upgrades,p.spent,p.rounds],['blocked',0,0,0])
  assert.match(p.blocked[0].reason,/增幅另耗普通材料和金币/)
  const maxed=setup(t,[card(name,{level:10,owned:1,action:'已达标'})])
  maxed.act=()=>assert.fail('已达标不再开函')
  assert.equal((await maxed.job().done).progress.state,'completed')
})

test('逐格核对武器部件，读取新部件或设计稿时保留其他槽位和原核对日',t=>{
  const {dir}=setup(t)
  const target='万古的诀别',kind='武器'
  const recipe=[{slot:1,name:target+'的剑身',owned:0},{slot:3,name:target+'的剑柄',owned:1}]
  const state={weapons:{[target]:{recipe,recipeChecked:'2026-01-01'}}}
  const stock={kind,target,letters:1,owned:1,shop:true,unit:10,outcome:'verified',reward:'设计稿'+target}
  let first
  for(const gap of recipe){
    const record=recordLetter({...stock,component:{...gap,owned:gap.owned+1}},{kind,target,gap},dir)
    if(gap.slot===1)first=record.parts[1].checked
  }
  const saved=recordLetter({...stock,outcome:'inspect'},{kind,target},dir)
  assert.equal(saved.parts[1].checked,first)
  applyLetter(state,kind,target,dir)
  assert.deepEqual(state.weapons[target].recipe.map(x=>x.owned),[1,2])
  assert.equal(state.weapons[target].recipeChecked,'2026-01-01')
})

test('长连接心跳超时只发一次中断回执，原编号可查，已释放执行锁',async t=>{
  const env=setup(t)
  delete env.storage.create
  const job=env.job()
  const {name,seq,run}=await job.next()
  assert.equal(name,'preview_status')
  env.now+=91000
  job.expire()
  const packet={seq,run,value:{structuredContent:{available:true}}}
  const end=await job.next(packet)
  assert.equal(end.result.progress.state,'interrupted')
  assert.equal(end.result.expired,true)
  assert.equal(env.status(job.id).rounds,0)
  assert.equal(existsSync(join(env.dir,'active')),false)
  await assert.rejects(job.next(packet),/过期或重复/)
  await job.done
})

test('扣函、买函均须有同名缺口。轮换未读清时不能补刷，也不能当作无合适玩法',async t=>{
  const env=setup(t)
  env.act=({info,point,finish})=>{
    Object.assign(info,{level:0,owned:10})
    point('verified')
    info.pendingPurchase=true
    assert.throws(()=>point('purchase'),/同名件缺口/)
    info.pendingPurchase=false
    info.letters=1
    point('verified')
    info.pendingLetter=true
    assert.throws(()=>point('letter'),/同名件缺口/)
    info.pendingLetter=false
    return finish('base_currency')
  }
  assert.equal((await env.job().done).progress.spent,0)
  const game=new EnhancementGame({status:{}})
  game.options=modOptions({target:name,execute:true,cluesOnly:true,element:'暗'})
  await assert.rejects(game.farm({level:-1,owned:0,stage:null,rows:['避险','驱逐','']}),/未读清/)
})

test('毕业调停复用一个会话，零掉落后继续，逐场核实至够，材料本不计入开函',async t=>{
  const env=setup(t,[])
  delete env.storage.create
  const get=env.storage.plan,material='高级武器部件·握柄'
  env.storage.plan=()=>{
    const owned=materialInventory(env.dir)[material]?.owned??18
    return {...get(),breakthrough:{materials:[{mode:'调停',name:material,owned,need:20,missing:20-owned}],
      manual:[{target:'红叶一滴突破',reason:'升阶由本人处理'}]}}
  }
  const job=env.job({maxClues:0})
  t.after(()=>{if(!job.result)job.expire()})
  const client=Function('return ('+source('client.js')+')')()
  let opens=0,boots=0,closes=0,step=0
  const ok=structuredContent=>({structuredContent})
  const expressions=[]
  const calls={
    mcp__dna__browser_step:async a=>ok(await job.next(a)),
    mcp__t3_code__preview_status:async()=>ok({available:true,control:{owner:'agent',ownedByCaller:true},
      ...(opens?{url:'https://dna.yingxiong.com/cloudgame/',tabId:'a'}:{})}),
    mcp__t3_code__preview_open:async()=>{opens++;return ok({tabId:'a'})},
    mcp__t3_code__preview_resize:async()=>ok({}),
    mcp__t3_code__preview_navigate:async()=>ok({}),
    mcp__t3_code__t3_preview_close:async()=>{closes++;return ok({})},
    mcp__t3_code__preview_evaluate:async({expression:s})=>{
      expressions.push(s)
      if(s.includes('function readLobby('))return ok({value:'ready'})
      if(s==="!!document.querySelector('video')")return ok({value:false})
      if(s.includes('const status = window.dnaRun')){
        boots++
        step=0
        if(boots>2)throw Error('多派发')
      }
      if(!s.includes('const s = window.dnaRun;'))return ok({value:true})
      const done=++step===2,owned=boots===2&&done?20:18
      return ok({value:{events:['模拟调停'],finished:1,done,reusable:done,
        material:{name:material,need:20,before:18,owned,enough:owned>=20,gained:owned-18,shots:1,aims:2},
        ...(!done&&{checkpoint:{id:1,action:'wave'}})}})
    }
  }
  const result=await client(calls,'graduation_run',{character,execute:true},undefined,await job.next())
  const p=result.progress
  assert.deepEqual([opens,boots,closes],[1,2,1])
  assert.deepEqual([p.state,p.rounds,p.materialRounds,p.lettersOpened,p.spent,p.refillRounds],['blocked',2,2,0,0,0])
  assert.deepEqual([p.material.owned,p.material.enough,p.blocked[0].manual],[20,true,true])
  assert.equal(env.status().materialRounds,2)
  assert.ok(expressions.every(s=>s.length<=64000))
  assert.ok(expressions.some(s=>s.includes('"mediateBox"')))
  for(const s of expressions.filter(e=>e.includes('const status = window.dnaRun'))){
    Function('return '+s)
    assert.match(s,/new BreakthroughGame\(player\).run/)
    assert.doesNotMatch(s,/runLetterPlan/)
    assert.match(s,/"slot":0/)
  }
  const previous=progressStore.read(env.dir,job.id,env.now)
  const base={rounds:1,materialRounds:1,spent:0,refillRounds:0,upgrades:0,drops:0,cluesGained:0}
  progressStore.write(env.dir,{...previous,state:'running',pid:99999999,active:previous.lastJob,base})
  const resumed=await env.job({resume:job.id}).done
  assert.deepEqual([resumed.progress.rounds,resumed.progress.materialRounds,resumed.progress.lettersOpened],[2,2,0])
  assert.equal(resumed.progress.state,'blocked')
})

test('调停识别失败后先转其他材料，尾声重试一次，无额外购买和误计场次',async t=>{
  const env=setup(t,[])
  const first={mode:'调停',name:'高级武器部件·握柄',need:2,missing:1}
  const second={mode:'角色突破',name:'暗月仪典',element:'暗',need:2,missing:1}
  env.plan.breakthrough={materials:[first,second]}
  const seen=[]
  env.storage.create=(input,options)=>{
    const done=Promise.resolve().then(()=>{
      if(seen.length>=3)throw Error('无进展')
      seen.push(input.material)
      input.verifyAfterQueue()
      const log=new RunProgress(options.id,input,options)
      const ok=input.material===second.name
      if(ok)second.missing=0
      const result={ok,finished:ok?1:0,material:{name:input.material,need:2,before:1,owned:ok?2:1},
        ...(!ok&&{error:'未能连续确认大烟花引信标记或撤离提示'})}
      const event={stage:'调停机关',finished:result.finished,material:result.material}
      options.onProgress(log.update(event),event)
      return {...result,progress:log.finish(result)}
    })
    return {done}
  }
  const {progress:p}=await env.job().done
  assert.deepEqual(seen,[first.name,second.name,first.name])
  assert.deepEqual([p.state,p.rounds,p.materialRounds,p.spent],['blocked',1,1,0])
  assert.match(p.blocked[0].reason,/引信/)
  assert.equal(p.blocked[0].attempts,2)
})

test('整套连续任务一次派发可买并打完多封，子任务重复上报不会重复扣额度', async t=>{
  const env=setup(t)
  env.act=({r,point,info,item,finish})=>{
    assert.equal(r.maxClues,60)
    assert.equal(r.maxRounds,6)
    Object.assign(info,{batchSize:6,pendingPurchase:true})
    point('purchase')
    Object.assign(info,{pendingPurchase:false,letters:6,spent:60,balance:env.balance-60})
    point('verified')
    info.pendingLetter=true
    point('letter')
    Object.assign(info,{pendingLetter:false,rounds:6,letters:0,drops:2,owned:2,level:0})
    point('verified')
    point('verified')
    Object.assign(item,{level:0,owned:2})
    return finish()
  }
  const p=(await env.job({maxRounds:6,maxClues:130}).done).progress
  assert.equal(env.calls.length,1)
  assert.deepEqual([p.rounds,p.lettersOpened,p.drops,p.spent,p.remainingClues,p.remainingRounds],[6,6,2,60,70,0])
  assert.equal(p.pendingCount,undefined)
})

test('四个目标共用的金羽翼在出战前失败，只等一次轮换，仍能继续原密函',async t=>{
  const mods=[name,other,'狮鹫之虚无·燎原','审判者之虚妄献祭'].map(x=>card(x))
  const env=setup(t,mods)
  const error='无法核实自动轮次，目标追加 9 次，读到 99，未出战'
  env.act=({info,letter,finish})=>{
    if(env.calls.length===1){
      Object.assign(info,{stage:null,rows:['拆解','驱逐','避险'],refillReason:'rotation'})
      return finish('error',{error})
    }
    letter()
    return finish()
  }
  const job=env.job({maxRounds:10})
  const cmd=await job.next()
  assert.equal(cmd.name,'dna_wait')
  assert.equal(cmd.args.ms,5000)
  assert.equal(env.calls.length,1)
  const p=env.status(job.id)
  assert.equal(p.state,'running')
  assert.equal(p.failure,error)
  assert.match(p.stage,/金羽翼.*读到 99，未出战.*等待下次密函轮换/)
  assert.deepEqual(p.targets,mods.map(m=>m.name))
  assert.deepEqual([p.spent,p.rounds,p.pending,p.blocked.length],[0,0,undefined,0])
  env.now+=5000
  const done=await job.next({run:cmd.run,seq:cmd.seq,value:{}})
  assert.equal(done.result.progress.rounds,10)
  assert.equal(done.result.progress.state,'paused')
  assert.deepEqual(env.calls[1],['打',name])
})

test('探险快速破解失败先只读对账，同轮换四种密函都避开探险，整点重新允许',async t=>{
  const env=setup(t,[name,other,'狮鹫之虚无·燎原','审判者之虚妄献祭'].map(x=>card(x,{letters:100})))
  env.act=({r,info,point,finish,item})=>{
    if(env.calls.length===1){
      Object.assign(info,{pendingLetter:true,batchSize:100})
      point('letter')
      return finish('error',{error:'未等到 exploring，当前为 puzzle',
        navigation:{phase:'快速破解',mode:'探险',quickAttempts:2,moves:6,recoveries:0,history:[]}})
    }
    if(env.now===start){
      assert.equal(r.skipExploreUntil,start+5000)
      Object.assign(info,{stage:null,rows:['避险','探险/无尽','驱逐'],refillReason:'rotation'})
      return finish('no_wing')
    }
    assert.equal(r.skipExploreUntil,undefined)
    Object.assign(info,{pendingLetter:true,batchSize:100})
    point('letter')
    Object.assign(info,{pendingLetter:false,letters:0,rounds:100})
    item.letters=0
    delete info.batchSize
    point('verified')
    return finish()
  }
  const job=env.job({maxRounds:100})
  const cmd=await job.next()
  assert.deepEqual(env.calls,[['打',name],['查',name],['打',name]])
  assert.equal(cmd.name,'dna_wait')
  const p=env.status(job.id)
  assert.deepEqual([p.pending,p.rounds,p.blocked.length,p.targets.length],[undefined,0,0,4])
  env.now+=5000
  const stop=stopCampaign({job:job.id},env.dir,env.now)
  assert.equal(stop.requested,true)
  await job.next({run:cmd.run,seq:cmd.seq,value:{}})
  const resumed=env.job({resume:job.id})
  const result=await resumed.done
  assert.equal(result.progress.rounds,100)
  assert.equal(result.progress.skipExploreUntil,undefined)
})

test('轮次核对期间已跨整点，直接查看新轮换，不额外等一小时',async t=>{
  const env=setup(t)
  env.act=({info,letter,finish})=>{
    if(env.calls.length===1){
      Object.assign(info,{stage:null,refillReason:'rotation'})
      env.now+=6000
      return finish('error',{error:'无法核实自动轮次，目标追加 9 次，读到 99，未出战'})
    }
    letter()
    return finish()
  }
  const out=await env.job({maxRounds:1}).next()
  assert.equal(out.done,true)
  assert.equal(out.result.progress.rounds,1)
  assert.deepEqual(env.calls,[['打',name],['打',name]])
})

test('奖励全名未核实记入对应目标，其他目标正常继续，保留复查原因',async t=>{
  const env=setup(t,[card(name),card(other,{owned:9,level:0})])
  env.act=({r,letter,finish})=>{
    if(r.target===name)return finish('error',{error:'魔之楔奖励全名未核实'})
    letter(1)
    return finish()
  }
  env.check=({r,finish})=>r.target===name?finish('error',{error:'魔之楔奖励全名未核实'}):finish('inspect')
  const {progress:p}=await env.job().done
  assert.equal(p.rounds,1)
  assert.equal(p.blocked.find(b=>b.target===name).reason,'魔之楔奖励全名未核实')
  assert.deepEqual(env.calls.slice(0,2),[['打',name],['打',other]])
})

test('毕业默认每批 100，10 封只补 90，提交 100 后按整点实际扣函记账',async t=>{
  const env=setup(t,[card(name,{letters:10,owned:9,level:0})])
  const base={...limits({}),rounds:0,spent:0}
  const req=p=>dispatch(env.storage.plan(),p,start).request
  assert.equal(req(base).maxRounds,100)
  assert.equal(req({...base,waves:33}).maxRounds,33)
  assert.equal(req({...base,maxRounds:5}).maxRounds,5)
  assert.equal(req({...base,maxClues:80}).maxClues,80)
  for(const waves of [0,101,'100',3.5])assert.throws(()=>limits({waves}),/含首场/)
  env.act=({info,r,point,finish,item})=>{
    assert.equal(r.maxRounds,100)
    info.pendingPurchase=true
    info.batchSize=91
    assert.throws(()=>point('purchase'),/待确认操作/)
    info.batchSize=90
    point('purchase')
    Object.assign(info,{pendingPurchase:false,spent:900,balance:2100,letters:100})
    delete info.batchSize
    point('verified')
    Object.assign(info,{pendingLetter:true,batchSize:100})
    point('letter')
    env.now+=6000
    Object.assign(info,{pendingLetter:false,rounds:37,letters:63,owned:10})
    item.owned=10
    item.letters=63
    delete info.batchSize
    point('verified')
    return finish()
  }
  const p=(await env.job({waves:100}).done).progress
  assert.deepEqual([p.rounds,p.spent,p.pending,p.waves],[37,900,undefined,100])
  assert.ok(env.saved.some(x=>x.pending==='letter'&&x.pendingCount===100))
  assert.ok(env.saved.some(x=>x.pending==='purchase'&&x.pendingCount===90))
})

test('旧版毕业编号可选新批量，恢复仍保留原上限与已核实进度',async t=>{
  const env=setup(t)
  env.act=({finish})=>finish('unavailable')
  const prior=await env.job({maxClues:500}).done
  const p=progressStore.read(env.dir,prior.job,env.now)
  delete p.waves
  progressStore.write(env.dir,p)
  env.act=({r,finish})=>{
    assert.equal(r.maxRounds,100)
    assert.equal(r.maxClues,500)
    return finish('unavailable')
  }
  const now=await env.job({resume:p.job,waves:100}).done
  assert.equal(now.progress.waves,100)
  assert.equal(now.progress.maxClues,500)
})

test('核账重连保留实际看到的轮次，轮次停滞时继续等待只读复查，接管时退出',async t=>{
  for(const mode of ['settled','stuck','exit','limit','wrong']){
    const env=setup(t,[card(name,{letters:100})])
    const error='密函自动轮次长时间未见战斗恢复或结算'
    env.act=({info,point,finish})=>{
      Object.assign(info,{pendingLetter:true,batchSize:100})
      point('letter')
      return finish('error',{error,navigation:{mode:'探险',phase:'已启动',moves:8,recoveries:0,history:[]}})
    }
    let reads=0
    env.check=({r,o,info,finish})=>{
      reads++
      assert.equal(r.execute,false)
      assert.equal(r.maxClues,0)
      if(mode==='settled'&&reads===2){
        info.letters=0
        return finish('inspect')
      }
      for(const number of ['68/100','68/100','67/100','100/99','101/100']){
        const stage=(mode==='wrong'?'扼守':'探险')+'当前轮次 '+number+'，结算后核对扣函'
        o.onProgress({stage},{stage})
      }
      return finish('error',{error:mode==='limit'?'需要检查云游戏占用或时长':error,ended:mode!=='exit',
        closed:true,exitError:mode==='exit'?'preview_snapshot 操作失败':undefined})
    }
    const p=(await driveReads(env,env.job({maxRounds:100}),2)).progress
    assert.equal(env.calls.filter(([op])=>op==='打').length,1)
    assert.equal(reads,['settled','stuck','wrong'].includes(mode)?2:1)
    if(mode==='settled'){
      assert.deepEqual([p.state,p.rounds,p.lettersOpened,p.pending,p.observedWave],['paused',100,100,undefined,undefined])
    }else{
      assert.deepEqual([p.state,p.rounds,p.spent,p.pending],['review',0,0,'letter'])
      assert.equal(p.observedWave,mode==='wrong'?undefined:68)
      if(mode!=='wrong')assert.match(p.summary,/68\/100/)
    }
  }
})

test('百场驱离只结算一封先核账，同小时其他密函不重复尝试驱离',async t=>{
  const env=setup(t,[card(name,{letters:100}),card(other,{letters:100})])
  env.act=({info,r,item,point,finish,letter})=>{
    if(env.calls.length===1){
      Object.assign(info,{stage:{mode:'驱离'},pendingLetter:true,batchSize:100})
      point('letter')
      item.letters=99
      return finish('error',{error:'未核实密函消耗或奖励，禁止继续'})
    }
    assert.equal(r.skipDriveUntil,start+5000)
    assert.equal(r.target,other)
    assert.equal(r.maxRounds,99)
    info.stage={mode:'扼守'}
    Object.assign(info,{pendingLetter:true,batchSize:99})
    point('letter')
    Object.assign(info,{pendingLetter:false,letters:1,rounds:99})
    item.letters=1
    delete info.batchSize
    point('verified')
    return finish()
  }
  const {progress:p}=await env.job({maxRounds:100}).done
  assert.deepEqual(env.calls,[['打',name],['查',name],['打',other]])
  assert.deepEqual([p.rounds,p.spent,p.pending,p.state],[100,0,undefined,'paused'])
})

test('扼守卡墙且退出菜单未找到或快照失败，只在标签已关闭时核原账，未核清不重放',async t=>{
  for(const mode of ['ok','snapshot','unverified','open','other','takeover','active','finished']){
    const recoverable=mode==='ok'||mode==='snapshot'
    const env=setup(t,[card(name,{letters:100}),card(other,{letters:100})])
    if(mode==='unverified')env.check=({finish})=>finish('error',{error:'未能核实库存'})
    env.act=({info,point,finish,letter,r,tracker})=>{
      if(env.calls.length>3){
        assert.equal(recoverable,true)
        assert.equal(r.skipGuardUntil,start+5000)
        letter()
        return finish()
      }
      assert.equal(r.skipGuardUntil,undefined)
      Object.assign(info,{stage:{mode:'扼守'},pendingLetter:true,batchSize:1})
      point('letter')
      if(mode==='finished')tracker.update({stage:'结算已出现',finished:1})
      return finish('error',{closed:mode!=='open',failedAt:'game',
        exitError:mode==='other'?'preview_act 操作失败':mode==='ok'?'找不到云游戏菜单「退出游戏」':'preview_snapshot 操作失败',
        error:mode==='takeover'?'用户已接管浏览器':'扼守机关定位停止，绕障后仍受阻',
        navigation:{mode:'扼守',phase:mode==='active'?'已启动':'绕障后仍受阻',moves:16,recoveries:3,history:[]}})
    }
    const {progress:p}=await driveReads(env,env.job({maxRounds:1}),1)
    const expected=[['打',name]]
    if(recoverable||mode==='unverified')expected.push(['查',name])
    if(recoverable)expected.push(['打',name],['查',name],['打',name])
    assert.deepEqual(env.calls,expected,mode)
    assert.deepEqual([p.rounds,p.spent,p.pending,p.state],recoverable?[1,0,undefined,'paused']:[0,0,'letter','review'],mode)
  }
})

test('十场羽翼经独立复查后按原毕业编号合并实得，下一批仍可选择百封',async t=>{
  const env=setup(t,[card(name,{letters:100,owned:7,level:0})])
  env.balance=5000
  env.act=({info,point,finish,tracker})=>{
    Object.assign(info,{refillReason:'rotation',pendingRefill:true,batchSize:10,
      wing:{element:'暗',target:'海妖之羽翼·鼓舞·盛怒',mode:'扼守',level:0,presetVerified:true,stageLevel:75}})
    point('refill')
    tracker.update({stage:'扼守自动轮次已结算，观察到 10/10 波',finished:10})
    return finish('error',{error:'未核实密函数量及每场至少增加 10 个线索，已停止补刷'})
  }
  const original=await driveReads(env,env.job({maxRounds:110,waves:100}),1)
  assert.equal(original.progress.state,'review')
  const check={mode:'mod',target:name,element:'暗',execute:false,character}
  const after={...check,letters:100,owned:7,level:0,balance:5098,unit:10,shop:true,outcome:'inspect'}
  assert.equal(reconcile(check,after,env.dir,env.now).cluesGained,98)
  env.balance=5098
  env.act=({info,point,finish,item,r})=>{
    assert.equal(r.maxRounds,100)
    Object.assign(info,{pendingLetter:true,batchSize:100})
    point('letter')
    Object.assign(info,{pendingLetter:false,letters:0,rounds:100})
    item.letters=0
    delete info.batchSize
    point('verified')
    return finish()
  }
  const {progress:p}=await env.job({resume:original.job,waves:100}).done
  assert.deepEqual([p.rounds,p.refillRounds,p.lettersOpened,p.cluesGained,p.spent,p.pending],[110,10,100,98,0,undefined])
  assert.deepEqual(env.calls,[['打',name],['打',name]])
})

test('补购 99 封后扼守卡墙且快照超时，先只读核实 100 封库存再用，累计只扣 990',async t=>{
  const env=setup(t,[card(other,{letters:1,level:0,owned:7})])
  env.balance=9000
  env.act=({info,r,point,finish,item})=>{
    if(env.calls.length===1){
      Object.assign(info,{stage:{mode:'扼守'},pendingPurchase:true,batchSize:99})
      point('purchase')
      item.letters=100
      env.balance=8010
      Object.assign(info,{pendingPurchase:false,spent:990,letters:item.letters,balance:env.balance})
      delete info.batchSize
      point('verified')
      Object.assign(info,{pendingLetter:true,batchSize:100})
      point('letter')
      return finish('error',{error:'扼守机关定位停止，绕障后仍受阻',failedAt:'game',
        navigation:{mode:'扼守',phase:'绕障后仍受阻',moves:18,recoveries:3,history:[]},
        closed:true,exitError:'preview_snapshot 操作失败'})
    }
    assert.deepEqual([r.maxRounds,r.maxClues,info.letters,info.balance],[100,0,100,8010])
    Object.assign(info,{stage:{mode:'扼守'},pendingLetter:true,batchSize:100})
    point('letter')
    item.letters=0
    Object.assign(info,{pendingLetter:false,rounds:100,letters:0})
    delete info.batchSize
    point('verified')
    return finish()
  }
  const {progress:p}=await env.job({maxRounds:100,maxClues:990,waves:100}).done
  assert.deepEqual(env.calls,[['打',other],['查',other],['打',other]])
  assert.deepEqual([p.spent,p.rounds,p.lettersOpened,p.pending],[990,100,100,undefined])
})

test('驱离百封第 71 次结算后空闲断开，核实实际扣函数与掉落才能继续',async t=>{
  const reason='云游戏因长时间未操作断开连接'
  for(const mode of ['ok','oneMore','mismatch','unknown','notClosed','stopped']){
    const env=setup(t,[card(name,{letters:100,owned:7,level:0})])
    env.balance=7000
    env.act=({info,point,tracker,finish,item})=>{
      Object.assign(info,{stage:{mode:'驱离'},pendingLetter:true,batchSize:100})
      point('letter')
      tracker.update({stage:'驱离已结算 71/100',finished:71})
      item.letters=mode==='mismatch'?30:mode==='oneMore'?28:29
      item.owned=10
      env.balance=7150
      return finish('error',{error:mode==='stopped'?'用户已接管浏览器':reason,failedAt:'game',
        idleDisconnected:mode!=='unknown',ended:true,closed:mode!=='notClosed'})
    }
    const {progress:p}=await driveReads(env,env.job({waves:100}),1)
    if(['ok','oneMore'].includes(mode)){
      const actual=mode==='ok'?71:72
      assert.deepEqual([p.rounds,p.lettersOpened,p.drops,p.pending,p.spent],[actual,actual,3,undefined,0])
    }else assert.deepEqual([p.state,p.rounds,p.pending],['review',0,'letter'])
    assert.equal(env.calls.filter(([action])=>action==='打').length,1)
    if(['unknown','notClosed','stopped'].includes(mode))assert.equal(env.calls.length,1)
    else assert.deepEqual(env.calls[1],['查',name])
  }
})

test('兑换后标题或差额未核实持续只读，正常退出才继续核对，不重购',async t=>{
  for(const mode of ['ok','unreadable','mismatch','exit','different']){
    const target='狮鹫之虚无·燎原'
    const env=setup(t,[card(target,{letters:1,owned:4,level:0})])
    env.balance=6000
    let reads=0
    env.act=({info,point,finish,item})=>{
      if(reads){
        assert.equal(mode,'ok')
        assert.equal(info.letters,100)
        Object.assign(info,{pendingLetter:true,batchSize:100})
        point('letter')
        Object.assign(info,{pendingLetter:false,letters:0,rounds:100})
        item.letters=0
        point('verified')
        return finish()
      }
      Object.assign(info,{pendingPurchase:true,batchSize:99})
      point('purchase')
      env.balance=mode==='mismatch'?5009:5010
      item.letters=100
      return finish('error',{error:'魔之楔奖励全名未核实'})
    }
    env.check=({finish})=>{
      reads++
      if(mode==='mismatch'||mode==='ok'&&reads===2)return finish('inspect')
      return finish('error',{error:mode==='different'?'魔之楔奖励持有数未核实':'魔之楔奖励全名未核实',
        ended:mode!=='exit',closed:true})
    }
    const {progress:p}=await driveReads(env,env.job({waves:100,maxRounds:100,maxClues:990}),3)
    assert.equal(reads,mode==='exit'?1:mode==='ok'?2:3,mode)
    assert.deepEqual(env.calls.map(a=>a[0]),['打',...Array(reads).fill('查'),...(mode==='ok'?['打']:[])])
    assert.deepEqual([p.rounds,p.spent,p.pending],mode==='ok'?[100,990,undefined]:[0,0,'purchase'])
  }
})

test('余额暂时读不清时整套任务等待新帧，读清后才花费',async t=>{
  const env=setup(t)
  env.act=({letter,finish})=>{
    if(env.calls.length<4)return finish('error',{error:'线索数核对失败',closed:true,ended:true})
    letter()
    return finish()
  }
  env.check=({finish})=>env.calls.length<4?finish('error',{error:'线索数核对失败'}):finish('inspect')
  const {progress:p}=await driveReads(env,env.job({maxClues:10,maxRounds:1}))
  assert.deepEqual(env.calls.map(x=>x[0]),['打','查','查','查','打'])
  assert.deepEqual([p.rounds,p.spent,p.pending,p.recheck],[1,10,undefined,undefined])
  assert.equal(env.balance,2990)
  assert.deepEqual(env.saved.filter(x=>x.waitUntil).map(x=>x.recheck.attempt),[1,2,3])
})

test('扣款或出战未确认后只读复查，不因旧帧、空读数或连续差额重放',async t=>{
  for(const purchase of [true,false]){
    const env=setup(t,[card(name,{letters:purchase?0:1})])
    let actions=0,reads=0
    env.act=({buy,letter,finish})=>{
      actions++
      if(purchase&&actions===1){
        buy(false)
        return finish('error',{error:'未能核实线索扣除数，已停止且不重试'})
      }
      letter(0,purchase)
      return purchase?finish():finish('error',{error:'未等到 result'})
    }
    env.check=({r,info,finish})=>{
      assert.equal(r.execute,false)
      assert.equal(r.maxClues,0)
      assert.equal(r.target,name)
      reads++
      if(reads===1)Object.assign(info,{letters:purchase?0:1,balance:3000})
      if(reads===2)return finish('error',{error:'线索数核对失败'})
      if(reads===3)info.balance=2981
      return finish('inspect')
    }
    const first=await driveReads(env,env.job({maxRounds:1,maxClues:10}))
    const q=first.progress
    assert.deepEqual([reads,actions,q.state,q.pending,q.rounds,q.spent],[3,1,'review',purchase?'purchase':'letter',0,0])
    assert.deepEqual([q.recheck.attempt,q.recheck.intervention,q.recheck.observed.balance],[3,true,2981])
    assert.match(env.status(first.job).stage,/主 Agent 介入/)
    assert.match(q.next,/主 Agent 立即介入/)
    assert.deepEqual(env.saved.filter(x=>x.waitUntil).map(x=>Date.parse(x.waitUntil)-Date.parse(x.updatedAt)),
      [5000,10000])
    const p=(await env.job({resume:first.job}).done).progress
    assert.deepEqual([reads,actions,p.rounds,p.spent,p.pending,p.recheck],[4,purchase?2:1,1,purchase?10:0,undefined,undefined])
  }
})

test('余额连续三次读不清转交主 Agent，不生成消费意图或再派单',async t=>{
  const env=setup(t)
  env.act=env.check=({finish})=>finish('error',{error:'线索数核对失败'})
  const {progress:p}=await driveReads(env,env.job())
  assert.deepEqual(env.calls.map(x=>x[0]),['打','查','查','查'])
  assert.deepEqual([p.state,p.recheck.intervention,p.recheck.attempt,p.pending,p.spent],['interrupted',true,3,undefined,0])
  assert.match(p.stage,/线索数核对失败/)
})

test('待核期间停止后按原编号继续，扣款只计一次，不占用新额度',async t=>{
  const env=setup(t)
  env.act=({buy,finish})=>{buy(false);return finish('error')}
  env.check=({finish})=>finish('error',{error:'线索数核对失败'})
  const first=await driveReads(env,env.job({maxRounds:1,maxClues:10}),2)
  assert.deepEqual([first.progress.state,first.progress.pending,first.progress.spent],['review','purchase',0])
  delete env.check
  env.act=({r,letter,finish})=>{
    assert.equal(r.maxClues,0)
    letter()
    return finish()
  }
  const p=(await env.job({resume:first.job}).done).progress
  assert.deepEqual([p.rounds,p.spent,p.lettersOpened,p.pending,env.balance],[1,10,1,undefined,2990])
})

test('零收益补刷后本小时不再补，先用库存，缺线索则等轮换',async t=>{
  for(const stock of [0,1]){
    const env=setup(t,[card(name,{letters:stock})])
    env.balance=0
    env.act=({r,info,point,finish,letter})=>{
      if(env.calls.length===1){
        info.wing={element:'暗',target:'海妖之羽翼·鼓舞·盛怒',level:0,mode:'扼守',presetVerified:true}
        info.pendingRefill=true
        point('refill')
        Object.assign(info,{pendingRefill:false,rounds:1,refillRounds:1})
        point('verified')
        return finish('refilled')
      }
      assert.equal(r.refill,false)
      assert.ok(stock)
      letter()
      return finish()
    }
    const job=env.job({maxRounds:3})
    const cmd=await job.next()
    assert.equal(cmd.name,'dna_wait')
    assert.equal(cmd.args.ms,5000)
    const p=env.status(job.id)
    assert.deepEqual([p.refillRounds,p.cluesGained,p.rounds,env.calls.length],[1,0,1+stock,1+stock])
    stopCampaign({job:job.id},env.dir,env.now)
    await job.next({run:cmd.run,seq:cmd.seq,value:{}})
  }
})

test('金羽翼结算一次，复查余额先倒退后净增 2，原场和收益只进总账一次',async t=>{
  const env=setup(t,[card(name,{letters:1})])
  env.balance=4000
  env.act=({info,point,tracker,finish})=>{
    Object.assign(info,{pendingRefill:true,refillReason:'rotation',
      wing:{target:'海妖之羽翼·鼓舞·盛怒',element:'暗',level:0,presetVerified:true,mode:'扼守'}})
    point('refill')
    tracker.update({finished:1,stage:'扼守已完成 1 波'})
    return finish('error',{error:'线索数核对失败'})
  }
  env.check=({info,finish})=>{
    info.balance=env.calls.length===2?3999:4002
    return finish('inspect')
  }
  const {progress:p}=await driveReads(env,env.job({maxRounds:1}))
  assert.deepEqual(env.calls,[['打',name],['查',name],['查',name]])
  assert.deepEqual([p.state,p.balance,p.refillRounds,p.rounds,p.cluesGained,p.spent,p.lettersOpened,p.pending],
    ['paused',4002,1,1,2,0,0,undefined])
})

test('只读恢复遇到接管、登录或队列中断，不建立复查循环',async t=>{
  for(const failure of [{error:'用户已接管浏览器'},{error:'需要本人在官网完成登录或验证'},{failedAt:'queue'}]){
    const env=setup(t)
    env.act=({buy,finish})=>{buy(false);return finish('error')}
    env.check=({finish})=>finish('error',failure)
    const {progress:p}=await env.job().done
    assert.deepEqual([p.state,p.pending,p.recheck,p.spent],['review','purchase',undefined,0])
    assert.deepEqual(env.calls,[['打',name],['查',name]])
  }
})
