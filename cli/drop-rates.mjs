#!/usr/bin/env node
import {readFileSync,writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {exportDraws,summarizeRun} from '../src/catalog/drop-rates.mjs'

const data=JSON.parse(readFileSync(new URL('../data/drop-sample.local.json',import.meta.url),'utf8'))
const summary=summarizeRun(data)
console.log(summary.description)
if(process.argv.includes('--csv')){
  const path=new URL('../docs/密函实测.local.csv',import.meta.url)
  writeFileSync(path,exportDraws(data),{mode:0o600})
  console.log(fileURLToPath(path))
}
