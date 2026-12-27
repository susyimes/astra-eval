import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { loadCases, save, read, hash } from '../src/core.mjs'
import { issuePacket, checkedKey } from '../src/blind.mjs'
import { amend, guidanceFor } from '../src/guidance.mjs'
import { runTrials } from '../src/runner.mjs'
import { slices, panelSection } from '../src/slices.mjs'
import { issuePanel, scorePanel } from '../src/panel.mjs'
import { evaluate } from '../src/stats.mjs'

const split='2028-01-01T08:00:00.000Z',to='2028-01-01T10:00:00.000Z'
const temp=t=>{
  const dir=mkdtempSync(join(tmpdir(),'astra-cohort-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return dir
}
function fixture(t) {
  const dir=temp(t),dbPath=join(dir,'fixture.sqlite')
  const db=new DatabaseSync(dbPath)
  db.exec('CREATE TABLE agenda_cycle_checks(portfolio,run_id,at,body);CREATE TABLE dynamic_patrol_runs(portfolio,run_id,at,body);'+
    'CREATE TABLE dynamic_research_runs(portfolio,id,updated_at,body)')
  const check=db.prepare("INSERT INTO agenda_cycle_checks VALUES('personal',?,?,?)")
  const patrol=db.prepare("INSERT INTO dynamic_patrol_runs VALUES('personal',?,?,?)")
  const res=db.prepare("INSERT INTO dynamic_research_runs VALUES('personal',?,?,?)")
  try {
    const at=n=>new Date(Date.parse(split)+60000*n).toISOString()
    for (const [n,origin] of [[-120,'scheduled'],[0,'scheduled'],[10,'manual'],[120,'scheduled']]) {
      const id='private-id-'+n
      check.run(id,at(n),JSON.stringify({origin,status:'ran',private:'raw-private-check'}))
      patrol.run(id,at(n-10),JSON.stringify({at:at(n-10),kernel:'raw-private-engine',trace:['raw-private-trace'],deepResearchId:'deep-'+n,
        decision:{headline:'raw-headline-'+n,summary:'codex https://example.invalid/secret C:\\private\\client user@example.com',notify:true}}))
      if(n===0) res.run('deep-0',at(n-1),JSON.stringify({status:'finished',triggeredByCycleId:id,finishedAt:at(n-1),
        output:{decision:{supersedesPatrol:true,headline:'effective decision',summary:'公开说明'}}}))
    }
  } finally { db.close() }
  return {dir,dbPath}
}
test('same-length panel has a masked local packet, late and manual entries excluded, revision applied',t=>{
  const {dir,dbPath}=fixture(t)
  const {n}=issuePanel(dir,{dbPath,split,to,seed:'fixture'})
  assert.equal(n,2)
  const p=read(join(dir,'packet.json'))
  const text=JSON.stringify(p)
  assert.doesNotMatch(text,/raw-private|private-id-|example\.invalid|user@example|codex|notify|raw-headline-0|private\\/)
  assert.match(text,/effective decision/)
  const files=['first','second'].map((id,i)=>{
    const f=join(dir,id+'.json')
    save(f,{packetId:p.packetId,rows:p.questions.map(x=>({key:x.key,role:x.headline==='effective decision'?'choice':'monitor',
      bridge:false,falsifiable:false,note:'有依据的选择 '+i}))})
    return f
  })
  const result=scorePanel(dir,files)
  assert.equal(result.earlier.shared.monitor,1)
  assert.equal(result.current.shared.choice,1)
  assert.throws(()=>scorePanel(dir,[files[0],files[0]]),/Duplicated/)
  const bad=join(dir,'bad.json')
  save(bad,{packetId:p.packetId,rows:[{key:'F001'},{key:'F001'}]})
  assert.throws(()=>scorePanel(dir,[files[0],bad]),/Missing/)
  assert.throws(()=>panelSection({current:{window:{from:to,to}}},result),/windows/)
})
async function trial(t) {
  const dir=temp(t)
  const cases=loadCases('studio').slice(0,2)
  const manifest={caseHash:hash(cases),cases,inputs:Object.fromEntries(cases.map(c=>[c.id,c.id]))}
  await runTrials(dir,manifest,(c,arm)=>({
    inputs:c.id,ok:arm==='direct'||c===cases[1],seconds:c===cases[1]?200:400,
    decision:{kind:'quiet',headline:'等待回执',summary:'不用追加制作',notify:false},
    issue:arm==='astra'&&c===cases[0]?'timeout':undefined,operations:['read'],review:'ok'
  }),{log:()=>{}})
  return {dir,cases,manifest}
}
test('guidance is revision-bound; it can correct a rubric but cannot rewrite a question or any evidence',async t=>{
  const {dir,cases,manifest}=await trial(t)
  const revised=structuredClone(cases)
  revised[1].rubric.change='说明强弱而非仅数次数'
  const wrong=structuredClone(revised)
  wrong.forEach(x=>x.question='换一个意思？')
  assert.throws(()=>amend(dir,wrong,'不合法'),/Only rubric/)
  const old=hash(read(join(dir,'manifest.json')))
  const packet=join(dir,'before.json')
  issuePacket(dir,'before',packet,{singles:true})
  amend(dir,revised,'校正强度')
  assert.throws(()=>checkedKey(dir,'before'),/guidance changed/)
  const after=join(dir,'after.json')
  issuePacket(dir,'after',after,{singles:true})
  assert.equal(read(after).groups[0].questions[0].rubric.change,revised[1].rubric.change)
  assert.equal(checkedKey(dir,'after').key.length,1)
  assert.equal(hash(read(join(dir,'manifest.json'))),old)
  assert.throws(()=>guidanceFor(manifest,{manifest:'wrong',reason:'断言',rubrics:{}}))
})
test('diagnostic categories include failed answers and reject omissions and duplicates',async t=>{
  const {dir,cases}=await trial(t)
  const data=evaluate(dir),ids=cases.map(c=>c.id)
  const [s]=slices(data,[{name:'all',ids}])
  assert.equal(s.astra.answered,1);assert.equal(s.astra.timeout,1);assert.equal(s.direct.answered,2)
  assert.throws(()=>slices(data,[{ids:[ids[0]]}]))
  assert.throws(()=>slices(data,[{ids:[ids[0],ids[0]]}]))
})

test('masked earlier decisions ignore revisions only updated after the earlier cutoff',t=>{
  const {dir,dbPath}=fixture(t)
  const db=new DatabaseSync(dbPath)
  try {
    const revised={status:'finished',triggeredByCycleId:'private-id--120',finishedAt:'2028-01-01T05:59:00.000Z',
      output:{decision:{supersedesPatrol:true,headline:'later-only',summary:'late'}}}
    db.prepare("INSERT INTO dynamic_research_runs VALUES ('personal','deep--120',?,?)").run(split,JSON.stringify(revised))
  } finally {db.close()}
  issuePanel(dir,{dbPath,split,to,seed:'check'})
  const q=read(join(dir,'packet.json')).questions
  assert(!q.some(x=>x.headline==='later-only'))
  assert(q.some(x=>x.headline==='raw-headline--120'))
})

test('diagnostics inherit an amended rubric, never alter an original answer or question',async t=>{
  const {dir,cases,manifest}=await trial(t)
  const {inheritGuidance,currentGuidance}=await import('../src/guidance.mjs')
  const child=temp(t)
  const variant={...manifest,parent:hash(manifest),variant:'max-turns-3'}
  save(join(child,'manifest.json'),variant)
  const revised=structuredClone(cases)
  revised[1].rubric.change='保留真实约束并改变试验'
  amend(dir,revised,'澄清约束')
  assert.equal(inheritGuidance(dir,child).count,1)
  assert.equal(inheritGuidance(dir,child).count,0)
  assert.deepEqual(guidanceFor(variant,currentGuidance(child)),revised)
  assert.deepEqual(read(join(child,'manifest.json')),variant)
  assert.throws(()=>inheritGuidance(child,dir),/Wrong study/)
})
