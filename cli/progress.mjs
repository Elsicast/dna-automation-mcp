#!/usr/bin/env node
import {progressStatus} from '../src/runtime/progress.mjs'

const job=process.argv[2]
console.log(JSON.stringify(progressStatus({job}),null,2))
