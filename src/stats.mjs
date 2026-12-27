import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { arms, attemptFile, ensure, groupCases, hash, loadRun, read, resultFor } from './core.mjs'
import { axes, checkedKey, decode } from './blind.mjs'

const mean = xs => xs.length ? xs.reduce((t,x)=>t+x,0)/xs.length : null
const count = (xs,fn) => xs.filter(fn).length
export function percentile(xs,p) {
  if (!xs.length) return null
  const s=[...xs].sort((a,b)=>a-b)
  return s[Math.max(0,Math.ceil(p*s.length)-1)]
}
export function median(xs) {
  if (!xs.length) return null
  const s=[...xs].sort((a,b)=>a-b), m=Math.floor(s.length/2)
  return s.length%2?s[m]:(s[m-1]+s[m])/2
}
function outcome(picks) {
  if (!picks.length) return 'unrated'
  if (picks.length===1) return 'single'
  return picks.find(p=>count(picks,x=>x===p)>picks.length/2) ?? 'mixed'
}
function tally(picks) {
  return Object.fromEntries([...arms,'tie','neither','mixed','single','unrated'].map(k=>[k,count(picks,x=>x===k)]))
}
export function readReviews(dir) {
  const folder=join(dir,'reviews')
  if (!existsSync(folder)) return []
  const rows=readdirSync(folder).filter(f=>f.endsWith('.json')).sort().map(f=>{
    const r=read(join(folder,f))
    ensure(r.digest===hash(r.verdict) && r.tag+'.json'===f,'Edited review')
    const k=checkedKey(dir,r.tag)
    return {reviewer:r.reviewer, tag:r.tag, revision:k.revision??1, digest:r.digest, ...decode(r.verdict,k)}
  })
  ensure(new Set(rows.map(x=>x.digest)).size===rows.length,'Duplicated review material')
  // V1 did not specify the timestamp of a receipt. Preserve its original scores
  // and only supersede them on an explicit protocol correction after a fresh review.
  const path=join(dir,'corrections.json')
  if (!existsSync(path)) return rows
  const correction=read(path)
  ensure(correction.reason && Array.isArray(correction.replacements),'Missing review correction reason')
  const removed=new Set()
  for(const item of correction.replacements) {
    const old=rows.find(x=>x.tag===item.before)
    const fresh=rows.find(x=>x.tag===item.after)
    ensure(old && fresh && old.digest===item.oldDigest && fresh.digest===item.newDigest &&
      old.revision===1 && fresh.revision===2 && old.reviewer===fresh.reviewer &&
      old.items.every(x=>fresh.items.some(y=>y.id===x.id)),'Invalid review correction')
    removed.add(old.tag)
  }
  return rows.filter(x=>!removed.has(x.tag))
}
function byArm(fn) { return Object.fromEntries(arms.map(a=>[a,fn(a)])) }
function availability(results,arm) {
  const returned=results.filter(r=>r[arm]?.ok)
  const failed=results.filter(r=>r[arm]&&!r[arm].ok)
  const seconds=returned.map(r=>r[arm].seconds).filter(Number.isFinite)
  return {n:results.length,returned:returned.length,failed:failed.length,
    missing:results.length-returned.length-failed.length,
    issues:failed.map(r=>({id:r.id,issue:r[arm].issue})),
    seconds:{n:seconds.length,p50:median(seconds),p95:percentile(seconds,.95)},
    turns:mean(returned.map(r=>r[arm].turns).filter(Number.isFinite)),
    tools:count(returned,r=>r[arm].operations?.length>0),
    notify:count(returned,r=>r[arm].decision.notify),
    visibleLength:mean(returned.map(r=>Array.from(r[arm].decision.headline+r[arm].decision.summary).length))}
}
function readerStats(items,contrasts) {
  return {n:items.length,picks:tally(items.map(x=>x.pick)),
    firstWins:count(items,x=>x.pick===x.first),secondWins:count(items,x=>arms.includes(x.pick)&&x.pick!==x.first),
    contrasts:contrasts.length,
    ...byArm(arm=>({
      axes:axes.map((_,i)=>mean(items.map(x=>x[arm].scores[i]))),
      critical:count(items,x=>x[arm].error!==null),
      response:mean(contrasts.map(x=>x[arm]))
    }))}
}
export function summarise(cases,attempts,reviews) {
  const index=new Map(cases.map(c=>[c.id,c]))
  ensure(attempts.length===cases.length && new Set(attempts.map(a=>a.id)).size===cases.length &&
    attempts.every(a=>index.has(a.id)),'Attempt rows do not match cases')
  const grouped=groupCases(cases)
  const ratings=new Map()
  const fingerprints=new Set()
  for (const review of reviews) {
    const fingerprint=hash(review.items.map(x=>[x.id,x.pick,x.astra,x.direct,x.why]).sort(([a],[b])=>a.localeCompare(b)))
    ensure(!fingerprints.has(fingerprint),'Duplicated review material')
    fingerprints.add(fingerprint)
  }
  const reviewers=[]
  for (const [reviewer,entries] of Map.groupBy(reviews,x=>x.reviewer)) {
    const items=entries.flatMap(x=>x.items)
    ensure(new Set(items.map(i=>i.id)).size===items.length,'Reviewer scored the same item twice')
    const contrasts=entries.flatMap(x=>x.contrasts)
    for(const item of items) {
      ensure(index.has(item.id) && arms.every(a=>attempts.find(t=>t.id===item.id)[a]?.ok),'Review of invalid item')
      ratings.set(item.id,[...(ratings.get(item.id)||[]),{reviewer,...item}])
    }
    reviewers.push({reviewer,...readerStats(items,contrasts)})
  }
  const rows=attempts.map(r=>{
    const votes=ratings.get(r.id)||[]
    return {...r,votes,pick:outcome(votes.map(v=>v.pick))}
  })
  const groups=grouped.map(cs=>{
    const ids=cs.map(c=>c.id).sort()
    const members=rows.filter(r=>ids.includes(r.id))
    const contrasts=reviews.flatMap(r=>r.contrasts.filter(x=>hash(x.ids)===hash(ids)).map(x=>({...x,reviewer:r.reviewer})))
    const covered=members.every(m=>m.votes.length>=2)
    const score=covered ? mean(members.map(m=>mean(m.votes.map(v=>v.pick==='astra'?1:v.pick==='direct'?-1:0)))) : null
    return {ids,complete:members.every(m=>m.astra?.ok && m.direct?.ok),covered,score,contrasts,
      pick:score===null?'unrated':score>0?'astra':score<0?'direct':'tie'}
  })
  const scored=rows.filter(r=>r.votes.length>=2)
  const paired=rows.filter(r=>arms.every(a=>r[a]?.ok))
  const agreement=[]
  for (let i=0;i<reviewers.length;i++) for (const b of reviewers.slice(i+1)) {
    const a=reviewers[i]
    const overlaps=rows.map(r=>[a,b].map(x=>r.votes.find(v=>v.reviewer===x.reviewer))).filter(p=>p.every(Boolean))
    const reversed=overlaps.filter(([x,y])=>x.first!==y.first)
    const agree=p=>count(p,([x,y])=>x.pick===y.pick)
    agreement.push({a:a.reviewer,b:b.reviewer,n:overlaps.length,same:agree(overlaps),reversed:reversed.length,sameReversed:agree(reversed)})
  }
  const quality=byArm(a=>({
    axes:axes.map((_,i)=>mean(scored.map(r=>mean(r.votes.map(v=>v[a].scores[i]))))),
    seriousAny:count(scored,r=>r.votes.some(v=>v[a].error!==null)),
    seriousBoth:count(scored,r=>r.votes.filter(v=>v[a].error!==null).length>=2),
    contrast:mean(groups.filter(g=>g.contrasts.length>=2).map(g=>mean(g.contrasts.map(r=>r[a]))))
  }))
  return {n:rows.length,paired:paired.length,scored:scored.length,groupCount:groups.length,
    groupCovered:count(groups,g=>g.covered),groupTally:tally(groups.map(g=>g.pick)),
    comparedPairs:count(groups,g=>g.contrasts.length>=2),
    completeGroups:count(groups,g=>g.complete),
    unanimous:count(scored,r=>new Set(r.votes.map(v=>v.pick)).size===1),
    voteTally:tally(rows.map(r=>r.pick)),availability:byArm(arm=>availability(rows,arm)),
    pairedTimeDelta:median(paired.flatMap(r=>Number.isFinite(r.astra.seconds)&&Number.isFinite(r.direct.seconds)?
      [r.astra.seconds-r.direct.seconds]:[])),
    reviewers,agreement,quality,rows,groups}
}
export function evaluate(dir) {
  const m=loadRun(dir)
  const attempts=m.cases.map(c=>({
    id:c.id, ...byArm(a=>resultFor(dir,m,c,a)),
    started:byArm(a=>existsSync(attemptFile(dir,c.id,a)+'.started'))
  }))
  return {manifest:m,stats:summarise(m.cases,attempts,readReviews(dir))}
}
