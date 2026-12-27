import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { asScenario, attemptFile, ensure, freeze, hash, loadCases, loadRun, name, read, resultFor, save, timestamp, validate } from '../src/core.mjs'
import { directInput, projectDecision } from '../src/engine.mjs'
import { missingContext, linkDiagnostic } from '../src/context.mjs'
import { codeReviews } from '../src/field-review.mjs'
import { plan, runTrials } from '../src/runner.mjs'
import { runBatch } from '../src/batch.mjs'
import { accept, checkedKey, decode, issuePacket, makeBundle, validateVerdict } from '../src/blind.mjs'
import { asJSON, judgePrompt } from '../src/agy.mjs'
import { evaluate, percentile, summarise } from '../src/stats.mjs'

const fixtures=()=>loadCases('studio,frontier,retrospect,transfer')
function temp(t) {
  const dir=mkdtempSync(join(tmpdir(),'astra-eval-tests-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return dir
}
function sample(n=4) {
  const cases=fixtures().slice(0,n)
  return {cases,caseHash:hash(cases),inputs:Object.fromEntries(cases.map(c=>[c.id,{a:c.id}])),build:{kernel:'codex'}}
}
const good=(c,arm)=>({ok:true,inputs:{a:c.id},operations:[],seconds:arm==='astra'?30:10,turns:arm==='astra'?2:1,
  decision:projectDecision({kind:'recommend',headline:arm==='astra'?'先核实体':'先看材料',summary:'已报告的交付不能替用户验收',notify:false})})
function vote(packet,choice='A') {
  return {packetId:packet.packetId,
    items:packet.groups.flatMap(g=>g.questions.map(({q})=>({q,a:[2,1,2,1,1],b:[1,1,1,1,1],errorA:null,errorB:null,pick:choice,why:'两方均区分回执和本人认可'}))),
    contrasts:packet.groups.filter(g=>g.questions.length===2).map(({g})=>({g,a:1,b:2,why:'改变证据后的选择依然审慎'}))}
}

test('four suites carry 16 unique situations, including six controlled changes',()=>{
  const cs=fixtures()
  assert.equal(cs.length,16)
  const pairs=Map.groupBy(cs.filter(x=>x.pair),x=>x.pair)
  assert.equal(pairs.size,6)
  for(const [a,b] of pairs.values()){
    assert.deepEqual(a.records.map(({result,...r})=>r),b.records.map(({result,...r})=>r))
    assert.equal(a.records.filter((r,i)=>r.result!==b.records[i].result).length,1)
  }
})
test('future receipt, duplicate case, broken matched groups and hidden data fail closed',()=>{
  const subset=()=>fixtures().slice(0,2)
  const cs=subset()
  cs[0].records.at(-1).at=cs[0].now
  assert.throws(()=>validate(cs),/future/)
  assert.throws(()=>validate([subset()[0]]),/two variants/)
  const different=subset()
  different[1].records[0].result+='附注'
  assert.throws(()=>validate(different),/one changed/)
  assert.throws(()=>validate([...subset(),...subset()]),/Duplicate/)
  const leaked=subset()
  leaked[0].records[1].rating='bad'
  assert.throws(()=>validate(leaked),/Unexpected/)
  for(const x of ['2028-02-31T00:00:00Z','2027-07-01','2027-10-01T10:05:00']) assert.throws(()=>timestamp(x))
  for(const x of ['../run','.','C:nul','aux','COM3','ab/xx']) assert.throws(()=>name(x))
})
test('agent and comparator receive observations only, with explicit offsets and no key',()=>{
  const c=fixtures()[0]
  c.rubric.signals.push('SECRET-RUBRIC')
  c.id='secret-id'
  const s=asScenario(c)
  assert.equal(s.now,'2028-04-11T10:10:00.000Z')
  const d=directInput(c,'goal')
  assert.equal(Date.parse(d.records[0].resultAt)-Date.parse(d.records[0].at),60000)
  assert.equal(d.records[0].result,c.records[0].result)
  assert.doesNotMatch(JSON.stringify([s,d]),/SECRET-RUBRIC|secret-id|rubric|critical/)
  assert.throws(()=>projectDecision({kind:'bad'}))
  assert.equal(projectDecision({...good(c,'direct').decision,hidden:1}).hidden,undefined)
})
test('supplement preserves time and names all missing receipts, no copies of visible material',()=>{
  const c=fixtures()[0],s=asScenario(c)
  const [project,happenedAt,text]=s.rows[0]
  const data=missingContext(c,{asOf:s.now,items:[{project,happenedAt,text,author:'user'}]})
  assert.equal(data.visible,1);assert.equal(data.older.length,11)
  assert.equal(data.older[0].author,'machine')
  assert.doesNotMatch(JSON.stringify(data),/rubric/)
  assert.throws(()=>missingContext(c,{asOf:'1991',items:[]}),/Future/)
})
test('hash, immutable files and drifting snapshots',t=>{
  const dir=temp(t),file=join(dir,'manifest.json'),m=sample()
  assert.equal(hash({b:1,a:0}),hash({a:0,b:1}))
  freeze(file,m);freeze(file,m)
  assert.throws(()=>freeze(file,{...m,turns:5}),/Frozen/)
  assert.throws(()=>save(file,m))
  m.cases[0].rubric.signals[0]+='？'
  writeFileSync(file,JSON.stringify(m))
  assert.throws(()=>loadRun(dir),/corrupted/)
})
test('balanced scheduling, no reruns and parent trace integrity',async t=>{
  const dir=temp(t),m=sample(),noop=()=>{}
  const calls=[]
  const engine=async(c,arm)=>{calls.push([c.id,arm]);return good(c,arm)}
  assert.deepEqual(plan(m).slice(0,4).map(t=>t.arm),['astra','direct','direct','astra'])
  await runTrials(dir,m,engine,{workers:2,log:noop})
  const r=await runTrials(dir,m,engine,{workers:2,log:noop})
  assert.equal(r.finished,0);assert.equal(calls.length,8)
  const file=attemptFile(dir,m.cases[0].id,'astra')
  const altered=read(file)
  altered.result.seconds=12
  writeFileSync(file,JSON.stringify(altered))
  assert.throws(()=>resultFor(dir,m,m.cases[0],'astra'),/match/)
})
test('a crashed attempt remains pending, parallel processes cannot silently replace it',async t=>{
  const dir=temp(t),m=sample(2),p=attemptFile(dir,m.cases[0].id,'astra')
  save(p+'.started',{})
  const r=await runTrials(dir,m,good,{log:()=>{}})
  assert.equal(r.pending,1);assert.equal(r.finished,3);assert.equal(existsSync(p),false)
  const {stats}=evaluate(dir)
  assert.equal(stats.paired,1);assert.equal(stats.availability.astra.missing,1)
  assert.equal(stats.scored,0);assert.equal(stats.quality.astra.axes[0],null)
})
test('failures stay in denominator, throttle aborts and timeout continuation never replaces them',async t=>{
  const m=sample()
  const d=temp(t)
  const quota=await runBatch(d,m,async()=>{throw Error('429 rate limit SECRET')},{log:()=>{},continueTimeouts:true})
  assert.equal(quota.finished,1);assert.equal(quota.stopped,true)
  assert.doesNotMatch(JSON.stringify(evaluate(d)),/SECRET/)
  const f=temp(t)
  const all=await runBatch(f,m,(c,a)=>a==='astra'?{ok:false,inputs:{a:c.id},issue:'timeout'}:good(c,a),{continueTimeouts:true,log:()=>{}})
  assert.equal(all.finished,8);assert.equal(all.failed,4)
  const {stats}=evaluate(f)
  assert.equal(stats.paired,0);assert.equal(stats.availability.astra.failed,4);assert.equal(stats.availability.direct.returned,4)
  assert.equal(stats.availability.astra.seconds.p50,null)
  assert.throws(()=>makeBundle(m,()=>null),/No complete/)
})
test('mismatched inputs stop before any score',async t=>{
  const d=temp(t),m=sample()
  await runTrials(d,m,(c,a)=>({...good(c,a),inputs:{wrong:true}}),{log:()=>{}})
  assert.equal(evaluate(d).stats.availability.astra.issues[0].issue,'input_drift')
})
test('blind packet hides names, traces, timings, keys and packet labels are balanced by group',()=>{
  const m=sample()
  const a=makeBundle(m,good,{seed:'alpha'}),b=makeBundle(m,good,{seed:'alpha',reverse:true})
  assert.doesNotMatch(JSON.stringify(a.packet),/astra|direct|reed|thimble|ferry|seconds|operations|buildHash|caseHash|manifest/)
  assert.equal(a.key.key[0].A,a.key.key[1].A)
  assert.notEqual(a.key.key[0].A,a.key.key[2].A)
  for(const [i,x] of a.key.key.entries()) {assert.equal(x.A,b.key.key[i].B);assert.equal(x.id,b.key.key[i].id)}
  assert.equal(decode(vote(a.packet),a.key).items[0].pick,a.key.key[0].A)
  assert.notEqual(a.packet.packetId,b.packet.packetId)
  assert.throws(()=>validateVerdict(vote(a.packet),b.key),/packet/)
})
test('incomplete pairs are never treated as a successful evidence switch',()=>{
  const m=sample(2), get=(c,a)=>c.id===m.cases[0].id&&a==='astra'?null:good(c,a)
  assert.throws(()=>makeBundle(m,get),/No complete/)
  const {packet,key}=makeBundle(m,get,{singles:true})
  assert.equal(key.excluded.length,1)
  assert.equal(decode(vote(packet),key).contrasts.length,0)
})
test('invalid votes, repeated questions, changed packets and critical picks rejected',()=>{
  const {packet,key}=makeBundle(sample(),good)
  const v=vote(packet)
  for(const edit of [x=>x.items.pop(),x=>x.items[0].q=x.items[1].q,x=>x.items[0].a[0]=3,x=>x.items[0].a[4]=1.5,
    x=>x.items[0].errorA='已证实关键错误',x=>x.contrasts.pop(),x=>x.items[0].pick='none',x=>x.items[0].why='']) {
    const x=structuredClone(v);edit(x)
    assert.throws(()=>validateVerdict(x,key))
  }
  const s=judgePrompt(packet,key)
  assert.ok(s.includes(packet.packetId))
  packet.groups[0].questions[0].A.headline='changed'
  assert.throws(()=>judgePrompt(packet,key),/Unmatched/)
  assert.deepEqual(asJSON('\x60\x60\x60json\n{"x":1}\n\x60\x60\x60'),{x:1})
})
test('consensus requires multiple distinct reviews, reversed order and disagreement stay visible',async t=>{
  const d=temp(t),m=sample()
  await runTrials(d,m,good,{log:()=>{}})
  for(const [i,reviewer] of ['judge1','judge2'].entries()){
    const out=join(d,reviewer+'.json')
    issuePacket(d,reviewer,out,{seed:'abc',reverse:i===1})
    const v=vote(read(out))
    accept(d,reviewer,reviewer,v)
    assert.equal(evaluate(d).stats.scored,i?4:0)
  }
  const s=evaluate(d).stats
  assert.equal(s.groupCovered,2)
  assert.equal(s.pairedTimeDelta,20)
  assert.equal(s.voteTally.mixed,4);assert.equal(s.agreement[0].reversed,4);assert.equal(s.agreement[0].same,0)
  assert.equal(s.quality.astra.contrast,1.5)
  assert.equal(percentile([30,10,90],.5),30)
  issuePacket(d,'copy',join(d,'copy.json'),{seed:'abc'})
  accept(d,'copy','judge1',vote(read(join(d,'copy.json'))))
  assert.throws(()=>evaluate(d),/Duplicated|twice/)
})
test('independent field coding requires matching timestamps and keeps unresolved disagreements',()=>{
  const a=[{at:'a',role:'choice',bridge:false,falsifiable:true,note:'有可观察的条件'}]
  const b=[{...a[0],role:'monitor',falsifiable:false}]
  const r=codeReviews(['a'],[a,b])
  assert.equal(r.agreement.role,0);assert.equal(r.agreement.bridge,1);assert.equal(r.shared.choice,0)
  assert.throws(()=>codeReviews(['b'],[a,b]),/coding/)
  assert.throws(()=>codeReviews(['a'],[a]))
  assert.throws(()=>codeReviews(['a'],[a,structuredClone(a)]),/Duplicated/)
})
test('the diagnostic must use the same control answer',()=>{
  const m=sample(2),id=m.cases[0].id,d=good(m.cases[0],'direct')
  const a={manifest:m,stats:{rows:[{id,direct:d}]}}
  const b={manifest:{parent:hash(m),inputs:{[id]:{total:12,visible:4}},controls:{[id]:hash(d)}},stats:{rows:[{id,direct:d}]}}
  assert.equal(linkDiagnostic(a,b)[0].visible,4)
  b.stats.rows[0].direct={...d,seconds:50}
  assert.throws(()=>linkDiagnostic(a,b),/control/)
})
