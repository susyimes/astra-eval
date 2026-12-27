import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { asScenario, hash, loadCases, read, save } from '../src/core.mjs'
import { makeBundle, issuePacket, accept, checkedKey } from '../src/blind.mjs'
import { runTrials } from '../src/runner.mjs'
import { evaluate, median } from '../src/stats.mjs'
import { projectDecision } from '../src/engine.mjs'
import { decodeFeedback, importFeedback, ownerSet, ownerPage, ownerSummary, provisionOwner } from '../src/owner.mjs'
import { auditWindows, publicNotes } from '../src/field-review.mjs'
import { buildReport, scenarioTiming } from '../src/report.mjs'

const now='2030-01-02T11:00:00.000Z'
const before='2030-01-01T11:00:00.000Z'
const str='</script><img src="https://example.invalid" onerror="alert(1)">'
function dirFor(t) {
  const d=mkdtempSync(join(tmpdir(),'astra-report-test-'))
  t.after(()=>rmSync(d,{recursive:true,force:true}))
  return d
}
function m(){
  const cases=loadCases('studio').slice(-2)
  cases.forEach(c=>{c.records[0].request+=str;c.rubric.signals.push('SEALED-RUBRIC')})
  return {cases,caseHash:hash(cases),inputs:Object.fromEntries(cases.map(c=>[c.id,c.id])),turns:6,build:{kernel:'codex',modelRequested:'MODEL-METADATA',astraCommit:'c8a7d'}}
}
function engine(c,arm) {
  return {ok:true,inputs:c.id,seconds:arm==='astra'?236.2:47.8,turns:1,operations:['PRIVATE-TRACE'],
    decision:projectDecision({kind:'quiet',notify:false,headline:arm==='astra'?'保持节奏':'保留选择',summary:'样本有限'+str})}
}
function validVote(packet) {
  return {packetId:packet.packetId,items:packet.groups.flatMap(g=>g.questions.map(q=>({
    q:q.q,a:[1,1,1,1,1],b:[1,1,1,1,2],errorA:null,errorB:null,pick:'tie',why:'两份均保留原有安排'}))),
    contrasts:packet.groups.map(g=>({g:g.g,a:1,b:2,why:'取舍一致但改判条件调整'}))}
}

test('judge timing includes execution receipt, backwards-compatible map can be corrected only by matched coverage',async t=>{
  const dir=dirFor(t),manifest=m()
  await runTrials(dir,manifest,engine,{log:()=>{}})
  for(const revision of [1,2]) {
    const tag='judge-'+revision
    const packetFile=join(dir,tag+'.json')
    issuePacket(dir,tag,packetFile,{revision,seed:'same'})
    const packet=read(packetFile),record=packet.groups[0].questions[0].records.at(-1)
    if(revision===1) assert.equal(record.resultAt,undefined)
    else assert.equal(Date.parse(record.resultAt)-Date.parse(record.at),60000)
    accept(dir,tag,'same-reviewer',validVote(packet))
  }
  assert.throws(()=>evaluate(dir),/Duplicated|twice/)
  const dig=r=>read(join(dir,'reviews','judge-'+r+'.json')).digest
  save(join(dir,'corrections.json'),{reason:'明确区分两种时间',replacements:[{before:'judge-1',after:'judge-2',oldDigest:dig(1),newDigest:dig(2)}]})
  assert.equal(evaluate(dir).stats.reviewers[0].n,2)
  assert.equal(checkedKey(dir,'judge-2').revision,2)
})
test('offline report escapes HTML, includes CSP, and never embeds private raw logs',async t=>{
  const dir=dirFor(t),manifest=m()
  await runTrials(dir,manifest,engine,{log:()=>{}})
  save(join(dir,'editor.json'),{title:str,real:[{when:now,text:'一次历史判断'}]})
  const r=buildReport(dir)
  assert(existsSync(r.file))
  const report=readFileSync(r.file,'utf8')
  assert.doesNotMatch(report,/<img |PRIVATE-TRACE/)
  assert.match(report,/&lt;img/)
  const owner=readFileSync(join(dir,'owner.html'),'utf8')
  assert.doesNotMatch(owner,/SEALED-RUBRIC|PRIVATE-TRACE|MODEL-METADATA|<img |"astra"|"direct"|"copper"|"linen"|"rubric"/)
  assert.match(owner,/\\u003cimg/)
  for(const html of [owner,report]){
    const scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    assert.equal(scripts.length,1)
    const digest=createHash('sha256').update(scripts[0][1]).digest('base64')
    assert(html.includes('sha256-'+digest))
    assert(html.includes("connect-src 'none'"))
    assert.doesNotThrow(()=>new Function(scripts[0][1]))
  }
  buildReport(dir)
  assert.equal(readFileSync(join(dir,'owner.html'),'utf8'),owner)
})
test('feedback is blinded, digest-bound, optional and idempotent; offline preference cannot become a real outcome',async t=>{
  const dir=dirFor(t),manifest=m()
  await runTrials(dir,manifest,engine,{log:()=>{}})
  const rows=evaluate(dir).stats.rows
  const {data,map}=ownerSet(manifest,rows,[{when:now,text:'已经做的事'}],'seed')
  assert.equal(data.blind.length,2)
  assert.notEqual(map.mapping[0].A,map.mapping[1].A)
  save(join(dir,'owner',data.packetId+'.json'),map)
  const value={packetId:data.packetId,picks:[{key:'Q1',choice:'A'},{key:'F1',choice:'changed',outcome:'better'}]}
  assert.equal(decodeFeedback(map,value)[0].choice,map.mapping[0].A)
  assert.equal(ownerSummary(dir),null)
  const a=importFeedback(dir,value),b=importFeedback(dir,value)
  assert.deepEqual(a,b)
  assert.equal(ownerSummary(dir).actual.changed,1)
  assert.equal(ownerSummary(dir).outcomes.better,1)
  assert.equal(ownerSummary(dir).blind[map.mapping[0].A],1)
  const edited=structuredClone(value)
  edited.picks[0].choice='B'
  edited.picks[1]={key:'F1',choice:'saved',outcome:'same'}
  importFeedback(dir,edited)
  assert.equal(ownerSummary(dir).actual.saved,1)
  assert.equal(ownerSummary(dir).blind[map.mapping[0].B],1)
  importFeedback(dir,value)
  assert.equal(ownerSummary(dir).actual.changed,1)
  assert.equal(ownerSummary(dir).blind[map.mapping[0].A],1)
  const alt=ownerSet(manifest,rows,[{when:before,text:'新样本'},{when:now,text:'已经做的事'}],'seed')
  assert.equal(alt.map.actual[1].digest,map.actual[0].digest)
  for(const edit of [
    x=>x.picks.push(x.picks[0]),x=>x.picks[0].outcome='better',x=>x.picks[1].choice='unseen',
    x=>x.picks[0].choice='__proto__',x=>x.picks[0].key='Q9',x=>x.packetId='wrong'
  ]) {
    const v=structuredClone(value);edit(v);assert.throws(()=>decodeFeedback(map,v))
  }
  assert.throws(()=>importFeedback(dir,{packetId:'../oops',picks:[]}))
})
test('scenario clock subtracts the physical task without pretending a deadline was actually missed',async t=>{
  const dir=dirFor(t),manifest=m()
  await runTrials(dir,manifest,engine,{log:()=>{}})
  const {stats}=evaluate(dir)
  const rule={caseHash:hash(manifest.cases[0]),id:'copper',actionSeconds:240,by:'2028-09-21T09:50:00+08:00'}
  const a=scenarioTiming(manifest,stats,rule)
  assert.equal(a.available,240)
  assert.equal(a.astra.toFixed(1),'3.8')
  assert.equal(a.direct.toFixed(1),'192.2')
  assert.throws(()=>scenarioTiming(manifest,stats,{...rule,caseHash:'old'}))
})
test('same-clock delta median and note allowlist',()=>{
  assert.equal(median([-1,101]),50)
  assert.equal(median([7,1,5]),5)
  assert.equal(median([]),null)
  const note={at:now,title:'判断',observed:'观察',limit:'缺口',source:'来源',raw:'PRIVATE'}
  assert.doesNotMatch(JSON.stringify(publicNotes([note])),/PRIVATE/)
  assert.throws(()=>publicNotes([{...note,title:[]}]))
})

test('optional field-only report supports zero schedule records and unknown user impact',t=>{
  const dir=dirFor(t),dbPath=join(dir,'test.sqlite')
  const db=new DatabaseSync(dbPath)
  db.exec('CREATE TABLE agenda_cycle_checks(portfolio,run_id,at,body); CREATE TABLE dynamic_patrol_runs(portfolio,run_id,at,body);'+
    'CREATE TABLE agenda_daily_briefs(portfolio,day,body); CREATE TABLE agenda_brief_replies(portfolio,at,body);'+
    'CREATE TABLE dynamic_research_runs(portfolio,id,updated_at,body); CREATE TABLE dynamic_action_prompts(portfolio,id,created_at,updated_at,matter_id,status,body);'+
    'CREATE TABLE astra_allocations(portfolio,run,at,body); CREATE TABLE astra_log(portfolio,job,at,body); CREATE TABLE astra_jobs(portfolio,id,body);'+
    'CREATE TABLE astra_spend(portfolio,day,lane,calls); CREATE TABLE astra_usage(portfolio,day,calls);')
  db.close()
  const a=auditWindows({dbPath,from:before,to:now})
  assert.equal(a.delivered.confirmedReads,null)
  assert.equal(a.current.schedule.recorded,0)
  assert.equal(a.current.actions.verifiedOutcomes,null)
  save(join(dir,'field.json'),a)
  const result=buildReport(dir)
  assert.equal(result.studyCount,0)
  assert(!existsSync(join(dir,'owner.html')))
  assert.doesNotMatch(readFileSync(result.file,'utf8'),/NaN|undefined|Infinity/)
})

test('local report settings retain field selection and comparison coverage, reject invalid relative paths',async t=>{
  const {reportOptions}=await import('../src/report-config.mjs')
  const d=dirFor(t)
  save(join(d,'field-v2.json'),{})
  save(join(d,'report-config.json'),{field:'field-v2.json',also:['more'],duels:['pair']})
  const cfg=reportOptions(d,{probes:'test'})
  assert.equal(cfg.field,join(d,'field-v2.json'))
  assert(cfg.also[0].endsWith('more') && cfg.probes[0].endsWith('test') && cfg.duels[0].endsWith('pair'))
  assert.throws(()=>reportOptions(d,{probes:'test,test'}),/Bad report list/)
  assert.throws(()=>reportOptions(d,{also:'..'}),/Invalid identifier/)
  const temp=dirFor(t)
  save(join(temp,'report-config.json'),{field:'../unsafe.json'})
  assert.throws(()=>reportOptions(temp),/Bad report data file/)
})

test('standard anonymous timestamps preserve instants, legacy packets, non-ISO and invalid dates',async t=>{
  const {blindDecision}=await import('../src/blind-view.mjs')
  const d=dirFor(t),src=m()
  const when='2030-02-13T03:40:03.100Z'
  const local='2030-02-13T11:40:03.100+08:00'
  const run=(c,a)=>{
    const r=engine(c,a)
    r.decision.revisitAt=a==='astra'?local:when
    return r
  }
  await runTrials(d,src,run,{log:()=>{}})
  for(const revision of [2,3]){
    const tag='time-'+revision
    const f=join(d,tag+'.json')
    issuePacket(d,tag,f,{revision,seed:'when'})
    const q=read(f).groups[0].questions[0]
    assert.equal(checkedKey(d,tag).revision,revision)
    assert.equal(q.A.revisitAt===q.B.revisitAt,revision===3)
    assert.equal(Date.parse(q.A.revisitAt),Date.parse(q.B.revisitAt))
  }
  for(const revisitAt of ['周五','2030-02-30T05:00:00Z','2030-02-11T17:45:00',null])
    assert.equal(blindDecision({...engine(src.cases[0],'direct').decision,revisitAt}).revisitAt,revisitAt)
  const {data}=ownerSet(src,evaluate(d).stats.rows)
  assert(data.blind.every(q=>q.A.revisitAt===local&&q.B.revisitAt===local))
})

test('sensitivity check verifies complete coverage, reverse ordering and separate storage',async t=>{
  const dir=dirFor(t),manifest=m()
  const {saveSensitivity,loadSensitivity}=await import('../src/sensitivity.mjs')
  await runTrials(dir,manifest,engine,{log:()=>{}})
  const files=[]
  for(const [idx,tag] of ['primary-a','primary-b','s1','s2'].entries()) {
    const file=join(dir,tag+'.json')
    issuePacket(dir,tag,file,{revision:idx<2?2:3,seed:'fixed',reverse:idx%2===0})
    const vote=validVote(read(file))
    vote.items[0].why+=' '+tag
    if(idx<2)accept(dir,tag,'judge-'+idx,vote)
    else {
      const output=join(dir,'answer-'+tag+'.json')
      save(output,vote)
      files.push(output)
    }
  }
  const study=evaluate(dir)
  assert.throws(()=>saveSensitivity(dir,study,['s1','s1'],files),/distinct/)
  assert.throws(()=>saveSensitivity(dir,study,['s2','s1'],files),/Wrong packet/)
  const result=saveSensitivity(dir,study,['s1','s2'],files)
  assert.equal(result.same,2)
  assert.deepEqual(result,loadSensitivity(dir,study))
  assert.equal(evaluate(dir).stats.reviewers.length,2)
  const summary=buildReport(dir)
  assert.match(readFileSync(summary.file,'utf8'),/复查时间统一/)
})

test('read-only verification checks report freshness, terminal cases and opposite presentation orders',async t=>{
  const {verifyReport}=await import('../src/report.mjs')
  const {writeFileSync,unlinkSync,existsSync}=await import('node:fs')
  const dir=dirFor(t),manifest=m()
  await runTrials(dir,manifest,engine,{log:()=>{}})
  assert.throws(()=>verifyReport(dir),/seed missing/)
  assert.equal(existsSync(join(dir,'owner')),false)
  buildReport(dir)
  assert.equal(verifyReport(dir).complete,false)
  for(const n of [1,2]){
    const tag='valid'+n,packet=join(dir,tag+'.json')
    issuePacket(dir,tag,packet,{seed:'fixed',reverse:n===2})
    const vote=validVote(read(packet))
    vote.items[0].why+=' '+n
    accept(dir,tag,'judge-'+n,vote)
  }
  assert.throws(()=>verifyReport(dir),/stale/)
  buildReport(dir)
  const full=verifyReport(dir)
  assert.equal(full.complete,true)
  assert.equal(full.studies[0].reversed,2)
  writeFileSync(join(dir,'owner.html'),'stale')
  assert.throws(()=>verifyReport(dir),/owner.html/)
  buildReport(dir)
  unlinkSync(join(dir,'summary.json'))
  assert.throws(()=>verifyReport(dir),/summary.json/)
  assert.equal(existsSync(join(dir,'summary.json')),false)
})

test('selected examples cannot silently outlive their answers and reviews',async t=>{
  const dir=dirFor(t),manifest=m()
  await runTrials(dir,manifest,engine,{log:()=>{}})
  const row=evaluate(dir).stats.rows[0]
  const {basename}=await import('node:path')
  const record={study:basename(dir),id:row.id,digest:hash([manifest.caseHash,row.astra,row.direct,row.votes]),
    label:'复测后',title:'抽查结论',text:'限制证据范围',note:'一份记录'}
  const editor=join(dir,'editor.json')
  save(editor,{diagnostics:[record]})
  const file=buildReport(dir).file
  assert.match(readFileSync(file,'utf8'),/抽查结论/)
  const packet=join(dir,'test.json')
  issuePacket(dir,'judged',packet)
  accept(dir,'judged','later',validVote(read(packet)))
  assert.throws(()=>buildReport(dir),/Example no longer/)
})
