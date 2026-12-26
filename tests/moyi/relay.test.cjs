'use strict'
const assert=require('node:assert/strict')
const core=require('../../moyi/core.cjs'),{relay,eligible,googleInfo,codexInfo}=require('../../moyi/relay.cjs')
const yes={allowed:true,week:10,short:100}
function task(){
  const c=core.chat();c.mode='review';c.draft='已经删去的私有资料'
  core.begin(c)
  return c
}
async function test(){
  assert.equal(eligible({...yes,week:3}),false)
  assert.equal(eligible({...yes,short:0}),false)
  assert.equal(eligible(codexInfo({})),false)
  assert.equal(eligible(googleInfo({status:'SUCCESS',response:'unknown'})),false)
  const q=googleInfo({status:'SUCCESS',response:'Gemini Models\tWeekly Limit Remaining\t93%\nGemini Models\tFive Hour Limit Remaining\t100%'})
  assert.equal(q.week,93)
  const ac=new AbortController(),calls=[],snapshots=[]
  const provider={quota:async()=>yes,ask:async(who,text)=>{calls.push({who,text});return '答复'+who}}
  const go=(c,both=true)=>relay(c,'已确认的预览',both,{signal:ac.signal},(_,k,i,saved)=>{if(saved)snapshots.push(JSON.stringify(c))},provider)
  let c=task()
  await go(c)
  assert.deepEqual(calls.map(x=>x.who),['agy','codex'])
  assert.match(calls[1].text,/答复agy/)
  assert.ok(!calls[1].text.includes('私有资料'))
  assert.deepEqual(JSON.parse(snapshots[0]).queue,['codex'])
  assert.equal(c.queue.length,0)
  c=task();await go(c,false);assert.deepEqual(c.queue,['codex'])
  provider.quota=async key=>key==='codex'?{...yes,week:2}:yes
  c=task();await assert.rejects(go(c),/用量条件/);assert.deepEqual(c.queue,['codex'])
  provider.ask=async()=>{throw Error('模拟网络故障')}
  c=task();await assert.rejects(go(c),/模拟网络故障/);assert.equal(c.messages.length,1)
  provider.ask=async()=>{ac.abort();return '不应写入'}
  await assert.rejects(go(c));assert.equal(c.messages.length,1)
  console.log('PASS two-step relay, redaction, single, weekly stop, failure, abort')
}
test().catch(e=>{console.error(e);process.exitCode=1})
