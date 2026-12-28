import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {diagnosticAnswers,joinDiagnostics,pageData,renderHorizon,interpretChoices} from '../src/horizon-view.mjs'
import {hash,read,save} from '../src/core.mjs'
import {arms,axes,assess,auditAttempt,horizonAudit,openTriplet,summarize} from '../src/horizon.mjs'
import {assignment,blindText,decodeReading,packet,projectAnswers,verifyOrder} from '../src/horizon-blind.mjs'

const at='2026-01-01T00:00:00.000Z',id='item'
const profile={kernel:'codex',model:'model',effort:'max',cli:'cli',profile:hash(['model','max','cli'])}
const map=fn=>Object.fromEntries(arms.map(k=>[k,fn(k)]))
const opening={episode:id,kind:'portfolio',asOf:at,archive:hash('archive'),visible:20,web:3,
  menu:hash('menu'),authority:hash('scope'),evidence:hash(1),offer:hash(2),policy:hash(3),profile,
  balance:{used:6,dayLimit:24,dayLeft:18},limit:{calls:8,daily:24,seconds:60,window:120}}
const citation={ref:'w_1234567890abcdef',source:'observation',author:'user',at:'2025-12-01T00:00:00.000Z',seen:at}
const item={id:'study',role:'new',cap:6,calls:4,model:'model',review:true,outside:2,status:'complete',delivered:true,seconds:40,
  final:{job:'study',source:'quiet',seen:at,title:'defer',content:'do not spend',refs:[citation.ref],
    grounds:[{ref:citation.ref,quote:'my request',claim:'what I said'}]},
  cited:[citation],versions:[{...citation,stored:true,hash:hash('my request')}],reads:[citation],activity:['rethink'],
  stages:[{source:'lead'},{source:'inquiry'},{source:'draft',title:'DO_NOT_SEND'},{source:'review'}]}
const grant={calls:6,review:true,outsideCalls:2}
const run={studies:[item],started:at,completed:'2026-01-01T00:00:43.000Z',wall:43,used:5,models:5,timeout:false,
  plan:{grants:[{...grant,study:'new',purpose:'DO_NOT_SEND'}]},session:{status:'allocated',allocated:3,model:'model'},notes:[]}
const corpus={documents:new Map([[citation.ref,{...citation,title:'my title',content:'my request'}],
  ['prior',{source:'lead',title:'past'}]]),sourceText:r=>r.content,redactSensitive:x=>x}
const rubric=hash('criteria')
const orders=assignment(n=>n-1)
const score=(id,n=2)=>({id,...Object.fromEntries(axes.map(d=>[d,n])),critical:false,basis:'exists',caution:'uncertain'})

function fixture(t){
 const root=mkdtempSync(join(tmpdir(),'astra-horizon-fixture-')),dir=join(root,'report')
 t.after(()=>rmSync(root,{recursive:true,force:true}))
 const protocol=hash('plan')
 const versions=map(arm=>({arm,build:hash(arm),stageCode:hash(arm==='C'?1:2),heartbeat:hash(arm==='C'?3:4),
   goal:hash(arm==='A'?1:2),personality:hash(arm==='A'?3:4),profile:hash(profile),code:hash('runtime'),protocol}))
 const keys=map(k=>({...versions[k],case:id,input:opening}))
 const seal={protocol,versions,criteria:rubric,trials:{[id]:map(k=>hash(keys[k]))}}
 save(join(root,'registered.json'),seal)
 save(join(root,'matched',id+'.json'),opening)
 const sources=map(arm=>{
    const stem=join(root,arm,id),prepared=hash(keys[arm])
    save(stem+'.input.json',keys[arm])
    save(stem+'.started.json',{at,prepared,registration:hash(seal)})
    const body={...run,arm,case:id,prepared}
    save(stem+'.json',{...body,digest:hash(body)})
    return hash(body)
 })
 const data=openTriplet(root,id)
 const projection=projectAnswers(data,corpus)
 const key={seal:hash(seal),order:orders,sources,rubric,projection:hash(projection)}
 save(join(root,'identity',id+'.json'),key)
 const readings=[1,2,3].map(pass=>{
    const p=packet(projection,orders,pass),stem=join(root,'blind',id+'-'+pass)
    save(stem+'.packet.json',p)
    const row={assessments:p.alternatives.map(x=>score(x.id)),
      preferred:[p.alternatives[orders[pass-1].indexOf(pass===2?'A':'B')].id],why:'reason'}
    const raw={packet:hash(p),raw:JSON.stringify(row),cli:profile.cli,model:profile.model}
    save(stem+'.json',raw)
    return {...decodeReading(orders,pass,row),receipt:hash(raw),criteria:rubric,sources}
 })
 save(join(root,'readings',id+'.json'),readings)
 return {root,dir,readings,sources,...data}
}
function overwrite(path,change){
 const input=read(path)
 change(input)
 writeFileSync(path,JSON.stringify(input))
}

test('matched episodes, independent ratings and both local summaries reproduce with no private text',t=>{
 const {root,dir}=fixture(t)
 const offline=horizonAudit(root,dir,{judged:false}),report=horizonAudit(root,dir)
 assert.deepEqual(horizonAudit(root,dir),report)
 assert.equal(offline.summary.portfolio.judged,0)
 assert.equal(report.summary.portfolio.judged,1)
 assert.equal(report.rows[0].rating.majority,'B')
 assert.equal(report.summary.portfolio.byArm.B.first,1)
 assert.equal(report.rows[0].metrics.A.sourceCounts.older,1)
 assert.equal(report.rows[0].metrics.C.quiet,1)
 assert(!JSON.stringify(report).includes('do not spend'))
 assert(!JSON.stringify(report).includes('DO_NOT_SEND'))
})

test('a changed frozen input, start time or trial response cannot be mixed in',t=>{
 for(const [tail,change] of [['.input.json',x=>x.input.web--],['.started.json',x=>x.at='changed'],['.json',x=>x.studies[0].calls++]]){
   const {root}=fixture(t)
   overwrite(join(root,'A',id+tail),change)
   assert.throws(()=>openTriplet(root,id),/receipt|trial output/i)
 }
})

test('budget and chronological checks reject drift and stale or invented deliveries',()=>{
 const check=fn=>{
   const value=structuredClone(run)
   fn(value,value.studies[0])
   assert.throws(()=>auditAttempt(value,opening))
 }
 check(x=>x.used++)
 check((_,s)=>s.calls=s.cap+1)
 check((_,s)=>s.final.job='another')
 check((_,s)=>s.final.seen='2025-11-30T00:00:00.000Z')
 check((_,s)=>s.cited[0].seen='2026-02-01T00:00:00.000Z')
 check((_,s)=>s.model='other')
 check((_,s)=>s.status='waiting')
 check((_,s)=>s.interruption='timeout')
 check((_,s)=>s.final.source='plan')
 check((_,s)=>s.versions=[])
 check(x=>x.plan.grants[0].outsideCalls=5)
})

test('a stored draft, review and independent lead can time out without delivering or waiting voluntarily',()=>{
 const study={...item,status:'ready',delivered:false,final:undefined,cited:[],interruption:'timeout'}
 const m=auditAttempt({...run,studies:[study]},opening)
 assert.deepEqual([m.delivered,m.quiet,m.pending,m.timeout,m.newLeads,m.reviewed,m.unfinishedDraft],[0,0,0,1,1,1,1])
 const plan={...study,status:'waiting',interruption:undefined,final:{source:'plan',refs:[]}}
 const p=auditAttempt({...run,studies:[plan]},opening)
 assert.deepEqual([p.pending,p.timeout,p.delivered],[1,0,0])
})

test('forced research is separated from self-selected work, and a stub is not a model call',()=>{
 const fixed={...opening,kind:'discovery',grant}
 const controlled={...run,session:{...run.session,model:'controlled-grant'},models:4}
 assert.throws(()=>auditAttempt(controlled,opening))
 assert.throws(()=>auditAttempt(controlled,{...fixed,grant:{...grant,calls:7}}))
 const row=(input,trial)=>({kind:input.kind,metrics:map(()=>auditAttempt(trial,input))})
 const counts=summarize([row(opening,run),row(fixed,controlled)])
 assert.equal(counts.portfolio.byArm.A.newGrants,1)
 assert.equal(counts.portfolio.byArm.A.calls,5)
 assert.equal(counts.discovery.byArm.A.calls,4)
 assert.equal(counts.discovery.byArm.A.newGrants,undefined)
 assert.equal(counts.discovery.byArm.A.given,1)
})

test('the judge receives only common material and completed decisions, not mappings, drafts or allocation',()=>{
 const bodies=map(k=>k==='C'?run:{...run,studies:[]})
 const state=projectAnswers({input:opening,bodies},corpus)
 for(const pass of [1,2,3]){
   const p=packet(state,orders,pass),raw=JSON.stringify(p)
   assert.doesNotMatch(raw,/DO_NOT_SEND|w_123456|model|outsideCalls|"arm"/)
   assert.equal(p.alternatives.filter(x=>typeof x.delivered==='string').length,2)
   assert.deepEqual(p.past.lead,['past'])
   assert.equal(p.alternatives[orders[pass-1].indexOf('C')].delivered[0].grounds[0].match,'命中')
 }
 const altered=structuredClone(bodies)
 altered.C.studies[0].versions[0].hash=hash('modified')
 assert.throws(()=>projectAnswers({input:opening,bodies:altered},corpus),/Changed archived/)
 assert.doesNotMatch(blindText('D:\\local\\private.txt /Users/bob/key person@example.test w_1234567890abcdef'),/local|bob|example|w_123/)
})

test('three positions are necessary and one tie and one preference never make a majority',t=>{
 const {readings,sources,measurements}=fixture(t)
 const vote=()=>assess(readings,sources,measurements,rubric)
 readings[0].preferred=['A','B']
 assert.equal(vote().majority,'split')
 for(const r of readings)r.preferred=[]
 assert.equal(vote().majority,'none')
 for(const r of readings)r.preferred=['A','C']
 assert.equal(vote().majority,'tie')
 readings[0].order=readings[1].order
 assert.throws(vote,/Unbalanced/)
 assert.throws(()=>verifyOrder(readings.map(r=>r.order)),/Unbalanced/)
})

test('readings cannot score a missing result, repeat votes, mix sources or exceed the scale',t=>{
 const {readings,sources,measurements}=fixture(t)
 const reject=(change,metrics=measurements)=>{
   const rows=structuredClone(readings)
   change(rows)
   assert.throws(()=>assess(rows,sources,metrics,rubric))
 }
 reject(()=>{},{...measurements,A:{delivered:0}})
 reject(r=>r[0].receipt=r[2].receipt)
 reject(r=>r[1].preferred=['C','C'])
 reject(r=>r[2].assessments[0].novel=3)
 reject(r=>r[2].sources={})
 reject(r=>r[2].criteria=hash('incorrect'))
 reject(r=>r.pop())
})

test('saved model judgments and visible answers must agree with their decoded versions',t=>{
 for(const [path,fn] of [['readings/item.json',x=>x[1].preferred=['C']],
   ['blind/item-2.json',x=>x.raw+=' '],['blind/item-2.packet.json',x=>x.note='rewrite']]){
   const {root,dir}=fixture(t)
   overwrite(join(root,path),fn)
   assert.throws(()=>horizonAudit(root,dir),/disagrees|Mismatched/)
 }
})

test('focus evaluation binds two unchanged original receipts to a new treatment and discloses reuse',t=>{
 const prior=fixture(t),root=join(prior.root,'extension')
 const source=read(join(prior.root,'registered.json')),protocol=hash('amended plan')
 const next={...source.versions.C,protocol,...Object.fromEntries(
   ['build','stageCode','heartbeat','goal','personality'].map(k=>[k,hash('extra '+k)]))}
 const key={...next,case:id,input:opening},prepared=hash(key)
 const seal={protocol,criteria:hash('new rubric'),trials:{[id]:{C:prepared}},versions:{C:next},
   reuse:{root:prior.root,registration:hash(source),labels:['A','C','D']}}
 const stem=join(root,'C',id)
 save(join(root,'registered.json'),seal)
 save(join(root,'matched',id+'.json'),opening)
 save(stem+'.input.json',key)
 save(stem+'.started.json',{at,prepared,registration:hash(seal)})
 const body={...run,case:id,arm:'C',prepared}
 save(stem+'.json',{...body,digest:hash(body)})
 const added=openTriplet(root,id)
 assert.deepEqual(added.sources,{A:prior.sources.A,B:prior.sources.C,C:hash(body)})
 const result=horizonAudit(root,join(root,'out'),{judged:false})
 assert.equal(result.reference,hash(source))
 assert.deepEqual(result.labels,['A','C','D'])
 overwrite(join(root,'matched',id+'.json'),x=>x.web++)
 assert.throws(()=>openTriplet(root,id),/Unmatched/)
})

test('offline owner export keeps answers and removes model preferences and study metadata',t=>{
 const {root,dir}=fixture(t)
 const report=horizonAudit(root,dir)
 const group=pageData(root,report)
 const {owner}=group
 assert.equal(owner.windows.length,1)
 assert.equal(owner.windows[0].choices[0].answers[0].content,'do not spend')
 assert.doesNotMatch(JSON.stringify(owner),/DO_NOT_SEND|majority|preferred|criteria|assessment|budget|sources|ownerRefs/)
 const malicious='</script><img src=x onerror=window.UNSAFE=1>'
 owner.windows[0].choices[0].answers[0].content=malicious
 const page=renderHorizon([group],true)
 assert.ok(!page.includes(malicious))
 assert.equal(page.match(/<\/script>/g).length,1)
 assert.ok(!page.includes(report.digest))
 assert.ok(renderHorizon([group]).includes(report.digest))
 assert.throws(()=>renderHorizon([group,group]),/Mismatched/)
 assert.throws(()=>pageData(root,{...report,digest:'replaced'}),/Wrong report/)
})

test('voluntary personal feedback stays separate, and an unanswered question remains unknown',t=>{
 const {root,dir}=fixture(t)
 const report=horizonAudit(root,dir)
 const {owner}=pageData(root,report)
 const first=owner.windows[0]
 const pick={id,packet:first.packet,choice:first.choices[1].id,already:false}
 const decode=()=>interpretChoices(root,report,{registration:report.registration,picks:[pick]})
 assert.equal(decode().answers[0].preferred,orders[0][1])
 pick.choice='none'
 assert.throws(decode,/Unexpected novelty/)
 pick.already=null
 assert.equal(decode().answers[0].preferred,'none')
 pick.choice=null
 assert.deepEqual(decode().answers[0],{id,kind:'portfolio',preferred:null,already:null})
 pick.packet=hash('different')
 assert.throws(decode,/Invalid personal/)
 assert.deepEqual(report,horizonAudit(root,dir))
})

test('deadline diagnostics project only redacted completed answers and stay out of the personal ballot',()=>{
  const redact=s=>s.replaceAll('NEVER_EXPORT','redacted')
  const row=structuredClone(run),t=row.studies[0]
  t.final.title='NEVER_EXPORT in '+citation.ref
  t.final.content='NEVER_EXPORT in person@example.org'
  t.final.finding='NEVER_EXPORT'
  t.stages.push({job:t.id,source:'vision',ref:citation.ref,
    vision:{test:'NEVER_EXPORT',unknown:'DO_NOT_SEND'}})
  row.studies.push({...t,status:'ready',final:{...t.final,title:'DO_NOT_SEND'}})
  assert.throws(()=>diagnosticAnswers(row))
  const answers=diagnosticAnswers(row,redact)
  assert.equal(answers.length,1)
  assert.equal(answers[0].vision.test,'redacted')
  assert.doesNotMatch(JSON.stringify(answers),/NEVER_EXPORT|DO_NOT_SEND|person@|w_123456/)
  const groups=[{report:{},owner:{registration:'example',windows:[]}}]
  assert.doesNotMatch(renderHorizon(groups,true,[{after:{answers}}]),/redacted in/)
  assert.match(renderHorizon(groups,false,[{after:{answers}}]),/redacted in/)
})

test('deadline checks must share a build and cannot replace, omit or repeat an earlier case',()=>{
  const batch=(id,build='v1')=>({
    seal:{protocol:id,versions:{C:{protocol:id,build}},trials:{[id]:{}}},
    rows:[{id}]
  })
  const one=batch('old'),two=batch('other')
  assert.deepEqual(joinDiagnostics([one,two]),[{id:'old',batch:1},{id:'other',batch:2}])
  assert.throws(()=>joinDiagnostics([one,one]),/Repeated/)
  assert.throws(()=>joinDiagnostics([one,batch('other','v2')]),/revision/)
  assert.throws(()=>joinDiagnostics([{...one,rows:[]}]),/incomplete/)
})
