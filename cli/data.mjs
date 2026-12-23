#!/usr/bin/env node
import {strict as assert} from 'node:assert'
import {readData,validateData} from '../src/catalog/data.mjs'

function run(mode) {
  // Accept the former build command for scripts that still call it.
  assert.ok(['check','build'].includes(mode),'请运行 node cli/data.mjs check')
  const data=readData()
  validateData(data)
  console.log('校验通过，图鉴 '+data.mods.items.length+' 条，玩法 '+data.guide.entries.length+' 条。')
}
if (import.meta.main) {
  try {run(process.argv[2]??'check')}
  catch (e) {console.error(e.message); process.exitCode=1}
}
