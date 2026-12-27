import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {hash,read,save} from '../src/core.mjs'
import {evidenceAudit,loadEvidence} from '../src/evidence.mjs'
import {strategyAudit,loadStrategy} from '../src/strategy.mjs'
import {strategySection} from '../src/strategy-view.mjs'

const cutoff='2030-02-21T08:00:00+08:00'
const secret='private-titles-and-ids'
function fixture(t,mutate=()=>{}){
  const dir=mkdtempSync(join(tmpdir(),'astra-example-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const sides=[join(dir,'original'),join(dir,'candidate')]
  const ids=['equal','stopped']
  for(const id of ids)for(const [version,output] of sides.entries()){
    const input={at:cutoff,hash:hash(id),visible:200,calls:7,daily:15,used:1,patrolTurns:3,seconds:300,windowSeconds:600,kernel:'test'}
    const receipt={input,signature:hash({version})}
    const observation={ref:secret,source:'observation',author:'user',at:'2030-02-14T00:00:00Z',seen:cutoff,title:secret}
    const other={...observation,ref:'other',author:'machine',at:cutoff}
    const undated={ref:'receipt',source:'work',author:'machine',seen:cutoff}
    const web={ref:'website',source:'web',at:cutoff}
    const study={id:'s1',role:'inquiry',calls:2,cap:3,status:'complete',reads:[observation,observation,other,undated,web],
      final:{source:'quiet',content:secret,refs:[secret,'receipt','website']},cited:[observation,undated,web]}
    const extra={...study,id:'s2',role:'new',reads:[observation,{ref:'unknown'}],cited:[observation],
      final:{source:'decision',refs:[secret]}}
    if(id==='stopped'&&version){
      for(const s of [study,extra]){
        s.status='ready';s.interruption='timeout';delete s.final;delete s.cited
        s.stages=[{source:'draft',ref:'raw',job:s.id},{source:'review',job:s===study?s.id:'unrelated',refs:['raw']}]
      }
    }
    const trial={...receipt,case:id,name:id+'-D',group:'D',lead:secret,question:secret,current:'s1',session:{status:'allocated'},
      started:cutoff,completed:cutoff,spent:5,total:6,wall:70,patrol:{turns:1},
      allocation:{grants:[{study:'s1',calls:3},{study:'new',calls:3}]},offered:[['inquiry',3],['new',3]],studies:[study,extra]}
    mutate(trial,version,id)
    save(join(output,id+'.input.json'),receipt)
    save(join(output,id+'-D.json'),trial)
  }
  strategyAudit(dir,...sides,ids)
  const strategy=loadStrategy(dir)
  return {dir,sides,ids,strategy,run:(days,order=ids)=>evidenceAudit(dir,...sides,order,days)}
}

test('the evidence window uses event time, deduplicates within each case and excludes unmatched answers',t=>{
  const {dir,strategy,run}=fixture(t)
  assert.equal(loadEvidence(dir,strategy),undefined)
  const stats=run()
  assert.equal(stats.cases,2)
  assert.equal(stats.paired,1)
  for(const x of [stats.prior,stats.candidate]){
    assert.deepEqual(x.reads.all,{total:3,dated:2,within:1})
    assert.deepEqual(x.cited.all,{total:2,dated:1,within:0})
    assert.equal(x.reads.owner.within,0)
    assert.equal(x.reads.other.within,1)
    assert.equal(x.reads.unidentified.total,1)
    assert.equal(x.reads.work.dated,0)
  }
  assert.equal(stats.candidate.unfinished,2)
  assert.equal(stats.candidate.drafted,2)
  assert.equal(stats.candidate.reviewed,1)
  assert.deepEqual(loadEvidence(dir,strategy),stats)
  assert.deepEqual(run(),stats)
  const page=strategySection(strategy,[],[],stats)
  assert.match(page,/近 7 天/)
  assert.match(page,/1 项能对应到复核意见/)
  assert.ok(!page.includes(secret)&&!JSON.stringify(read(join(dir,'evidence.json'))).includes(secret))
  assert.throws(()=>run(3),/Frozen/)
})
test('no paired conclusions cannot masquerade as zero recent references',t=>{
  const {strategy,run}=fixture(t,(r,v,id)=>{
    if(!v&&id==='equal')for(const s of r.studies){s.status='ready';delete s.final}
  })
  const panel=strategySection(strategy,[],[],run(2))
  assert.match(panel,/没有可配对的记录/)
  assert.ok(!panel.includes('近 2 天'))
})
test('reordered cases, changed attempts, mixed seals and impossible counts fail closed',t=>{
  const {strategy,run,ids,sides,dir}=fixture(t)
  assert.throws(()=>run(0))
  assert.throws(()=>run(1.5))
  assert.throws(()=>run(7,ids.toReversed()),/does not match/)
  assert.throws(()=>run(7,[ids[0],ids[0]]),/same cases/)
  run(8)
  const file=join(dir,'evidence.json')
  const {digest,...body}=read(file)
  assert.equal(body.rows[0].prior.cited.owner.within,1)
  assert.throws(()=>loadEvidence(dir,{...strategy,judging:'changed'}),/changed/)
  body.rows[0].prior.reads.owner.within=90
  writeFileSync(file,JSON.stringify({...body,digest}))
  assert.throws(()=>loadEvidence(dir,strategy),/changed/)
  writeFileSync(file,JSON.stringify({...body,digest:hash(body)}))
  assert.throws(()=>loadEvidence(dir,strategy),/Invalid evidence counts/)
  const trial=join(sides[1],ids[0]+'-D.json')
  writeFileSync(trial,JSON.stringify({...read(trial),wall:300}))
  assert.throws(()=>run(8),/does not match/)
})
test('a future, impossible or conflicting timestamp and a fabricated citation are rejected',t=>{
  for(const edit of [
    s=>s.reads.push({ref:'later',source:'work',at:'2030-02-21T00:00:00.001Z'}),
    s=>s.reads.push({ref:'bad',source:'work',at:'2029-02-29T00:00:00Z'}),
    s=>s.reads.push({ref:secret,source:'observation',at:cutoff}),
    s=>s.cited.push({ref:'not in final',source:'work'}),
    s=>delete s.reads
  ]){
    const {run}=fixture(t,(r,v,id)=>{if(id==='equal'&&!v)edit(r.studies[0])})
    assert.throws(()=>run())
  }
})
