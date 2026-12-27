import test from 'node:test'
import assert from 'node:assert/strict'
import { deliveryAt,deliveryBox,splitVotes } from '../src/delivery.mjs'

test('elapsed-time curves keep failed arms and outstanding samples without inferring a new deadline',()=>{
  const ok=seconds=>({ok:true,seconds})
  const rows=[
    {astra:ok(240.1),direct:ok(200)},
    {astra:ok(240),direct:ok(100)},
    {astra:{ok:false,seconds:1},direct:ok(0)},
    {direct:ok(270)},
    {astra:{ok:true},direct:ok(275)}
  ]
  assert.deepEqual(deliveryAt(rows,240),{n:5,astra:1,direct:3,both:1,pending:1})
  assert.deepEqual(deliveryAt(rows,480),{n:5,astra:2,direct:5,both:2,pending:1})
  assert.throws(()=>deliveryAt(rows,-1))
  const html=deliveryBox({manifest:{deadlineMs:480000},stats:{rows}},0)
  assert.match(html,/data-times="\[240,240.1\]"/)
  assert.match(html,/还有 1 题未跑完/)
  assert.doesNotMatch(html,/undefined|NaN/)
})
test('differentiate direct opposition from a tie and a preference',()=>{
  const mixed=(...votes)=>({pick:'mixed',votes:votes.map(pick=>({pick}))})
  const samples=[mixed('astra','tie'),mixed('tie','direct'),mixed('neither','tie'),
    mixed('astra','direct'),{pick:'tie'},{pick:'single'}]
  assert.deepEqual(splitVotes(samples),{soft:2,opposite:1,other:1})
})

test('paired interruption choices and summary lengths omit one-sided non-answers',async()=>{
  const {pairedAttention}=await import('../src/delivery.mjs')
  const side=(notify,headline)=>({ok:true,decision:{notify,headline,summary:'好'}})
  const rows=[
    {astra:side(true,'🔎'),direct:side(false,'好吧')},
    {astra:side(true,'建议'),direct:side(true,'建议')},
    {astra:side(false,'好'),direct:side(false,'好')},
    {astra:{ok:false},direct:side(true,'不应出现')},
    {astra:side(true,'待收')},
  ]
  assert.deepEqual(pairedAttention(rows),{n:3,bothNotify:1,bothQuiet:1,onlyAstra:1,onlyDirect:0,
    astraLength:2,directLength:3,lengthDelta:0})
})

test('overall view combines only disjoint same-build base studies and keeps timeout losses out of preferences',async()=>{
  const {combinedView,combinedPanel}=await import('../src/delivery.mjs')
  const {loadCases}=await import('../src/core.mjs')
  const samples=loadCases('studio')
  const good={ok:true,decision:{headline:'先查',summary:'等证据',notify:false},seconds:100}
  const study=(name,cases)=>({name,manifest:{cases,turns:6,deadlineMs:480000,build:{buildHash:'1'}},
    stats:{rows:cases.map(c=>({id:c.id,astra:{...good,seconds:220},direct:good,votes:[{},{}],pick:'tie'}))}})
  const a=study('one',samples.slice(0,2)),b=study('two',samples.slice(2,4))
  b.stats.rows[0]={astra:{ok:false,issue:'timeout'},direct:good,votes:[],pick:'unrated'}
  const combined=combinedView([a,b])
  assert.equal(combined.summary.n,4)
  assert.deepEqual(combined.summary.delivered,{astra:3,direct:4})
  assert.equal(combined.summary.pairedTimeDelta,120)
  assert.equal(combined.summary.preferences.tie,3)
  assert.equal(combined.summary.preferences.direct,0)
  assert.match(combinedPanel(combined),/4 题里，主脑交了 3 题/)
  assert.equal(combinedView([a,a]),null)
  const duplicate=structuredClone(b)
  duplicate.manifest.cases[0]={...samples[0],id:'renamed',pair:'another'}
  assert.equal(combinedView([a,duplicate]),null)
  for(const extra of [{variant:'d'}, {turns:7},{build:{buildHash:'2'}}, {deadlineMs:10000}]){
    assert.equal(combinedView([a,{...b,manifest:{...b.manifest,...extra}}]),null)
  }
})
