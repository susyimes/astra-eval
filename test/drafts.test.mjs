import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {draftSummary,draftNote,draftPanel} from '../src/drafts.mjs'
import {hash,loadCases,runPath,save} from '../src/core.mjs'
import {reportOptions} from '../src/report-config.mjs'
import {makeDuel,scoreDuel} from '../src/duel.mjs'
import {reportPage} from '../src/report.mjs'
import {versionSummary} from '../src/version-view.mjs'
import {summarise} from '../src/stats.mjs'
import {answer} from '../src/answer-view.mjs'

test('first draft, chosen review, completed review and final answer remain separate',()=>{
  const rows=[
    {astra:{turns:2,draft:{turn:2,mode:'self',ms:10000},ok:true}},
    {astra:{turns:4,draft:{turn:2,mode:'optional',ms:20000},review:'ok',ok:true}},
    {astra:{turns:4,draft:{turn:3,mode:'optional',ms:30000},review:'failed',ok:false,issue:'timeout',provisional:true}},
    {astra:{turns:3,review:'ok',ok:true}}, {}, {direct:{ok:true}}
  ]
  assert.deepEqual(draftSummary(rows),{
    observed:3,medianTurn:2,medianSeconds:20,modes:{self:1,optional:2,required:0,auto:0},
    reviewCompleted:1,provisional:1,finalized:2,laterTurn:1
  })
  assert.match(draftPanel(rows),/最终有效交卷 2 题/)
  assert.match(answer(rows[2].astra,'astra'),/不计交卷/)
  assert.match(draftNote(rows[0].astra),/自行核验/)
  assert.equal(draftPanel(rows.slice(3)),'')
  assert.equal(draftSummary(rows.slice(3)),undefined)
  assert.throws(()=>draftNote({turns:2,draft:{turn:3,ms:30,mode:'self'}}),/Invalid/)
  assert.throws(()=>draftNote({draft:{turn:1,ms:50,mode:'<img>'}}),/Invalid/)
})
test('report recipes accept only named, distinct comparison sources',t=>{
  const dir=mkdtempSync(join(tmpdir(),'astra-reference-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  save(join(dir,'report-config.json'),{references:['past']})
  assert.deepEqual(reportOptions(dir).references,[runPath('past')])
  assert.deepEqual(reportOptions(dir,{references:'a,b'}).references,[runPath('a'),runPath('b')])
  assert.throws(()=>reportOptions(dir,{references:'../other'}),/Invalid/)
  assert.throws(()=>reportOptions(dir,{references:'a,a'}),/Bad report/)
})
test('references must back a visible verified comparison and stay out of live case counts',()=>{
  const cases=loadCases('novel').slice(0,2)
  const source=name=>{
    const manifest={cases,caseHash:hash(cases),turns:6,deadlineMs:480000,
      inputs:Object.fromEntries(cases.map(c=>[c.id,{goal:'same'}])),
      build:{kernel:'codex',modelRequested:'test',astraCommit:name,buildHash:name}}
    const results=Object.fromEntries(cases.map(c=>[c.id,{issue:'timeout',ok:false}]))
    const stats=summarise(cases,cases.map(c=>({id:c.id,astra:results[c.id],direct:results[c.id]})),[])
    return {name,manifest,stats,cases,results,context:[]}
  }
  const a=source('old'),b=source('current')
  const comparison=scoreDuel(makeDuel(a,b,[cases[0].pair]),[])
  const plan={studies:[b],baselines:[a],comparisons:[comparison],feedback:{blind:{},actual:{},outcomes:{}}}
  assert.throws(()=>reportPage({...plan,comparisons:[]}),/verified baseline/)
  assert.throws(()=>reportPage({...plan,baselines:[b]}),/Repeated/)
  const page=reportPage(plan)
  assert.equal(page.match(/class="case"/g).length,2)
  assert.match(page,/old · 复现实验编号/)
  assert.match(page,/双方都没交 2 道/)
  assert.match(page,/无共同交卷/)
  assert.match(page,/没有可用于判断优劣的成对答卷/)
  assert.equal(versionSummary([b],[a],[comparison]).graded,0)
  assert.equal(versionSummary([b],[a],[comparison,comparison]),undefined)
  assert.equal(versionSummary([b],[],[comparison]),undefined)
  const ok=(seconds,notify,cards)=>({ok:true,seconds,cards,decision:{notify,headline:'调整',summary:'先验证'}})
  a.stats.rows[0].astra=ok(220,true,2)
  b.stats.rows[0].astra=ok(155,false,1)
  b.stats.rows[1].astra=ok(90,false,4)
  const tally=structuredClone(comparison)
  tally.results[0].pick='tie'
  tally.results[0].votes=[{},{}]
  const v=versionSummary([b],[a],[tally])
  assert.deepEqual([v.baseline,v.candidate,v.paired,v.graded,v.preferences.tie],[1,2,1,1,1])
  assert.deepEqual(v.notify,{baseline:1,candidate:0})
  assert.deepEqual(v.proposals,{n:1,baseline:2,candidate:1})
  assert.equal(v.deltaSeconds,-65)
})
