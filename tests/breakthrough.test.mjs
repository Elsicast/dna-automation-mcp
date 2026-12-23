import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {RunProgress} from '../src/runtime/progress.mjs'
import {optionsFor,roleParts,weaponParts} from '../src/runtime/commission.mjs'
import {planBreakthrough} from '../src/graduation/graduation.mjs'
import {recordMaterial,materialInventory} from '../src/runtime/observations.mjs'
import {dispatch} from '../src/graduation/campaign-plan.mjs'

const source=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8')
const marks=Object.assign({},...['marks','modmarks','breakthrough-marks'].map(n=>JSON.parse(source('assets/'+n+'.json'))))
const {GameScreen,Player,BreakthroughGame,allowed}=Function(
  ['src/game/vision.js','src/game/controls.js','src/game/game.js','src/game/mod-plan.js','src/game/breakthrough.js'].map(source).join('\n')+
  '\nreturn {GameScreen,Player,BreakthroughGame,allowed}')()
const weapon={mode:'调停',material:'高级武器部件·握柄',need:20}
const role={mode:'角色突破',element:'暗',material:'暗月仪典',need:92}

function makeGame(){
  const events=[]
  const p={screen:new GameScreen(marks),video:{readyState:3,paused:false},videoTime:0,
    status:{material:{},finished:0,navigation:{}},log(){},sleep:async()=>{},
    read(){this.videoTime++;return 'unknown'},
    press:async key=>events.push(key),mouse:async(...args)=>events.push(args),
    relative:(...args)=>events.push(args),shoot:async()=>events.push('shoot'),
    wait:async states=>{events.push(states[0]);return states[0]},
    checkpoint:async name=>events.push(name)}
  const b=new BreakthroughGame(p)
  return {p,b,s:p.screen,events}
}

test('两类普通委托使用已核对过的 36 个材料格，调停不加入密函或日常',()=>{
  assert.deepEqual(allowed,['驱离','扼守','探险'])
  assert.equal(weaponParts.length,18)
  assert.equal(Object.values(roleParts).flat().length,18)
  for(const [element,parts] of Object.entries(roleParts))for(const [slot,material] of parts.entries())
    assert.equal(optionsFor({...role,element,material}).slot,slot)
  for(const [i,material] of weaponParts.entries())assert.equal(optionsFor({...weapon,material}).slot,i)
  for(const invalid of [{...weapon,element:'暗'},{...role,element:'火'},{...role,need:0},{mode:'角色突破'},
    {mode:'调停',material:role.material,need:1},{mode:'调停',need:1},{...weapon,mode:'daily'},
    {...role,mode:'探险'},{mode:'通缉'},{...weapon,waves:100}])assert.throws(()=>optionsFor(invalid))
})

test('图像重放验证 VII、80 级、预设、远程武器和箱子，缺任一凭据不点开始',()=>{
  const {b,s}=makeGame()
  const names=['mediate','mediateText','mediateTeam','mediateBox','mediateWeapon','mediateRewards',
    'mediateTier','mediate80','begin']
  for(const omit of [null,...names]){
    const data=new Uint8ClampedArray(1280*720*4)
    function gray(x,y,v){const i=(y*1280+x)*4;data.fill(v,i,i+3)}
    for(let x=80;x<120;x++)for(let y=408;y<418;y++)gray(x,y,245)
    for(const name of names){
      if(name===omit)continue
      const [x,y,w,h,k,raw]=marks[name],samples=Buffer.from(raw,'base64')
      for(let i=0;i<Math.floor(w/k)*k;i++)for(let j=0;j<Math.floor(h/k)*k;j++)
        gray(x+i,y+j,samples[Math.floor(j/k)*Math.floor(w/k)+Math.floor(i/k)])
    }
    s.read(data)
    assert.equal(b.weaponReady(),!omit,omit??'全匹配')
  }
})

test('只有红色中心、深色菱形边缘和模板同时匹配，才对准引信',()=>{
  const {b,s}=makeGame(), data=new Uint8ClampedArray(1280*720*4)
  const bytes=Buffer.from(marks.fuseMark[5],'base64')
  for(let y=0;y<20;y++)for(let x=0;x<20;x++){
    const i=((y+369)*1280+630+x)*4
    data.fill(bytes[20*y+x],i,i+3)
  }
  s.read(data)
  assert.equal(b.fuse(),undefined)
  const center=(379*1280+640)*4
  data.set([232,50,65],center)
  s.read(data)
  assert.equal(b.fuse(),undefined)
  for(const d of [1,-1,1280,-1280]){
    data.set([234,59,70],center+8*d)
    data.set([142,21,34],center+20*d)
  }
  s.read(data)
  assert.deepEqual([b.fuse()?.x,b.fuse()?.y],[640,379])
})

test('走近机关减速，F 暴露、F 快破，按红标两次修正后点射，Z 后等结算再记一场',async()=>{
  const {p,b,s,events}=makeGame()
  let index=0,phase='approach',aim=0
  const steps=[[625,298,64],[613,324,81],[579,360],[554,406]]
  s.has=()=>true
  s.marker=mini=>{
    const [x,y,my]=steps[index]
    return mini?my?{x:96,y:my,score:.9}:null:{x,y,score:.92,source:'label'}
  }
  s.camera=()=>({x:0,y:-1})
  b.atFuse=()=>index===steps.length
  b.weaponStart=async()=>{}
  b.battleState=()=>phase
  b.fuse=()=>[{x:629,y:158},{x:640,y:322},{x:640,y:374}][aim]
  p.press=async(key,ms)=>{
    if(key==='w'){events.push(ms);index++}
    else {events.push(key);if(key==='f')phase=phase==='approach'?'puzzle':'active'}
  }
  p.relative=(type,x,y)=>{events.push([type,x,y]);aim++}
  p.shoot=async()=>{phase='extract';events.push('shoot')}
  b.exit=async()=>events.push('exit')
  await b.mediate()
  assert.deepEqual(events,[2600,1974,435,290,'f','f',['mousemove',-5,-85],['mousemove',0,-28],
    'shoot','z','result','wave','exit'])
  assert.equal(p.status.finished,1)
})

test('撤离点未开放、宠物不符、画面冻结或未见结果时不追加输入、不记完成',async()=>{
  for(const missing of ['extract','supportKey','supportBox','frame','result']){
    const {p,b,s,events}=makeGame()
    s.has=key=>key!==missing
    b.battleState=()=>missing==='extract'?'active':'extract'
    if(missing==='frame')p.read=()=>{}
    let reads=0
    p.sleep=async()=>{if(++reads>3)throw Error('断线')}
    p.wait=async()=>{throw Error('未等到 result')}
    await assert.rejects(b.extract(),/断线|未等到/)
    assert.deepEqual(events,missing==='result'?['z']:[])
    assert.equal(p.status.finished,0)
  }
})

test('射击与控制中断都松开鼠标右键，不造成近战冲刺',async()=>{
  const got=[]
  const p=Object.assign(Object.create(Player.prototype),{check(){},held:new Set(),
    relative:(...a)=>got.push(a),sleep:async()=>{throw Error('断线')}})
  await assert.rejects(p.shoot(),/断线/)
  p.release()
  assert.deepEqual(got,[['mousedown',0,0,2,2],['mouseup',0,0,2,0]])
})

test('首通奖励偏移一格，核对属性、材料名称及两次库存，任何冲突均拒绝',async()=>{
  for(const mismatch of ['', 'title','count','type']){
    const {p,b,s,events}=makeGame()
    b.roleReady=()=>true
    p.read=()=>{p.videoTime++;return '探险'}
    s.has=name=>name==='firstReward'
    s.find=()=>({x:172,y:420})
    s.score=()=>1
    const read=x=>[[x,.99],[x,.88]]
    p.labels=async()=>[read(mismatch==='title'?'启迪透镜':'暗月仪典'),read(mismatch==='type'?'水属性突破材料':'暗属性突破材料'),
      read('持有数：94'),read('持有数：'+(mismatch==='count'?9:94))]
    const check=b.inventory(optionsFor(role))
    if(mismatch)await assert.rejects(check,/持有数/)
    else assert.equal(await check,94)
    assert.deepEqual(events[0],[127,631])
  }
})

test('按库存总量停止，允许概率掉落零件数为零，满库存不进本',async()=>{
  for(const [options,stock,runs] of [[weapon,[18,18,19,21],3],[role,[91,94],1],[weapon,[20],0]]){
    const {p,b}=makeGame()
    b.openStage=async()=>{}
    b.inventory=async()=>stock.shift()
    b.roleWave=b.mediate=async()=>{p.status.finished++}
    await b.run(optionsFor({...options,waves:6}))
    assert.equal(p.status.finished,runs)
    assert.equal(p.status.material.verifiedRounds,runs)
    assert.equal(p.status.material.enough,true)
    assert.equal(p.status.material.gained,runs===0?0:3)
  }
})

test('角色材料最后一波必须看到委托完成，投票后断线不能计入结算',async()=>{
  for(const disconnected of [false,true]){
    const {b,p,events}=makeGame()
    p.read=()=> 'vote'
    p.wait=async ([state])=>{
      events.push(state)
      if(state==='result'&&disconnected)throw Error('断线')
      return state
    }
    b.startWave=async()=>true
    b.exit=async()=>events.push('exit')
    const run=b.finishEndless('探险',1)
    if(disconnected)await assert.rejects(run,/断线/)
    else await run
    assert.deepEqual(events,['vote',[430,493],'result',...(disconnected?[]:['wave','exit'])])
    assert.equal(p.status.finished,disconnected?0:1)
  }
})

test('已结算但复核库存前断线，保留场次和上次持有数，不把未知掉落计为零',t=>{
  const dir=mkdtempSync(join(tmpdir(),'dna-material-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const log=new RunProgress(randomUUID(),optionsFor(weapon),{dir})
  const material={name:weapon.material,need:20,before:5,owned:5,verifiedRounds:0}
  log.update({stage:'进场',finished:0,material})
  log.update({stage:'已结算',finished:1,checkpoint:'wave',material})
  const receipt=log.finish({ok:false,error:'视频断线',material})
  assert.equal(receipt.rounds,1)
  assert.equal(receipt.material.owned,5)
  assert.equal(receipt.material.gained,undefined)
  assert.match(receipt.summary,/库存待复查/)
})

test('按对应等级的实测配方产生独立普通委托，过期、错类别、满级及未持有都不派发',t=>{
  const dir=mkdtempSync(join(tmpdir(),'dna-parts-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const build={character:'贝蕾妮卡',element:'暗',weapons:[{name:'红叶一滴',category:'近战武器'}]}
  const recipe=({material,need})=>({level:70,owned:true,breakthrough:{level:70,checked:'2026-12-16',materials:[{name:material,need,owned:1}]}})
  const state={characters:{贝蕾妮卡:recipe(role)},weapons:{红叶一滴:recipe(weapon)}}
  const now=Date.parse('2026-12-17T16:00:00+08:00')
  const get=()=>planBreakthrough(build,state,now)
  const plan={origin:{verified:true},guide:{},summary:{},role:{name:build.character,action:'已满溯'},mods:[],weapons:[],breakthrough:get()}
  const ledger={maxClues:0,maxRounds:null,rounds:0,spent:0,rotationAt:now+100000}
  assert.deepEqual(get().materials.map(x=>x.missing),[91,19])
  assert.deepEqual(dispatch(plan,ledger,now).request,{...role,waves:24,execute:true})
  assert.equal(dispatch(plan,{...ledger,maxRounds:8,rounds:2},now).request.waves,6)
  const info={name:role.material,need:92,element:'暗',before:91,owned:94,gained:3,enough:true}
  assert.throws(()=>recordMaterial({...info,owned:5},optionsFor(role),dir,now))
  recordMaterial(info,optionsFor(role),dir,now)
  state.partStock=materialInventory(dir)
  plan.breakthrough=get()
  assert.equal(dispatch(plan,ledger,now).request.material,weapon.material)
  assert.equal(dispatch(plan,{...ledger,maxRounds:1,rounds:1},now).state,'paused')
  state.characters.贝蕾妮卡.level=80
  for(const value of [{level:60},{level:80},{owned:false},{breakthrough:undefined},
      {breakthrough:{...recipe(weapon).breakthrough,materials:[{name:'高级武器部件·枪管',need:2}]}}]){
    state.weapons.红叶一滴={...recipe(weapon),...value}
    assert.deepEqual(get().materials,[])
  }
})

test('角色突破按进场前实测缺口成批，批后核实库存，够用不再进本',async()=>{
  const entries=[],stock=[82,95]
  const p={log(){},status:{finished:0}}
  const b=new BreakthroughGame(p)
  b.openStage=async()=>{}
  b.inventory=async()=>stock.shift()
  b.roleWave=async(e,n)=>{entries.push([e,n]);p.status.finished+=n}
  await b.run(optionsFor({...role,waves:12}))
  assert.deepEqual(entries,[['暗',4]])
  assert.equal(p.status.material.verifiedRounds,4)
  assert.equal(p.status.material.gained,13)
  assert.equal(p.status.material.enough,true)
})

test('单独指定角色材料目标时自动估算，明确指定一场照旧，调停不自动扩量',()=>{
  assert.equal(optionsFor(role).waves,24)
  assert.equal(optionsFor({...role,waves:1}).waves,1)
  assert.equal(optionsFor({...role,need:1e6}).waves,98)
  assert.equal(optionsFor(weapon).waves,1)
})
