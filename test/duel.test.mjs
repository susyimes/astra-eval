import test from 'node:test'
import { strict as assert } from 'node:assert'
import { hash,loadCases } from '../src/core.mjs'
import { makeDuel,scoreDuel } from '../src/duel.mjs'
import { duelSection } from '../src/duel-view.mjs'
import { duelCoverage } from '../src/duel-check.mjs'

function sources() {
  const cases=loadCases('studio').slice(0,2)
  const one=tag=>({
    cases,manifest:{turns:tag==='origin'?6:3,deadlineMs:480000,
      inputs:Object.fromEntries(cases.map(c=>[c.id,{goal:'same'}])),
      build:{kernel:'codex',modelRequested:'MODEL-ID',astraCommit:tag}},
    results:Object.fromEntries(cases.map(c=>[c.id,{ok:true,review:tag==='origin'?'ok':'failed',seconds:tag==='origin'?205:120,
      decision:{headline:tag==='origin'?'保留':'核实',summary:'同一题面',kind:'quiet',notify:false}}]))})
  return {a:one('origin'),b:one('trial'),groups:[cases[0].pair]}
}
function vote({packet},i) {
  return {packetId:packet.packetId,items:packet.groups.flatMap(g=>g.questions.map(x=>({
    q:x.q,a:[1,1,1,1,1],b:[1,1,1,1,2],errorA:null,errorB:null,pick:x.A.headline==='核实'?'A':'B',
    why:'评审倾向可核实的建议 '+i}))),contrasts:packet.groups.filter(g=>g.questions.length===2).map(g=>({g:g.g,a:1,b:2,why:'成组核实选择变化'}))}
}
test('version duel compares only the two original Astra attempts, reverses order and binds votes to cases',()=>{
  const {a,b,groups}=sources()
  const data=makeDuel(a,b,groups,'abc')
  assert.equal(data.packets.length,2)
  assert.doesNotMatch(JSON.stringify(data.packets.map(p=>p.packet)),/origin|trial|MODEL-ID|seconds|baseline|direct/)
  const votes=data.packets.map(vote)
  const s=scoreDuel(data,votes)
  assert.equal(s.votes.candidate,2)
  assert.equal(s.baselineStats.reviewed,2)
  assert.equal(s.candidateStats.reviewed,0)
  assert.equal(s.deltaSeconds,-85)
  assert.equal(s.baseline,hash(a.manifest))
  assert.equal(s.contrasts.length,2)
  assert.throws(()=>scoreDuel(data,votes.toReversed()),/Wrong packet/)
  assert.throws(()=>scoreDuel(data,[votes[0]]),/exactly one/)
  const rendered=duelSection([{name:'orig',manifest:a.manifest},{name:'new',manifest:b.manifest}],[s],{})
  assert.doesNotMatch(rendered,/undefined|NaN|Infinity/)
  assert.match(rendered,/原版 0　候选 2/)
  assert.throws(()=>duelSection([], [s],{}))
})
test('duel preserves partial failure and distinguishes no comparison from losses',()=>{
  const {a,b,groups}=sources()
  a.results[a.cases[1].id]={ok:false,issue:'timeout'}
  const data=makeDuel(a,b,groups,'seed')
  const s=scoreDuel(data,data.packets.map(vote))
  assert.equal(s.paired,1)
  assert.equal(s.candidateOnly,1)
  assert.equal(s.votes.unrated,1)
  assert.equal(s.contrasts.length,0)
  a.results[a.cases[0].id]={ok:false,issue:'timeout'}
  const none=scoreDuel(makeDuel(a,b,groups,'seed'),[])
  assert.equal(none.covered,0)
  assert.equal(none.votes.unrated,2)
  assert.equal(none.baselineStats.timeout,2)
})
test('duel refuses a different mandate, changed evidence, missing attempts and different model configs',()=>{
  const {a,b,groups}=sources()
  const x=structuredClone(b),id=b.cases[0].id
  x.cases[0].question+=' 变化'
  assert.throws(()=>makeDuel(a,x,groups),/identical/)
  x.cases=b.cases
  x.manifest.inputs[id].goal='different'
  assert.throws(()=>makeDuel(a,x,groups),/goal/)
  x.manifest.inputs=b.manifest.inputs
  delete x.results[id]
  assert.throws(()=>makeDuel(a,x,groups),/terminal/)
  b.manifest.build.modelRequested='another'
  assert.throws(()=>makeDuel(a,b,groups),/configuration/)
})

test('candidate-only verification counts timeouts once and never borrows an unrelated vote',()=>{
  const {a,b,groups}=sources()
  for(const x of [a,b])x.manifest.cases=x.cases
  const dirs=()=> {
    const data=makeDuel(a,b,groups,'clock')
    const tally=scoreDuel(data,data.packets.map(vote))
    return {source:a,tally}
  }
  const e=dirs(),id=a.cases[0].id
  const summary=duelCoverage(b,[e])
  assert.equal(summary.complete,true)
  assert.deepEqual(summary.summaries[0].halfway,{seconds:240,baseline:2,candidate:2})
  assert.deepEqual(summary.summaries[0].bothFlagged.added,[])
  assert.throws(()=>duelCoverage(b,[e,e]),/repeated/)
  assert.throws(()=>duelCoverage(a,[e]),/Different/)
  const votes=e.tally.results[0].votes
  for(const v of votes)v.candidate.error='需要手工核实的重大风险'
  assert.deepEqual(duelCoverage(b,[e]).summaries[0].bothFlagged.added,[id])
  votes[1].first=votes[0].first
  assert.throws(()=>duelCoverage(b,[e]),/reversed/)
  a.results[id]={ok:false,issue:'timeout'}
  const trial=duelCoverage(b,[dirs()])
  assert.equal(trial.complete,true)
  assert.equal(trial.summaries[0].counts.graded,1)
  assert.deepEqual(trial.summaries[0].unpaired,[id])
  assert.equal(trial.summaries[0].halfway.baseline,1)
})

test('coverage discloses omitted cases and splits baselines by configuration',()=>{
  const {a,b}=sources()
  const cases=loadCases('studio').slice(0,4)
  for(const x of [a,b]){
    x.cases=cases
    x.manifest.cases=cases
    for(const c of cases.slice(2)){
      x.manifest.inputs[c.id]={goal:'same'}
      x.results[c.id]={ok:false,issue:'timeout'}
    }
  }
  const entry=(source,pair)=>{
    const data=makeDuel(source,b,[pair],'audit')
    return {source,tally:scoreDuel(data,data.packets.map(vote))}
  }
  const x=entry(a,cases[0].pair),z=entry(a,cases[2].pair)
  const half=duelCoverage(b,[x])
  assert.equal(half.complete,false)
  assert.deepEqual(half.missing,cases.slice(2).map(c=>c.id))
  assert.equal(duelCoverage(b,[x,z]).summaries.length,1)
  const other=structuredClone(a)
  other.manifest.build.astraCommit='other'
  const y=entry(other,cases[2].pair)
  const all=duelCoverage(b,[x,y])
  assert.equal(all.summaries.length,2)
  assert.equal(all.accounted,4)
  assert.equal(all.summaries[1].counts.graded,0)
  assert.throws(()=>duelCoverage(b,[x,entry(other,cases[0].pair)]),/Duplicate/)
})

test('comparison headlines distinguish a single controlled change from a different build',async()=>{
  const {conditions}=await import('../src/duel-view.mjs')
  const source={build:{buildHash:'built',astraCommit:'abc'},turns:6}
  const current={...source,turns:3,parent:hash(source),variant:'max-turns-3'}
  assert.match(conditions(source,current),/调整主脑模型/)
  assert.match(conditions(source,{...current,build:{buildHash:'else'}}),/提交或构建不同/)
  assert.match(conditions(source,{...source,parent:hash(source),variant:'archive-in-first-turn'}),/历史/)
})
