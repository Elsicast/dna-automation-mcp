#!/usr/bin/env node
import {createInterface} from 'node:readline'
import {BrowserJob,launch} from './src/runtime/bridge.mjs'
import {lookupTools,modInfo,gameInfo} from './src/catalog/lookup.mjs'
import {graduateTools,planTool,stepTool} from './src/graduation/graduate-tools.mjs'
import {planFromBuild} from './src/graduation/graduation.mjs'
import {resolveBuild} from './src/graduation/build-source.mjs'
import {GraduationJob,stopCampaign} from './src/graduation/campaign.mjs'
import {limits,preview} from './src/graduation/campaign-plan.mjs'
import {progressStatus} from './src/runtime/progress.mjs'
const schema=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false})
const version='2.3.23'
const tools=[
  ...lookupTools,
  {name:'graduation_run',description:'用户说“把某角色毕业”或“刷毕业”时一次调用，传 character 和 execute=true。持续按核对版计划补齐满溯、武器和配卡缺口。执行中若返回 progress.rootActivation，执行代理按 docs/root-check.md 核实只有该角色专属片段后直接激活，无需逐级询问，更新需求并恢复原编号。全毕业遇卡点自行排障续跑，其他项目完成后再判定无法获取的魔之楔。无另给预算时省略两个上限，只用委托密函线索、库存密函和合规重复件，缺线索自动补。魔之楔密函默认 waves=100，按库存补差额，首场加 99 次。调停逐场打。跨整点重选。同一操作最多自动只读复查 3 次。若 progress.recheck.intervention 为 true，交回主 Agent 排障核账，禁止原样重跑或重复提交。T3 的 dsh 保持一次调用，等终态，不轮询。只看计划请用 graduation_plan。本工具省略 execute 只预览。',
    inputSchema:schema({character:{type:'string',minLength:1,maxLength:16},execute:{type:'boolean',default:false},
      refresh:{type:'boolean',default:true,description:'false 仅供离线预览，禁止执行。'},
      autoUnlock:{type:'boolean',description:'仅在明确授权解锁时传 true。追忆材料足量后自动使用目标角色专属思绪片段解锁，不激活其他溯源。'},
      resume:{type:'string',description:'恢复指定的原毕业任务编号，沿用角色、构筑、预算及累计消耗。'},
      maxClues:{type:'integer',minimum:0,multipleOf:10,description:'仅用户指定时传委托密函线索总上限。0 禁止购买。'},
      maxRounds:{type:'integer',minimum:1,description:'仅用户指定时传总场次，含补线索。'},
      waves:{type:'integer',minimum:1,maximum:100,default:100,description:'每批魔之楔密函总波数，含首场。100 代表首场加 99 次。恢复可改批量，不重置总账。'},
      refill:{type:'boolean',description:'默认自动刷未满 +10 的金羽翼补线索。'},maxQueueMinutes:launch.queueMinutes},['character'])},
  {name:'graduation_stop',description:'仅在用户要求停止时传毕业任务编号。跨连接停止后续操作，保留总账和待核对状态。',
    inputSchema:schema({job:{type:'string'}},['job'])},
  ...graduateTools,
  {name:'gold_mod',description:'按全名和属性在云游戏中核对金色魔之楔的密函商店入口、单价、库存、等级与当前轮换，核实后更新本机记录。只问属性用 mod_info。默认只读，用户明确授权刷取和预算才传 execute=true。目标 +10，多场自动分批，仅用未锁未装未强化的同名重复件。dsh 自动执行，其他 T3 客户端使用 client.js 运行。',inputSchema:schema({
    target:{type:'string',description:'魔之楔全名，不含「密函」前缀'},
    element:{type:'string',enum:['暗','火','水','雷','风','光']},
    execute:{type:'boolean',default:false,description:'授权实际打本、升级与增幅。只读检查保持 false'},
    previewBase:{type:'boolean',default:false,description:'只读预览 1 件金色角色魔之楔升至 +5 所需资源。须指定属性且 execute=false，不确认升级。'},
      previewAmplify:{type:'boolean',default:false,description:'只读核实 +5 至 +9 金色角色卡下一档增幅费用与所需重复件。verifiedCopies 只统计本档实际核实件数。指定属性，不确认增幅。'},
    previewSelection:{type:'boolean',default:false,description:'只读核对已持有密函的选函面板，不确认出战。'},
    upgradeOnly:{...schema({material:{type:'integer',minimum:0},coins:{type:'integer',minimum:0},
        ampMaterial:{type:'integer',minimum:0,default:0},ampCoins:{type:'integer',minimum:0,default:0}},['material','coins']),
      description:'仅强化一个主体，须指定属性及 execute=true。material 和 coins 限制本次基础升级材料和金币，ampMaterial 和 ampCoins 另限本次增幅的材料和金币总额。禁止购买、出战和补线索。'},
    maxClues:{type:'integer',minimum:0,maximum:9990,multipleOf:10,default:0,description:'本次允许花费的委托密函线索总上限。没给预算就传 0'},
    maxRounds:{type:'integer',minimum:1,maximum:100,default:1,description:'含补线索的上限，100 可按预算补足库存并设置首场加 99 次'},
    refill:{type:'boolean',default:true,description:'缺线索或本小时没有允许的玩法时，允许刷未满 +10 的金羽翼本，计入总场次'}
  },['target'])},
  {name:'commission',description:'用当前配队运行免费普通委托。武器突破选调停，只打 VII，F 破解、瞄准射击、Z 遁逃。角色突破选角色突破并传 element，打对应属性探险 VII。多场优先用游戏自动轮次，调停逐场打。指定 material 和 need 时按缺口分批复核库存。日常限一次。只有用户指定时才传 99。',inputSchema:schema({
    mode:{type:'string',enum:['daily','驱离','探险','扼守','角色突破','调停']},
    element:{type:'string',enum:['水','火','风','雷','光','暗'],description:'只用于角色突破，必填'},
    material:{type:'string',description:'突破材料游戏内全名，例如高级武器部件·握柄或暗月仪典'},
    need:{type:'integer',minimum:1,description:'目标库存总数，与 material 同传，waves 仍为上限'},
    waves:{type:'integer',minimum:1,maximum:99,description:'总场次上限。角色突破指定库存目标时默认按缺口自动分批，其他默认一场。'}},['mode'])},
  {name:'browser_step',description:'仅由 DNA 客户端接续同一次 T3 浏览器工具返回，禁止手工构造或重复提交。',inputSchema:schema({
    job:{type:'string'},run:{type:'string'},seq:{type:'integer'},value:{type:'object'},cancel:{type:'boolean'}},['job','seq','value'])},
  {name:'status',description:'按 DNA 的 job 编号跨连接查询进度。返回已核实场次、剩余预算、最近更新时间和中断后待核对的动作。progress.rotation 记录密函跨整点重选，progress.navigation 记录机关阶段、定位分数和最近动作。不会继续执行。',
    inputSchema:schema({job:{type:'string',description:'可选，执行结果中的任务编号。'}}),annotations:{readOnlyHint:true,openWorldHint:false}}
]
for(const tool of tools){
  if(['commission','gold_mod','graduation_step'].includes(tool.name)){
    tool.inputSchema.properties.maxQueueMinutes=launch.queueMinutes
    if(tool.name!=='commission'){
      tool.description+='跨整点先核实扣函再重选，沿用剩余授权。只刷库存不升级传 stockOnly=true，可用 onlyMode 指定一种玩法。'
      Object.assign(tool.inputSchema.properties,{
        firstCopy:{type:'boolean',default:false,description:'魔之楔只补缺失的首件，不强化、不增幅。用完该卡库存才在 maxClues 内逐封买。'+
          (tool.name==='graduation_step'?'整套毕业用 flexible=true 时保留其他类别和金羽翼备选。':'单项默认不补线索。')},
        stockOnly:{type:'boolean',default:false,description:'仅消耗库存密函，不购买、补线索、强化或增幅。maxClues 必须为 0，refill 为 false。'},
        onlyMode:{type:'string',enum:['驱离','扼守','探险'],description:'只刷这一种密函玩法。轮换不含该玩法就停，关闭 refill。'}
      })
    }
    tool.description+='单项仅在用户明确指定时开大批次。T3 Code 的 dsh 会保持原工具调用，结束时一次返回，勿轮询或重复启动。'
  }
}
let job
async function call(name,a={}) {
  const def=tools.find(t=>t.name===name)
  if (!def || !a || typeof a!=='object' || Array.isArray(a) ||
    Object.keys(a).some(k=>!Object.hasOwn(def.inputSchema.properties,k)) ||
    def.inputSchema.required?.some(k=>!Object.hasOwn(a,k))) throw new Error('工具参数错误')
  if(name==='commission'&&!def.inputSchema.properties.mode.enum.includes(a.mode))
    throw Error('不支持该普通委托')
  if (name==='mod_info') return modInfo(a)
  if (name==='game_info') return gameInfo(a)
  if (name==='graduation_plan') return planTool(a)
  if (name==='graduation_stop') return stopCampaign(a)
  if (name==='status') {
    if(job&&!job.result&&(!Object.hasOwn(a,'job')||job.id===a.job))return {version,running:true,progress:job.progress}
    const saved={version,...progressStatus(a)}
    if(job?.result&&(!a.job||a.job===job.id)&&(!saved.progress||saved.progress.job===job.id))
      return {...saved,result:job.result}
    return saved
  }
  if (name==='browser_step') {
    if (!job || job.id!==a.job) throw new Error('任务不存在或已结束')
    return job.next(a)
  }
  if (job && !job.result) throw new Error('已有 DNA 任务在执行，不重复启动')
  const maxQueueMinutes=launch.limit(a.maxQueueMinutes)
  if(name==='graduation_run'){
    limits(a)
    const resolved=await resolveBuild({character:a.character,refresh:a.refresh})
    if(!a.execute)return preview(planFromBuild(resolved),a)
    if(job&&!job.result)throw Error('已有 DNA 任务在执行，不重复启动')
    job=new GraduationJob(resolved,a)
    return job.next()
  }
  const request=name==='graduation_step'?await stepTool(a):name==='gold_mod'?{...a,mode:'mod'}:a
  if(job && !job.result)throw new Error('已有 DNA 任务在执行，不重复启动')
  job=new BrowserJob({...request,maxQueueMinutes})
  return job.next()
}
function send(id,result,error) {
  process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,...(error?{error}:{result})})+'\n')
}
async function handle(msg) {
  const {id,method,params}=msg
  if (id==null) return
  if (method==='initialize') {
    const v=params?.protocolVersion
    return send(id,{protocolVersion:['2025-11-25','2025-06-18','2025-03-26','2024-11-05'].includes(v)?v:'2025-11-25',
      serverInfo:{name:'automation-dna',version},capabilities:{tools:{}}})
  }
  if (method==='ping') return send(id,{})
  if (method==='tools/list') return send(id,{tools})
  if (method!=='tools/call') return send(id,null,{code:-32601,message:'Method not found'})
  try {
    const data=await call(params.name,params.arguments)
    const text=data.done===false ? '需要 T3 共享浏览器。请通过项目 client.js 或 dsh 的 DNA 插件运行本次请求。' : JSON.stringify(data.done?data.result:data)
    send(id,{content:[{type:'text',text}],structuredContent:data})
  } catch(e) {send(id,{isError:true,content:[{type:'text',text:e.message}]})}
}
// A T3 client with an older tool schema can start this same server for a
// single call. In a PTY disable echo and the canonical line-length limit.
const local=process.argv.includes('--client-tty')&&process.stdin.isTTY
if(local)process.stdin.setRawMode(true)
const input=createInterface({input:process.stdin,crlfDelay:Infinity})
let idle
function resetIdle(){
  clearTimeout(idle)
  idle=setTimeout(()=>input.close(),120000)
  idle.unref()
}
if(local)resetIdle()
input.on('line',line=>{
  if(local){
    if(!line){input.close();return}
    resetIdle()
  }
  try {handle(JSON.parse(line)).catch(()=>send(null,null,{code:-32603,message:'Internal error'}))}
  catch {send(null,null,{code:-32700,message:'Invalid JSON'})}
})
input.on('close',()=>{
  if(job&&!job.result)job.expire()
  if(local){clearTimeout(idle);process.stdin.setRawMode(false);process.stdin.pause()}
})
