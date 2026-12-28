// Rebuild the exact shared archive in disposable storage for adjudication.
// No live world sources, host state, agent tools or later outcomes.
import {strict as a} from 'node:assert'
import {copyFileSync,cpSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join,resolve,relative} from 'node:path'
import {pathToFileURL} from 'node:url'
import {hash,timestamp} from '../src/core.mjs'
import {fingerprint} from './horizon-protocol.mjs'

export async function loadCorpus(cfg,c,input){
  const root=resolve(cfg.roots.A)
  const mod=n=>import(pathToFileURL(join(root,n+'.js')))
  const {AgendaStore}=await mod('host/dist/agenda-store')
  const {AstraStore}=await mod('host/dist/astra-store')
  const {ObserveWorld}=await mod('host/dist/observe-world')
  const {sourceText}=await mod('host/dist/world-document')
  const {redactSensitive}=await mod('brain/dist/kernels')
  const {coreSnapshot,restoreCore}=await mod('host/dist/corefiles')
  a.equal(fingerprint(c.snapshot),input.archive)
  const at=timestamp(c.at)
  a.equal(at,input.asOf)
  const dir=mkdtempSync(join(tmpdir(),'eval-corpus-')),file=join(dir,'state.sqlite')
  let db
  try{
    copyFileSync(c.snapshot,file)
    cpSync(join(dirname(c.snapshot),'corefiles'),join(dir,'corefiles'),{recursive:true})
    db=new AgendaStore(file,()=>at)
    db.dataDirectory=dir
    const s=new AstraStore(db,cfg.portfolio),baseRevision=coreSnapshot(db).version.revision
    const pub=restoreCore(db,{baseRevision,sourceRevision:baseRevision,requestId:'local-horizon-replay'})
    a.equal(pub.revision,input.core)
    db.run('UPDATE agenda_schedules SET next_ms=? WHERE portfolio=?',Date.parse(at)+3600000,cfg.portfolio)
    const world=await ObserveWorld.load(s,{cutoff:at,volumes:async()=>[]})
    a.ok(!world.web&&!world.search&&!world.catalog().roots.length)
    const rows=world.matches({})
    const docs=rows.filter(r=>r.source!=='core'||!['GOALS.md','HEARTBEAT.md'].some(x=>r.title===x+' · v'+pub.revision))
    a.equal(rows.length,input.visible)
    a.equal(docs.length,input.visible-2)
    const index=docs.map(r=>[r.ref,r.seen,hash(r)]).sort((a,b)=>a[0].localeCompare(b[0]))
    a.equal(hash(index),input.evidence,'Adjudication corpus changed')
    return {documents:new Map(docs.map(r=>[r.ref,r])),sourceText,redactSensitive}
  }finally{
    db?.close()
    a.ok(dirname(dir)===resolve(tmpdir())&&relative(tmpdir(),dir).startsWith('eval-corpus-'))
    rmSync(dir,{recursive:true,force:true,maxRetries:3})
  }
}
