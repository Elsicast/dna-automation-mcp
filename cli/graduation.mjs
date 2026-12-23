#!/usr/bin/env node
import {graduationPlan,markdown,savePlan} from '../src/graduation/graduation.mjs'

const plan=await graduationPlan({character:process.argv[2],refresh:!process.argv.includes('--offline')})
if(process.argv.includes('--save'))console.log(savePlan(plan))
else console.log(process.argv.includes('--json')?JSON.stringify(plan,null,2):markdown(plan))
