import {readFileSync} from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'

const source=readFileSync(new URL('../src/runtime/operator.js',import.meta.url),'utf8')
function setup(human=false){
  const actions=[]
  const tools={
    mcp__t3_code__preview_status:async()=>({structuredContent:{available:true,control:{owner:human?'human':'agent'}}}),
    mcp__t3_code__preview_evaluate:async({expression})=>{
      if(expression.includes('await p.'))actions.push(expression)
      return {structuredContent:{value:expression.includes('return window.dnaFrame.length')?0:true}}
    }
  }
  const run=Function('tools','load','image','setTimeout','return ('+source+')')(tools,()=> 'tab',()=>{},fn=>fn())
  return {run,actions}
}

test('图鉴核对每次只发一个动作，拖动使用相对位移，搜索不附带回车',async()=>{
  const {run,actions}=setup()
  await run({at:[245,500],dy:-200})
  await run({at:[215,580],search:'弓矢·丰收'})
  await run([0,719])
  await run('esc')
  assert.deepEqual(actions.map(x=>x.split('await ')[1].split(';')[0]),[
    'p.mouse(245,500,0,-200)','p.search(215,580,"弓矢·丰收",false)','p.mouse(0,719)','p.press("Escape")'])
})

test('拒绝越界拖动、复合动作、注入文本和用户接管',async()=>{
  const {run,actions}=setup()
  for(const action of [{dy:0},{dy:19},{dy:-201},{dy:520},{dy:100.1},{dy:30,search:'丰收'},{search:'");click()'},{search:''}])
    await assert.rejects(run({at:[100,200],...action}),/只接受/)
  assert.equal(actions.length,0)
  const human=setup(true)
  await assert.rejects(human.run({at:[245,500],dy:-200}),/用户操作中/)
  assert.equal(human.actions.length,0)
})
