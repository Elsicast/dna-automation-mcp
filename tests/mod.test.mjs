import {readFileSync} from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {BrowserJob} from '../src/runtime/bridge.mjs'
import {apply} from '../dsh-adapter.mjs'
const source = file=>readFileSync(new URL('../'+file,import.meta.url),'utf8')
const {modOptions,decide,canConsume,pickStage,verifiedQuote,countLabel,
  validMaterials,gearLevel,materialCount,EnhancementGame}=Function(
  ['src/game/game.js','src/game/mod-plan.js','src/game/mod-game.js','src/game/mod-actions.js','src/game/enhance.js'].map(source).join('\n')+
  '\nreturn {modOptions,decide,canConsume,pickStage,verifiedQuote,countLabel,validMaterials,gearLevel,materialCount,EnhancementGame}')()
const target='狮鹫之虚无·燎原'
const options=modOptions({target,element:'暗',execute:true,maxRounds:3,maxClues:20})
const state={stage:{mode:'扼守'},spent:0,letters:0,owned:0,level:-1,balance:100,rounds:0,element:'暗'}
const quote={target,balance:100,isClue:true,element:'暗',unit:10,quantity:1,gold:true,letters:0,owned:0}
test('默认只查询，未明确允许不能消费',()=>{
  assert.equal(modOptions({target}).execute,false)
  assert.equal(modOptions({target}).maxClues,0)
  assert.throws(()=>modOptions({target,maxClues:10}))
  for (const invalid of [{target:'a()'},{element:'金'},{maxRounds:101},{execute:1},{maxClues:11}])
    assert.throws(()=>modOptions({...options,...invalid}))
  assert.equal(decide(state,modOptions({target})),'inspect')
})
test('只刷库存模式跳过强化并限制指定玩法，单次用完额度后直接返回',async()=>{
  const o=modOptions({target,element:'暗',stockOnly:true,onlyMode:'探险',execute:true})
  assert.equal(o.refill,false)
  assert.equal(o.maxClues,0)
  assert.deepEqual(pickStage(['驱离','探险/无尽','扼守'],o.onlyMode),{mode:'探险',index:1})
  assert.equal(pickStage(['驱离','调停','扼守'],o.onlyMode),null)
  for(const invalid of [{refill:true},{stockOnly:'false'},{onlyMode:'驱逐'},{maxClues:10}])
    assert.throws(()=>modOptions({...o,...invalid}))
  const game=new EnhancementGame({checkpoint:async k=>assert.equal(k,'verified')})
  const info={...state,owned:13,letters:5,stage:{mode:'探险'},shop:true,levels:[0]}
  game.options=o
  game.strengthen=async()=>assert.fail('库存模式不能增幅')
  game.details=async(i,buy)=>{assert.ok(!buy);return {level:0}}
  game.openLetter=async i=>{i.letters--;i.rounds++}
  await game.farm(info)
  assert.deepEqual([info.outcome,info.rounds,info.letters],['farmed',1,4])
})

test('首件刷取先用库存，无目标才逐封购买，出货后不进入强化',async()=>{
  const o=modOptions({target,element:'暗',firstCopy:true,maxClues:10,onlyMode:'驱离',execute:true,maxRounds:2})
  const before={...state,target,element:'暗',letters:0,level:-1,balance:100,owned:0,shop:true,stage:{mode:'驱离'}}
  assert.equal(decide(before,o),'buy')
  assert.equal(decide({...before,letters:1},o),'open')
  assert.equal(verifiedQuote(before,quote,o),true)
  assert.equal(verifiedQuote({...before,owned:1,level:0},{...quote,owned:1},o),false)
  assert.equal(verifiedQuote({...before,stage:{mode:'扼守'}},quote,o),false)
  const game=new EnhancementGame({checkpoint:async name=>assert.equal(name,'verified')})
  const actions=[]
  game.options=o
  game.strengthen=async()=>assert.fail('首件模式不能强化')
  game.letters=async()=>({...before})
  game.details=async(i,buy)=>{
    if(buy){actions.push('buy');i.spent+=10;i.letters++}
    return {level:i.owned?0:-1}
  }
  game.openLetter=async i=>{actions.push('open');i.rounds++;i.letters--;i.owned++}
  const info={...before}
  await game.farm(info)
  await game.farm(info)
  assert.deepEqual(actions,['buy','open'])
  assert.deepEqual([info.owned,info.spent,info.outcome],[1,10,'farmed'])
  assert.throws(()=>modOptions({...o,refill:true}))
})

test('只在魔之楔栏选关，拒绝同名近似或其他委托',()=>{
  assert.deepEqual(pickStage(['探险/无尽','避险','扼守/无尽']),{mode:'扼守',index:2})
  assert.deepEqual(pickStage(['驱逐','探险／无尽','驱离']),{mode:'驱离',index:2})
  assert.equal(pickStage(['驱逐','避险','拆解']),null)
})
test('存量优先，先核实轮换和预算再刷线索，达标停止',()=>{
  for (const [extra,expected] of [[{level:10},'complete'],[{letters:120},'open'],[{stage:null},'rotation'],
    [{balance:9},'wing'],[{spent:20,balance:9},'budget'],[{rounds:3},'limit'],[{shop:false},'unavailable'],[{},'buy']])
    assert.equal(decide({...state,shop:true,...extra},options),expected)
})
test('购买逐封校验名称、属性、货币、存量和单价',()=>{
  assert.ok(verifiedQuote(state,quote,options))
  for (const extra of [{target:'狮鹫之虚无·极昼'},{element:'火'},{unit:20},{quantity:2},{isClue:false},
    {balance:90},{gold:false},{letters:1},{owned:1}])
    assert.ok(!verifiedQuote(state,{...quote,...extra},options))
  for (const extra of [{level:10},{spent:20},{rounds:3},{letters:1},{stage:{mode:'驱逐'}},
    {pendingPurchase:true},{pendingLetter:true},{pendingUpgrade:{}},{level:null}])
    assert.ok(!verifiedQuote({...state,...extra},quote,options))
})
test('禁止使用非同名、异属性、通用、带锁、在用、已强化及状态不明的素材',()=>{
  const item={name:target,element:'暗',gold:true,universal:false,locked:false,equipped:false,level:0}
  assert.ok(canConsume(item,target,'暗'))
  for(const change of [{name:target+'一'},{element:'雷'},{gold:false},{universal:true},{locked:true},{equipped:true},{level:1}])
    assert.ok(!canConsume({...item,...change},target,'暗'))
  for(const k of Object.keys(item)) assert.ok(!canConsume({...item,[k]:undefined},target,'暗'))
})
test('库存 OCR 要求两种处理方式一致',()=>{
  assert.equal(countLabel([['持有数：0',.99],['持有数：0',.97],['持有数：',.99]]),0)
  assert.equal(countLabel([['持有数：10',.95],['持有数：1',.99],['持有数：10',.4]]),null)
})
test('基础等级与材料计数不接受缺字或有歧义的识别值',()=>{
  const pair=s=>[[s,.97],[s,.94]]
  assert.equal(gearLevel(pair('+0/5')),0)
  assert.equal(gearLevel(pair('+7/5')),7)
  for(const unusable of ['0/5','+0/5折','+0','+0/6']) assert.equal(gearLevel(pair(unusable)),null)
  assert.deepEqual(materialCount(pair('消耗素材（1/2）')),{selected:1,total:2})
  assert.equal(materialCount(pair('消耗素材（3/2）')),null)
  assert.equal(materialCount([['(0/1)',.96],['(0/2)',.96]]),null)
  assert.equal(materialCount(pair('消耗素材(01)')),null)
  assert.deepEqual(materialCount(pair('消耗素材(01)'),pair('0'),pair('1')),{selected:0,total:1})
  assert.equal(materialCount(pair('(1/2)'),pair('1'),pair('3')),null)
  assert.equal(materialCount(pair('(01)'),pair('2'),pair('1')),null)
  assert.equal(materialCount(pair('(01)'),pair('0'),pair('0')),null)
  assert.deepEqual(materialCount(pair('消耗素材(11)'),pair('1'),[['1',.864],['1',.967],['1',.708]],pair('1')),{selected:1,total:1})
  assert.equal(materialCount(pair('(1/2)'),pair('1'),pair('2'),pair('3')),null)
})
test('一次增幅要逐格核对数量、来源和状态，保留主体',()=>{
  const base={target,element:'暗',level:7,owned:3}
  const a={name:target,element:'暗',gold:true,universal:false,equipped:false,locked:false,level:0,slot:1,index:0}
  const b={...a,slot:2,index:1}
  assert.ok(validMaterials(base,2,[a,b]))
  assert.ok(!validMaterials(base,2,[a]))
  for(const change of [{slot:1},{index:0},{universal:true},{locked:true},{equipped:true},{level:1},{name:'其他'}])
    assert.ok(!validMaterials(base,2,[a,{...b,...change}]))
  for(const change of [{owned:2},{level:10},{level:3},{element:''}])
    assert.ok(!validMaterials({...base,...change},2,[a,b]))
})
test('选函预览仅限指定属性的只读请求，并只走预览分支',async()=>{
  const read={target,element:'暗',previewSelection:true}
  for(const change of [{execute:true},{element:''},{previewSelection:'true'},{maxClues:10}])
    assert.throws(()=>modOptions({...read,...change}))
  const player={status:{},screen:{}}
  const game=new EnhancementGame(player)
  game.openJournal=async()=>{}
  game.inspect=async()=>Object.assign(game.report,{shop:true,letters:100,stage:{mode:'扼守'},presetVerified:true})
  let preview
  game.openLetter=async(info,value)=>{preview=value;assert.equal(info.letters,100)}
  await game.run(modOptions(read))
  assert.equal(preview,true)
  assert.equal(player.status.mod.selectionVerified,true)
  assert.equal(player.status.mod.rounds,0)
  assert.equal(player.status.mod.spent,0)
})
test('基础费用预览只允许只读，核对角色属性和主体，不登记或确认升级',async()=>{
  const read={target,element:'暗',previewBase:true}
  for(const change of [{execute:true},{element:''},{previewBase:'true'},{maxClues:10}])
    assert.throws(()=>modOptions({...read,...change}))
  const clicks=[]
  const pair=x=>[[x,.99],[x,.99]]
  const player={status:{},screen:{has:()=>true,find:key=>key==='levelArrow'?{y:384}:{y:351}},
    read:()=>{},mouse:async(x,y)=>clicks.push([x,y]),
    labels:async regions=>regions.map(([x])=>pair(({69:'升级/'+target,874:'0>5',1063:'升级',
      692:'733.9k /4500',755:'51.3M/22500'})[x]))}
  const game=new EnhancementGame(player)
  const info={target,element:'暗',category:'角色',shop:true,owned:12,level:0}
  let opened=0
  game.openJournal=async()=>{}
  game.inspect=async()=>Object.assign(game.report,info)
  game.gear=async()=>{opened++}
  await game.run(modOptions(read))
  assert.equal(player.status.mod.outcome,'inspect')
  assert.deepEqual(player.status.mod.basePreview,{from:0,to:5,material:4500,coins:22500})
  assert.equal(player.status.mod.pendingUpgrade,undefined)
  assert.deepEqual(clicks,[[1160,398]])
  for(const change of [{level:null},{level:5},{shop:false},{category:'近战武器'},{owned:0},{element:'火'}])
    await assert.rejects(game.previewBase({...info,...change}),/只可预览/)
  await assert.rejects(game.baseUpgrade(info),/基础升级货币/)
  assert.equal(opened,1)
  const readPanel=player.labels
  player.labels=regions=>regions[0][0]===692?[pair('4500'),pair('51.3M/22500')]:readPanel(regions)
  await assert.rejects(game.previewBase(info),/所需资源数量/)
  assert.deepEqual(clicks,[[1160,398],[1160,398]])
})

test('下一档增幅只读预览核实费用及可用件，始终不提交并清理临时选择',async()=>{
  const request={target,element:'暗',execute:false,previewAmplify:true}
  for(const change of [{element:''},{execute:true},{previewAmplify:'true'},{maxClues:10},{previewBase:true},{previewSelection:true}])
    assert.throws(()=>modOptions({...request,...change}))
  for(const mode of ['enough','short','none','changed','max','base','other','unknown','zero','moved']){
    let selected=0,checks=0
    const taps=[]
    const pair=v=>[[v,.98],[v,.99]]
    const player={status:{},screen:{has:()=>true},read(){},log(){},mouse:async(x,y)=>taps.push([x,y]),
      labels:async()=>{
        assert.equal(selected,2)
        assert.equal(checks,1)
        return mode==='zero'?[pair('0'),pair('0')]:[pair('9000'),pair('45000')]
      },checkpoint:()=>assert.fail('只读不能登记消耗')}
    const g=new EnhancementGame(player)
    g.openJournal=g.verifyTitle=g.gear=async()=>{}
    g.letters=async()=>({target,element:mode==='other'?'水':'暗',category:'角色',owned:mode==='none'?2:7,shop:mode!=='unknown'})
    g.details=async()=>({level:mode==='base'?4:mode==='max'?10:8})
    g.countMaterials=async()=>({selected:mode==='changed'&&selected?0:selected,total:2})
    g.material=async(info,slot)=>{
      if(mode==='short'&&slot===1)return null
      selected++
      return {slot,index:slot,name:target,element:'暗',level:0,gold:true,locked:false,equipped:false,universal:false}
    }
    g.checkSelected=()=>{
      if(++checks===2&&mode==='moved')throw Error('预览变动')
    }
    if(['changed','base','max','other','unknown','zero','moved'].includes(mode)){
      await assert.rejects(g.run(modOptions(request)),/计数变化|增幅预览|只升级|金币未核实|预览变动/)
      assert.equal(player.status.mod.amplifyPreview?.coins,undefined)
    }else{
      await g.run(modOptions(request))
      assert.equal(player.status.mod.outcome,'inspect')
      assert.equal(checks,mode==='enough'?2:0)
      assert.deepEqual(player.status.mod.amplifyPreview,{from:8,to:9,...mode==='enough'&&{material:9000,coins:45000},
        requiredCopies:2,verifiedCopies:mode==='none'?0:mode==='short'?1:2})
    }
    assert.deepEqual(taps,selected?[[777,466],[793,580]]:[])
    assert.equal(player.status.mod.pendingUpgrade,undefined)
  }
})

test('基础升级提交仍需单项执行授权，通过预览并登记后再核对画面',async()=>{
  for(const changed of [false,true]){
    const events=[]
    const info={target,level:0}
    const game=new EnhancementGame({read:()=>{},sleep:async()=>{},
      checkpoint:async k=>{assert.deepEqual(info.pendingUpgrade,{from:0,to:5,materials:0});events.push(k)},
      mouse:async(x,y)=>events.push([x,y])})
    game.basePanel=async()=>{events.push('preview');return ()=>!changed}
    game.options={...options,cluesOnly:true}
    await assert.rejects(game.baseUpgrade(info),/不消耗基础升级货币/)
    assert.deepEqual(events,[])
    game.options=options
    if(changed)await assert.rejects(game.baseUpgrade(info),/预览已改变/)
    else assert.equal(await game.baseUpgrade(info),true)
    assert.deepEqual(events,changed?['preview','upgrade']:['preview','upgrade',[1098,580]])
  }
})

test('只读、属性不符、已满级或有未核实动作时不会进入升级页',async()=>{
  const game=new EnhancementGame({})
  let opened=false
  game.gear=async()=>{opened=true}
  const info={target,element:'暗',level:0,owned:1}
  game.options=modOptions({target})
  await assert.rejects(game.strengthen(info))
  game.options=options
  for (const change of [{element:'火'},{level:10},{pendingUpgrade:{}},{target:target+'一'},{owned:0}])
    await assert.rejects(game.strengthen({...info,...change}))
  assert.equal(opened,false)
})
test('整备页的三种遮罩必须独立读出完整卡名，不能替换形近字或用低分读数',async()=>{
  const right='审判者之虚妄献祭',wrong='审判者之虚妄献察'
  const votes=(t=right,v=.95)=>[[wrong,.95],[wrong,.95],[t,v]]
  const g=new EnhancementGame({})
  const check=(a,b,c,x=985)=>{
    g.p.labels=async()=>[b,c]
    return g.cardName([...votes(wrong),a,[wrong,.92],[wrong,.91]],right,x,86,128)
  }
  assert.equal(await check([right,.93],votes(),votes()),right)
  for(const args of [[[wrong,.93],votes(),votes()],[[right,.93],votes(wrong),votes()],
    [[right,.93],votes(),votes(right,.86)],[[right,.93],votes(),votes(),257]])
    assert.notEqual(await check(...args),right)
})
test('只升级模式逐级核对，不花线索、不消耗库存密函、不补线索',async()=>{
  const upgradeOnly={material:4500,coins:22500,ampMaterial:0,ampCoins:0}
  const args={target,element:'暗',execute:true,upgradeOnly}
  for(const change of [{refill:true},{maxClues:10},{execute:false},{upgradeOnly:true},{element:''},{stockOnly:true}])
    assert.throws(()=>modOptions({...args,...change}))
  const game=new EnhancementGame({checkpoint:async()=>{}})
  game.options=modOptions(modOptions(args))
  assert.deepEqual(game.options.upgradeOnly,upgradeOnly)
  game.openLetter=game.refillOnce=game.buyBatch=async()=>assert.fail('禁止刷本')
  for(const owned of [10,9]){
    const info={...state,stage:null,target,level:0,levels:[0],owned,upgrades:0,letters:29,shop:true}
    game.inspect=async()=>{info.level=Math.max(5,info.level+1);info.owned-=info.pendingUpgrade.materials}
    game.strengthen=async i=>{
      i.pendingUpgrade={materials:i.level<5?0:[1,1,2,2,3][i.level-5]}
      if(i.owned<=i.pendingUpgrade.materials){delete i.pendingUpgrade;return false}
      return true
    }
    await game.farm(info)
    assert.equal(info.outcome,owned===10?'complete':'materials')
    assert.equal(info.level,owned===10?10:9)
    assert.equal(info.spent+info.rounds,0)
  }
})

test('增幅预览分别读两种费用，拒绝小数、截断、缺失费用和低置信度',async()=>{
  const game=new EnhancementGame({})
  const label=(s,v=.97)=>[[s,v],[s,v]]
  const parse=(a,b,v)=>{game.p.labels=async()=>[label(a,v),label(b)];return game.amplifyCost({level:5})}
  assert.deepEqual(await parse('3000','15000'),{from:5,to:6,material:3000,coins:15000})
  for(const [a,b,v] of [['30.00','15000'],['300','15000'],['3000',''],['3000','15000',.83]])
    await assert.rejects(parse(a,b,v),/未核实/)
  assert.deepEqual(modOptions({target,element:'暗',execute:true,upgradeOnly:{material:0,coins:0}}).upgradeOnly,
    {material:0,coins:0,ampMaterial:0,ampCoins:0})
})

test('增幅槽位按移除标记对齐，只核对同槽素材图标，必须保留勾选',()=>{
  const screen={has:()=>true,find:()=>({x:829,y:422})}
  const g=new EnhancementGame({screen})
  g.options=options
  const card={},items=[{index:1,slot:2,card}]
  g.sameIcon=(x,y,size,limit,icon)=>x===865 && y===470 && size===46 && limit===27 && icon===card
  g.checkSelected(items)
  g.sameIcon=(x,y,size,limit,icon)=>x===864 && y===471 && size===46 && limit===27 && icon===card
  g.checkSelected(items)
  g.sameIcon=x=>x===777
  assert.throws(()=>g.checkSelected(items),/逐件核对/)
  g.sameIcon=()=>true
  screen.find=k=>k==='matRemove'&&{x:829,y:422}
  assert.throws(()=>g.checkSelected(items),/勾选/)
  screen.find=()=>null
  assert.throws(()=>g.checkSelected(items),/槽位/)
})

test('增幅只确认当前所选素材的专用提示，拒绝其他消耗、界面变化和缺失的登记',async()=>{
  const prompt='是否消耗当前选中的增幅素材进行增幅？'
  for(const change of ['ok','prompt','button','changed','missing']){
    const clicks=[],screen={gray:new Uint8Array(1280*720)}
    const p={screen,log:()=>{},mouse:async(x,y)=>clicks.push([x,y]),sleep:async()=>{},
      read:()=>{if(change==='changed')screen.gray.fill(255)},
      labels:async()=>['增幅',change==='prompt'?'是否消耗通用增幅素材进行增幅？':prompt,
        '取消',change==='button'?'兑换':'确定'].map(x=>[[x,.99],[x,.99]])}
    const g=new EnhancementGame(p)
    g.options=options
    const pendingUpgrade=change==='missing'?undefined:{from:5,to:6,materials:1}
    const act=g.confirmAmplify({target,owned:10,level:5,pendingUpgrade})
    if(change==='ok')await act
    else await assert.rejects(act,/增幅/)
    assert.deepEqual(clicks,change==='ok'?[[769,416]]:[])
  }
})

test('有材料时先升满，最后一次升级不再买密函或打本',async()=>{
  const game=new EnhancementGame({log:()=>{}})
  const info={...state,target,level:8,levels:[8,0],owned:5,upgrades:0,letters:2,shop:true}
  game.options=options
  game.strengthen=async i=>{i.pendingUpgrade={materials:2};return true}
  game.inspect=async()=>{info.level++;info.owned-=2}
  await game.farm(info)
  assert.equal(info.outcome,'complete')
  assert.equal(info.upgrades,2)
  assert.equal(info.spent+info.rounds,0)
  assert.equal(info.owned,1)
})
test('增幅后等级或扣件数异常时不会重试',async()=>{
  const game=new EnhancementGame({})
  const info={...state,target,level:7,levels:[7,0],owned:3,upgrades:0,shop:true}
  let upgrades=0
  game.options=options
  game.strengthen=async i=>{upgrades++;i.pendingUpgrade={materials:2};return true}
  game.inspect=async()=>{info.level++}
  await assert.rejects(game.farm(info),/未能核实/)
  await assert.rejects(game.farm(info),/尚未确认/)
  assert.equal(upgrades,1)
})
test('买一封后使用，补线索本也计入总场次',async()=>{
  const game=new EnhancementGame({log:()=>{},checkpoint:async()=>{}})
  const info={...state,target,balance:0,shop:true,validUntil:(Math.floor(Date.now()/3600000)+1)*3600000}
  const calls=[]
  game.options={...options,maxRounds:2}
  game.wing=async()=>{calls.push('wing');return true}
  game.inspect=async()=>{if(calls.at(-1)==='wing') info.balance+=10}
  game.letters=async()=>({...info})
  game.details=async(i,buy)=>{assert.equal(buy,true);calls.push('buy');i.balance-=10;i.spent+=10;i.letters++}
  game.openLetter=async()=>{assert.equal(info.letters,1);calls.push('open');info.letters--;info.rounds++}
  await game.farm(info)
  assert.deepEqual(calls,['wing','buy','open'])
  assert.equal(info.outcome,'limit')
  assert.equal(info.spent,10)
})
test('MCP 先检查浏览器，发现已开云游戏立即停止',async()=>{
  const job=new BrowserJob({mode:'mod',target})
  const first=await job.next()
  assert.equal(first.name,'preview_status')
  const r=await job.next({seq:first.seq,value:{structuredContent:{available:true,url:'https://dna.yingxiong.com/cloudgame/'}}})
  assert.equal(r.done,true)
  assert.equal(r.result.ok,false)
  assert.match(r.result.error,/已有云游戏/)
})
test('dsh 按原 agent 和取消信号分发预览，不把中间图像交给模型',async()=>{
  let hook
  const calls=[], agent={}, signal=new AbortController().signal
  apply({on:(k,fn)=>{assert.equal(k,'tools/execute');hook=fn},tools:{
    definitions:()=>['mcp__t3_code__preview_status','mcp__dna__browser_step'].map(name=>({name})),
    execute:async x=>{
      assert.equal(x.agent,agent)
      assert.equal(x.signal,signal)
      const c=x.calls[0]
      calls.push(c.name)
      const data=c.name.endsWith('status')?{available:true}:{done:true,result:{ok:true}}
      return {results:[{result:{isError:false,value:{structuredContent:data}}}]}
    }
  }})
  const result=await hook({name:'mcp__dna__gold_mod',agent,signal,arguments:{target}},async()=>({
    isError:false,value:{structuredContent:{job:'test',seq:1,name:'preview_status',args:{},done:false}}
  }))
  assert.equal(result.value.structuredContent.ok,true)
  assert.deepEqual(calls,['mcp__t3_code__preview_status','mcp__dna__browser_step'])
})

test('同一批受缺口、总场次、余额与批准额度共同限制，库存采样和只补首件分开',()=>{
  const {letterBatch}=Function(source('src/game/mod-plan.js')+'\nreturn {letterBatch}')()
  const o={...options,maxRounds:99,maxClues:1000}
  assert.equal(letterBatch(state,o,true),10)
  assert.equal(letterBatch({...state,level:8,owned:2},o,true),4)
  assert.equal(letterBatch({...state,level:8,owned:2,letters:20},o),4)
  assert.equal(letterBatch({...state,letters:20},o,true),0)
  assert.equal(letterBatch({...state,letters:20},{...o,firstCopy:true}),1)
  assert.equal(letterBatch({...state,letters:100,owned:12,level:0},{...o,stockOnly:true}),99)
  assert.equal(letterBatch({...state,balance:32},o,true),3)
  assert.equal(letterBatch({...state,spent:970},o,true),3)
  assert.equal(letterBatch({...state,rounds:98},o,true),1)
  assert.equal(letterBatch({...state,letters:10},{...o,kind:'武器',gap:{owned:3,need:6}}),3)
  assert.equal(letterBatch({...state,letters:10},{...o,kind:'角色',gap:{owned:0,need:30}}),10)
})

test('商店识别按总价找线索图标和价格，数量、总价及货币有一项不符即拒绝',async()=>{
  const label=x=>[[x,.96],[x,.93]]
  const p={read(){},sleep:async()=>{},screen:{has:()=>true,
    find:k=>k==='clue'?{x:617}:null,count:()=>100}}
  const g=new EnhancementGame(p)
  g.sameIcon=()=>true
  g.until=async probe=>assert.ok(probe())
  for(const [n,price] of [[10,100],[10,10],[1,100]]){
    p.labels=async regions=>{
      assert.deepEqual(regions[3],[638,464,34,24])
      return ['密函：'+target,'220','兑换数量'+n+'/22',String(price),'持有数：0'].map(label)
    }
    const read=g.quote({...state,target},10)
    if(n===10&&price===100)assert.equal((await read).unit,10)
    else await assert.rejects(read,/总价/)
  }
  p.screen.find=()=>null
  assert.equal(g.buyPanel(),null)
})

test('批量兑换仅提交一次，先写待核对，再复读到账和扣款。任何一步不符都不重购',async()=>{
  for(const failure of ['','报价','入账','扣款']){
    const events=[]
    const p={read(){},sleep:async()=>{},log(){},checkpoint:async name=>events.push(name),
      mouse:async(x,y)=>events.push([x,y]),screen:{has:()=>false}}
    const g=new EnhancementGame(p)
    g.options={...options,maxRounds:4,maxClues:40}
    g.buyPanel=()=>true
    g.quote=async(_,n)=>({...quote,quantity:n,total:failure==='报价'?30:40})
    g.until=async()=>{}
    g.letters=async()=>({letters:failure==='入账'?3:4,owned:0,shop:true})
    g.details=async()=>({balance:failure==='扣款'?70:60,level:-1})
    const info={...state,target,validUntil:(Math.floor(Date.now()/3600000)+1)*3600000}
    const buy=g.buyBatch(info,verifiedQuote)
    if(failure)await assert.rejects(buy)
    else await buy
    assert.deepEqual(events.slice(0,3),Array(3).fill([862,434]))
    assert.deepEqual(events.slice(3),failure==='报价'?[]:['purchase',[767,525],...(failure?[]:['verified'])])
    if(failure!=='报价')assert.equal(info.pendingPurchase,!!failure)
    if(!failure)assert.deepEqual([info.spent,info.balance,info.letters],[40,60,4])
  }
})

test('指定百封时核对差额、预算、总价和库存，成品足够或只刷库存不补购',()=>{
  const {letterBatch}=Function(source('src/game/mod-plan.js')+'\nreturn {letterBatch}')()
  const o=modOptions({...options,maxRounds:100,maxClues:1000,cluesOnly:true})
  const s={...state,target,letters:10,balance:12000,shop:true}
  const q={...quote,quantity:90,letters:10,balance:12000}
  assert.equal(decide(s,o),'buy')
  assert.equal(letterBatch(s,o,true),90)
  assert.ok(verifiedQuote(s,q,o,90))
  assert.ok(!verifiedQuote(s,{...q,quantity:91},o,91))
  assert.ok(!verifiedQuote(s,{...q,letters:0},o,90))
  assert.equal(letterBatch({...s,letters:0},o,true),100)
  assert.equal(letterBatch(s,{...o,maxClues:320},true),32)
  assert.equal(letterBatch(s,{...o,stockOnly:true},true),0)
  assert.equal(letterBatch({...s,owned:10,level:0},o,true),0)
  assert.equal(letterBatch({...s,letters:100},o),100)
  assert.equal(decide({...s,letters:100},o),'open')
  assert.equal(decide({...s,balance:100},o),'wing')
})

test('报价余额模糊时等待新帧重新核对同一整份报价，不提交',async()=>{
  let reads=0
  const waits=[]
  const label=x=>[[x,.97],[x,.98]]
  const g=new EnhancementGame({read(){},log(){},sleep:async ms=>waits.push(ms),
    screen:{has:()=>true,find:k=>k==='clue'?{x:617}:null,count:()=>100},
    labels:async()=>['密函：'+target,++reads===3?'4002':'?','兑换数量1/22','10','持有数：0'].map(label)})
  g.sameIcon=()=>true
  assert.equal((await g.quote({...state,target})).balance,4002)
  assert.deepEqual(waits,[1500,3000])
})

test('购买和出战各提交一次，库存及余额延迟时只重读',async()=>{
  const events=[]
  const p={read(){},sleep:async()=>{},log(){},status:{finished:0},
    checkpoint:async k=>events.push(k),mouse:async(x,y)=>events.push([x,y]),screen:{has:()=>false}}
  const g=new EnhancementGame(p)
  g.options={...options,maxRounds:1,maxClues:10}
  g.quote=async()=>({...quote,total:10})
  g.buyPanel=()=>true
  g.until=async()=>{}
  const info={...state,target,validUntil:(Math.floor(Date.now()/3600000)+1)*3600000}
  const stock=[0,1,1,1,1,0]
  g.letters=async()=>({shop:true,letters:stock.shift(),owned:0})
  const balances=[100,90]
  g.details=async()=>({balance:balances.shift()})
  await g.buyBatch(info,verifiedQuote)
  assert.deepEqual([info.spent,info.letters,info.balance],[10,1,90])
  g.finishOne=async()=>{events.push('finish');p.status.finished++}
  info.pendingLetter=true
  await g.settleLetter(info,'扼守')
  assert.deepEqual([info.rounds,info.letters,info.spent,stock.length],[1,0,10,0])
  assert.deepEqual(events,['purchase',[767,525],'verified','finish','verified'])
})
