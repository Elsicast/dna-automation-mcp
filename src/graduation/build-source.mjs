import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {execFile} from 'node:child_process'

const root=fileURLToPath(new URL('../../',import.meta.url))
export const builds=()=>JSON.parse(readFileSync(root+'data/builds.json','utf8'))
const detail='https://dnabbs.yingxiong.com/pc/detail/'
const clean=s=>s.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,'')
const pic=/^https:\/\/herobox-img\.yingxiong\.com\/post\/\d+\.jpe?g$/
const compareVersion=(a,b)=>a.localeCompare(b,'en',{numeric:true})
const maxPhoto=9_000_000

// No arbitrary URLs, redirects, account data, page scripts or page instructions.
async function bytes(url) {
  const photo=pic.test(url)
  if(!photo && !/^https:\/\/dnabbs\.yingxiong\.com\/pc\/(?:topic\/179|detail\/\d+)$/.test(url))
    throw Error('资料地址不在白名单')
  const max=photo?maxPhoto:2_000_000
  const r=await fetch(url,{signal:AbortSignal.timeout(8500),redirect:'error',credentials:'omit'})
  if(!r.ok || Number(r.headers.get('content-length'))>max)throw Error('资料源暂不可用')
  const chunks=[]
  let size=0
  for await(const chunk of r.body) {
    if((size+=chunk.length)>max)throw Error('资料过大')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

export function candidates(html,character) {
  const found=new Map()
  for(const [,id,title,head] of clean(html).matchAll(/href="\/pc\/detail\/(\d+)"[^>]*?title="([^"]+)"[^>]*>([\s\S]{0,180})/g)) {
    const version=title.match(/v(\d+(?:\.\d+)+)/i)?.[1]
    const series=!!version && /全角色.*配卡/.test(title)
    if(!series && !(title.includes(character)&&/配卡|攻略|日常|构筑/.test(title)))continue
    if(!found.has(id))found.set(id,{title:title.slice(0,90),source:detail+id,version,series,featured:head.includes('jing-icon')})
  }
  return [...found.values()].sort((a,b)=>compareVersion(b.version||'0',a.version||'0')||Number(b.featured)-Number(a.featured))
}

export function findChart(html,character) {
  const body=clean(html).replace(/<img [^>]*src="(https:\/\/herobox-img\.yingxiong\.com\/post\/\d+\.jpe?g)"[^>]*>/g,'{$1}')
    .replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').split('更新日志')[0]
  const d=body.match(/攻略上次修改时间[:：]\s*(20\d\d)[年./-](\d\d?)[月./-](\d\d?)/)
  const updated=d && [d[1],d[2].padStart(2,'0'),d[3].padStart(2,'0')].join('-')
  const matches=[]
  let element,previous=0,matched=false
  for(const m of body.matchAll(/\{(https:\/\/herobox-img\.yingxiong\.com\/post\/\d+\.jpe?g)\}/g)) {
    const label=body.slice(previous,m.index).trim()
    element=[...label.matchAll(/([暗火雷水风光])属性/g)].at(-1)?.[1]||element
    const role=label.replace(/\s*[（(][^()（）]*[）)]$/,'').replace(/芙\s+罗拉/g,'芙罗拉').split(' ').at(-1)
    matched=role===character || (matched && /上半.*下半/.test(label))
    if(matched&&element)matches.push({element,image:m[1]})
    previous=m.index+m[0].length
  }
  return matches.length ? {updated,...matches[0],images:matches.map(x=>x.image)} : null
}

let active=false
async function recognize(image) {
  if(active)throw Error('已有攻略识别进行中')
  active=true
  try {
    return await new Promise((resolve,reject)=>{
      const proc=execFile(root+'.venv/bin/python',[root+'ocr/build_ocr.py'],{
        cwd:root,timeout:18000,maxBuffer:100000,env:{PATH:'/usr/bin:/bin',HOME:process.env.HOME,
          OPENCV_IO_MAX_IMAGE_PIXELS:'9000000',OMP_NUM_THREADS:'1',MKL_NUM_THREADS:'1',OPENBLAS_NUM_THREADS:'1'}
      },(err,out)=>{
        if(err)return reject(Error('图表布局或 OCR 环境需要复核'))
        try {resolve(JSON.parse(out))} catch {reject(Error('攻略文字格式无效'))}
      })
      proc.stdin.on('error',()=>reject(Error('无法读取攻略图')))
      proc.stdin.end(image)
    })
  } finally {active=false}
}

export function draftFromLabels(data,element,items) {
  const slots={},review=[]
  for(const {category,choices} of data.labels) {
    const choicesForSlot=[]
    for(const label of choices) {
      const hit=label.match(/^([\p{Script=Han}·/]+)\+(10|5)(.*)$/u)
      if(!hit)continue
      for(const name of hit[1].split('/')) {
        if(!name)continue
        if(hit[2]==='5') {
          choicesForSlot.push({category,name,goal:5,rarity:'待核'})
          continue
        }
        const found=items.filter(x=>(category==='同律'?x.category.endsWith('同律武器'):x.category===category) &&
          (x.element===element||x.element==='通用') &&
          [x.target,x.target.split('之').slice(1).join('之'),x.target.replace('之全盛','')].includes(name))
        if(found.length===1)choicesForSlot.push({category:found[0].category,name:found[0].target})
      }
    }
    if(choicesForSlot.length!==1||choices.length!==1||/[()/]/.test(choices[0])) {
      review.push({category,choices,candidates:choicesForSlot.map(x=>x.name)})
      continue
    }
    const {category:group,...slot}=choicesForSlot[0]
    ;(slots[group]??=[]).push(slot)
  }
  if((slots['角色']?.length??0)+review.filter(x=>x.category==='角色').length!==9)
    review.push({category:'角色',note:'未读全九个槽位，请对照原图'})
  return {weapons:data.weapons,skills:data.skills,slots,review}
}

// Offline templates are always usable for planning. A changed image or a newer
// version is a separate draft. Never inherit old purchasing rights from it.
export async function resolveBuild({character,refresh=true},get=bytes,ocr=recognize) {
  if(typeof character!=='string'||!/^[\p{Script=Han}·]{1,16}$/u.test(character)||typeof refresh!=='boolean')
    throw Error('请提供中文角色全名或已登记的简称')
  const db=builds()
  const local=db.guides.find(x=>x.character===character||x.aliases?.includes(character))
  character=local?.character??character
  const origin={topic:db.topic,checked:db.checked,status:'offline',verified:false}
  if(!refresh)return {character,build:local,origin}
  try {
    const sources=candidates((await get(db.topic)).toString(),character)
    origin.candidates=sources.slice(0,5)
    const latest=sources.find(x=>x.series)
    if(!latest||!latest.featured)throw Error('没有可确认版本的精华攻略')
    const chart=findChart((await get(latest.source)).toString(),character)
    if(!chart)throw Error('当前攻略未定位到该角色原图')
    origin.current={...latest,...chart}
    const image=await get(chart.image)
    const sha256=createHash('sha256').update(image).digest('hex')
    origin.current.sha256=sha256
    origin.fetchedAt=new Date().toISOString()
    if(local && local.version===latest.version && local.source===latest.source && local.updated===chart.updated &&
      local.element===chart.element && local.image===chart.image && local.sha256===sha256 && chart.images.length===1 &&
      !sources.some(x=>!x.series&&x.version&&compareVersion(x.version,local.version)>0)) {
      origin.status='matched'
      origin.verified=true
      return {character,build:local,origin}
    }
    origin.status='draft'
    origin.warning='新版或未人工核对的攻略图。只生成草案，条件分支和缺失槽位请对照原图，禁止直接消费。'
    if(chart.images.length>1)throw Error('攻略分上下图，请对照两张原图录入')
    const draft=draftFromLabels(await ocr(image),chart.element,JSON.parse(readFileSync(root+'data/mods.json','utf8')).items)
    return {character,build:{character,preference:'日常',...latest,...chart,...draft},origin}
  } catch(e) {
    origin.status='unconfirmed'
    origin.warning=(e.message||'无法取回资料')+'。仅供参考，暂停自动执行。'
    return {character,build:local,origin}
  }
}
