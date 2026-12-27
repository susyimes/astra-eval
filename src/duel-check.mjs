import {join} from 'node:path'
import {ensure,hash,read,runPath,asScenario} from './core.mjs'
import {verifiedDuel,sourceForDuel} from './duel.mjs'
import {versionSummary} from './version-view.mjs'
import {deliveryAt} from './delivery.mjs'

// A candidate-only rerun has no new direct answers. Revalidate the original
// ballots and compare every candidate attempt at most once. Keep different
// baseline builds apart, even if they shared a model and a clock.
const config=m=>hash([m.build,m.turns,m.deadlineMs,m.variant])
const asStudy=s=>({manifest:s.manifest,stats:{rows:s.cases.map(c=>({id:c.id,astra:s.results[c.id]}))}})

export function duelCoverage(target,entries) {
  const candidate=hash(target.manifest),seen=new Set(),scenarios=new Set()
  const bySource=new Map()
  ensure(entries.length,'Provide at least one comparison')
  for(const {source,tally} of entries) {
    ensure(tally.candidate===candidate&&tally.baseline===hash(source.manifest),'Different duel sources')
    const key=config(source.manifest)
    if(!bySource.has(key))bySource.set(key,[])
    bySource.get(key).push({source,tally})
  }
  const summaries=Array.from(bySource,([configuration,group])=>{
    const comparisons=group.map(x=>x.tally)
    const sources=group.map(x=>asStudy(x.source))
    const s=versionSummary([asStudy(target)],sources,comparisons)
    ensure(s&&s.graded===s.paired,'Inconsistent comparison, repeated case or missing reviews')
    const rows=group.flatMap(({source,tally})=>tally.results.map(v=>{
      const c=target.cases.find(x=>x.id===v.id),k=c&&hash(asScenario(c))
      ensure(c&&!seen.has(v.id)&&!scenarios.has(k),'Duplicate or unrelated question')
      seen.add(v.id)
      scenarios.add(k)
      const astra=target.results[v.id],direct=source.results[v.id]
      const paired=astra.ok&&direct.ok
      ensure(paired?v.votes.length===2&&v.votes[0].first!==v.votes[1].first:!v.votes.length,
        'Expected two reversed reviews per paired delivery')
      const serious=side=>paired&&v.votes.every(x=>x[side].error!=null)
      return {id:v.id,astra,direct,priorError:serious('baseline'),currentError:serious('candidate')}
    }))
    const seconds=target.manifest.deadlineMs/2000
    const half=deliveryAt(rows,seconds)
    const ids=filter=>rows.filter(filter).map(r=>r.id)
    return {configuration,questions:rows.map(x=>x.id),counts:s,
      halfway:{seconds,baseline:half.direct,candidate:half.astra},
      bothFlagged:{baseline:ids(r=>r.priorError),candidate:ids(r=>r.currentError),
        added:ids(r=>!r.priorError&&r.currentError)},
      unpaired:ids(r=>!r.astra.ok||!r.direct.ok)}
  })
  const missing=target.cases.filter(c=>!seen.has(c.id)).map(c=>c.id)
  return {candidate,comparisons:entries.length,complete:!missing.length,planned:target.cases.length,
    accounted:seen.size,missing,summaries,receipts:hash(entries.map(x=>x.tally))}
}

export function checkDuels(dir,names) {
  const target=sourceForDuel(dir)
  return duelCoverage(target,names.map(id=>{
    const folder=runPath(id)
    const {baseline}=read(join(folder,'duel.json'))
    return {source:sourceForDuel(runPath(baseline)),tally:verifiedDuel(folder)}
  }))
}
