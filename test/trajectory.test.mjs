import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { strict as assert } from 'node:assert'
import test from 'node:test'
import { read,save } from '../src/core.mjs'
import { issueTrajectory,matchPath,scoreTrajectory } from '../src/trajectory.mjs'

const from='2031-01-01T00:00:00.000Z',to='2031-01-01T01:00:00.000Z'
const at=minute=>'2031-01-01T00:'+String(minute).padStart(2,'0')+':00.000Z'
const events=[
  {event:'model',at:at(0)},
  {event:'rethink',at:at(2),detail:'独立机会 · 原件'},
  {event:'inquiry',at:at(3),detail:'低成本验证',ref:'i'},
  {event:'quiet',at:at(4),detail:'证据不足',ref:'q'}
]
const materials=[
  {ref:'r',at:at(2),title:'独立机会',voice:'独立观察提出的待证机会，尚非主张。关联线索须回读。',content:'已查看 https://example.org/path 但缺少复现'},
  {ref:'i',at:at(3),title:'低成本验证',voice:'Astra 提出的研究问题，尚未验证',content:'试一次'},
  {ref:'q',at:at(4),title:'证据不足',voice:'Astra 的提议，尚未经本人确认',content:'暂缓'},
  {ref:'older',at:at(1),title:'旧题结论',voice:'Astra 的提议，尚未经本人确认',content:'OLD-ADVICE'},
  {ref:'raw',at:at(1),title:'独立机会',voice:'本人原话',content:'PRIVATE'}
]

test('a continuation, ambiguity, missing material and out-of-order events never get filled by a related proposal',()=>{
  const hit=matchPath(events,materials)
  assert.equal(hit.quiet.text,'暂缓')
  assert.doesNotMatch(hit.rethink.text,/example.org/)
  assert.equal(matchPath(events,materials.filter(x=>x.ref!=='q')),null)
  assert.equal(matchPath(events,[...materials,materials[0]]),null)
  assert.equal(matchPath([...events,events[1]],materials),null)
  assert.equal(matchPath(events.map(x=>x.event==='quiet'?{...x,at:at(1)}:x),materials),null)
})

test('private path packet excludes other portfolios, decision runs, non-shadow and missing rows, preserves disagreement',t=>{
  const dir=mkdtempSync(join(tmpdir(),'astro-path-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const dbPath=join(dir,'ledger.db')
  const db=new DatabaseSync(dbPath)
  try{
    db.exec('CREATE TABLE astra_jobs(portfolio,id,body); CREATE TABLE astra_log(portfolio,job,at,body); CREATE TABLE astra_material(portfolio,job,ref,body)')
    for (const [job,portfolio,mode] of [['resolved','personal','shadow'],['old','personal','shadow'],
      ['foreign','other','shadow'],['regular','personal','real'],['other','personal','shadow'],['sent','personal','shadow']]) {
      db.prepare('INSERT INTO astra_jobs VALUES (?,?,?)').run(portfolio,job,JSON.stringify({mode}))
      const es=job==='old'?[events[0],events[3]]:job==='sent'?[...events,{event:'decision',at:at(20)}]:events
      for(const row of es)db.prepare('INSERT INTO astra_log VALUES (?,?,?,?)').run(portfolio,job,row.at,JSON.stringify(row))
      for(const row of materials)db.prepare('INSERT INTO astra_material VALUES (?,?,?,?)').run(portfolio,job,row.ref,
        JSON.stringify(job==='other'&&row.ref==='q'?{...row,at:to}:row))
    }
  } finally {db.close()}
  const {packetId,...counts}=issueTrajectory(dir,{dbPath,from,to})
  assert.deepEqual(counts,{withModel:4,withRethink:3,linked:1,unresolved:2})
  const packet=read(join(dir,'packet.json'))
  assert.doesNotMatch(JSON.stringify(packet),/PRIVATE|OLD-ADVICE|example.org|resolved|personal|foreign/)
  const item={key:'T1',scope:'outside',route:'kept',rationale:'thin',test:'lost',value:'hold',note:'保留议题但没有对照物'}
  const file=i=>join(dir,i+'.json')
  for (const [i,r] of [item,{...item,test:'kept',note:'原结论保留检验'}, {...item,value:'bogus'}].entries())
    save(file(i),{packetId,rows:[r]})
  const score=scoreTrajectory(dir,[file(0),file(1)])
  assert.equal(score.outside.test.mixed,1)
  assert.equal(score.consensus.route.kept,1)
  assert.throws(()=>scoreTrajectory(dir,[file(0),file(0)]),/Duplicated/)
  assert.throws(()=>scoreTrajectory(dir,[file(0),file(2)]),/invalid/)
  assert.doesNotMatch(JSON.stringify(score),/保留议题|https|原结论/)
})


test('the report forbids using the correct packet with the wrong window or personalised story',async()=>{
  const {trajectorySection}=await import('../src/trajectory-view.mjs')
  const field={current:{window:{from,to}},independent:{withModel:1}}
  const stats={scope:{outside:1},route:{switched:1,kept:0,narrowed:0,mixed:0,unknown:0},test:{kept:0},value:{brief:0,hold:1,mixed:0,unknown:0}}
  const study={packetId:'sealed',from,to,counts:{linked:1,unresolved:0,withModel:1,withRethink:1},readers:[{},{}],
    consensus:stats,outside:stats,codes:[{key:'T1',scope:'outside',route:'switched',rationale:'thin'}]}
  assert.throws(()=>trajectorySection(field,{...study,to:from}),/ledger window/)
  assert.throws(()=>trajectorySection(field,study,{examples:[{key:'T1'}],packetId:'other'}),/another packet/)
  const html=trajectorySection(field,study,{examples:[{key:'T1',title:'<bad>',text:'safe'}],packetId:'sealed'})
  assert.match(html,/1 项没有充分交代/)
  assert.doesNotMatch(html,/undefined|NaN|<bad>/)
})
