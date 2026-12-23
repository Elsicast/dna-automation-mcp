#!/usr/bin/env node
import {elements,gameInfo,modInfo} from '../src/catalog/lookup.mjs'

function cli([tool,...args]) {
  if (tool!=='mod' && tool!=='guide') {
    console.log('node cli/lookup.mjs mod [名称] [属性]\nnode cli/lookup.mjs mod \'{"element":"暗","query":"技能威力"}\'\nnode cli/lookup.mjs guide [关键词]')
    if (tool && !['-h','--help'].includes(tool)) process.exitCode=1
    return
  }
  let result
  if (tool==='guide') result=gameInfo(args.length ? {query:args.join(' ')} : {})
  else if (args[0]?.startsWith('{') && args.length===1) result=modInfo(JSON.parse(args[0]))
  else {
    const element=elements.includes(args.at(-1)) ? args.pop() : undefined
    if (args.length>1) throw new Error('请传名称和可选的属性，或单个 JSON 参数对象')
    result=modInfo({...(args.length && {target:args[0]}),...(element && {element})})
  }
  console.log(JSON.stringify(result,null,2))
}
if (import.meta.main) {
  try {cli(process.argv.slice(2))}
  catch (e) {console.error(e.message); process.exitCode=1}
}
