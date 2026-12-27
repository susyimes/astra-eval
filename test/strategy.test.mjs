import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {hash,save,read} from '../src/core.mjs'
import {compareStrategy,loadStrategy,strategyAudit} from '../src/strategy.mjs'
import {strategySection} from '../src/strategy-view.mjs'

const name='item'
const hidden='PRIVATE_RECEIPT'
function fixture(t,modify=()=>{}) {
  const dir=mkdtempSync(join(tmpdir(),'astra-strategy-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const [old,now]=['old','now'].map(key=>{
    const folder=join(dir,key)
    const input={hash:hash('events'),daily:120,used:12,visible:30,calls:8,patrolTurns:6,
      seconds:100,patrolSeconds:180,windowSeconds:360,kernel:'local'}
    const r={input,signature:hash(key),group:'D',case:name,name:name+'-D',lead:hidden,question:hidden+'?',
      started:'2031-01-01T00:00:00Z',completed:'2031-01-01T00:03:00Z',wall:180,
      total:8,spent:5,session:{status:'allocated'},patrol:{turns:3,decision:{headline:hidden}},
      offered:[['opportunity',5]],allocation:{grants:[{study:'w_'+'a'.repeat(32),calls:5,review:true}]},studies:[{id:'j',calls:4,cap:5,
        role:'opportunity',stages:[{source:'review',job:'j'},{source:'draft',job:'j'}],
        status:'ready',interruption:'timeout'}]}
    if(key==='now'){
      Object.assign(r.studies[0],{status:'complete',final:{source:'quiet',content:hidden}})
      delete r.studies[0].interruption
      r.handovers=[{test:hidden}]
      modify(r)
    }
    save(join(folder,name+'.input.json'),{input,signature:r.signature})
    save(join(folder,name+'-D.json'),r)
    return folder
  })
  return {dir,old,now}
}
function reviews(sources) {
  const order=['prior','candidate']
  return [order,order.toReversed()].map((sides,i)=>({
    sources,order:sides,case:name,criteria:hash('rule'),receipt:hash('receipt'+i),pass:i+1,preferred:['candidate'],
    assessments:sides.map(group=>({group,owner:1,evidence:1,value:1,original:'partial',basis:hidden}))
  }))
}
test('sealed historical comparisons separate delivery from notes, reservations, review and timeout',t=>{
  const {dir,old,now}=fixture(t)
  const {rows}=compareStrategy(old,now,[name])
  const {prior:a,candidate:b,sources}=rows[0]
  assert.deepEqual([a.calls,a.patrol,a.reviewed,a.delivered,a.timedOut,a.allocatorNotes],[5,3,1,0,1,null])
  assert.deepEqual([b.calls,b.patrol,b.opportunityDelivered,b.allocatorNotes],[5,3,1,1])
  const votes=reviews(sources)
  const path=join(dir,'votes.jsonl')
  writeFileSync(path,JSON.stringify(votes)+'\n')
  const run=()=>strategyAudit(dir,old,now,[name],[path])
  assert.equal(run().judged,1)
  assert.equal(run().cases,1)
  const result=loadStrategy(dir)
  const page=strategySection(result,['<img>'])
  const interrupted=structuredClone(result)
  interrupted.rows[0].prior.patrolDelivered=false
  const paired=strategySection(interrupted)
  assert.match(paired,/原版巡查调用 3 次，未交卷。新版巡查调用 3 次，已交卷/)
  assert.match(paired,/预留复判/)
  assert.ok(!page.includes('<img>')&&!page.includes(hidden))
  assert.match(page,/原题单独结案/)
  assert.match(page,/两次盲评都选了新版/)
  assert.throws(()=>strategySection(result,[],[{digest:hash(0),text:hidden}]),/commentary/)
  assert.ok(!JSON.stringify(result).includes(hidden))
  const filename=join(dir,'strategy.json')
  const changed=read(filename)
  changed.rows[0].prior.calls=12
  writeFileSync(filename,JSON.stringify(changed))
  assert.throws(()=>loadStrategy(dir),/Changed/)
})
test('strategy reader rejects mismatched grants, altered evidence, pending attempts and reused ratings',t=>{
  for(const alter of [r=>r.input.used++,r=>r.lead='other',r=>r.studies[0].calls++,r=>r.spent=10,
    r=>r.group='C',r=>delete r.completed,r=>r.studies[0].role='inquiry',r=>r.studies[0].cap=7,r=>r.allocation.grants[0].calls=50]){
    const {old,now}=fixture(t,alter)
    assert.throws(()=>compareStrategy(old,now,[name]))
  }
  const {old,now}=fixture(t)
  const row=compareStrategy(old,now,[name]).rows[0]
  for(const alter of [v=>v[0].sources={...v[0].sources,prior:hash('unrelated')},
    v=>v[0].order=v[1].order,v=>v[0].assessments[0].value=3,v=>v[0].receipt=v[1].receipt,
    v=>v.pop(),v=>v[0].case='other']){
    const votes=reviews(row.sources)
    alter(votes)
    assert.throws(()=>compareStrategy(old,now,[name],votes))
  }
  assert.throws(()=>compareStrategy(old,old,[name]))
  assert.throws(()=>compareStrategy(old,now,[name,name]))
  assert.throws(()=>compareStrategy(old,now,['../item']))
})
