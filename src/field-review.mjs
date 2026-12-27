import { DatabaseSync } from 'node:sqlite'
import { auditField } from './field.mjs'
import { ensure, hash, timestamp } from './core.mjs'

function getContext(dbPath,portfolio,from,to) {
  const db=new DatabaseSync(dbPath,{readOnly:true,timeout:3000})
  try {
    db.exec('PRAGMA query_only=ON; BEGIN')
    const rows=(s,...args)=>db.prepare(s).all(portfolio,...args)
    const patrols=rows(
      "SELECT p.at,p.run_id FROM agenda_cycle_checks c JOIN dynamic_patrol_runs p ON p.portfolio=c.portfolio AND p.run_id=c.run_id AND p.at<=c.at "+
      "WHERE c.portfolio=? AND c.at>=? AND c.at<? AND json_extract(c.body,'$.origin')='scheduled' AND json_extract(c.body,'$.status')='ran' ORDER BY c.at",from,to)
    const unique=[...new Map(patrols.map(r=>[r.run_id,r.at])).entries()]
    const digests=rows("SELECT json_extract(body,'$.dynamic.patrols') list FROM agenda_daily_briefs WHERE portfolio=? AND json_extract(body,'$.at')>=? AND json_extract(body,'$.at')<?",from,to)
    const included=new Set(digests.flatMap(r=>(JSON.parse(r.list||'null')||[]).map(p=>p.runId)))
    const [responses]=rows("SELECT count(*) AS n FROM agenda_brief_replies WHERE portfolio=? AND at>=? AND at<?",from,to)
    const events=rows("SELECT l.job,json_extract(l.body,'$.event') AS event,count(*) AS n FROM astra_log l JOIN astra_jobs j ON l.portfolio=j.portfolio AND l.job=j.id "+
      "WHERE l.portfolio=? AND l.at>=? AND l.at<? AND json_extract(j.body,'$.mode')='shadow' GROUP BY l.job,event",from,to)
    const jobs=Map.groupBy(events,r=>r.job)
    const profiles=Array.from(jobs.values(),x=>new Set(x.map(r=>r.event)))
    const multi=(...terms)=>profiles.filter(x=>terms.every(t=>x.has(t))).length
    return {
      times:unique.map(x=>x[1]),
      delivered:{briefs:digests.length, included:unique.filter(([id])=>included.has(id)).length,
        writtenReplies:responses.n, confirmedReads:null, helpful:null},
      independent:{withModel:multi('model'),withDraft:multi('draft'),withOpeningEvent:multi('opening'),
        withInvalid:multi('invalid'),withSearch:multi('search'),withReselectSearch:multi('rethink-search'),
        withRecall:multi('recall'),withExternalReview:multi('rethink-fetch'),withExperimentEvent:multi('experiment'),
        withQuietAndVision:multi('quiet','vision'),withRethinkAndQuiet:multi('rethink','quiet'),
        quietAndModel:multi('model','quiet'),withModelAndDecision:multi('model','decision')}
    }
  } finally { if (db.isTransaction) db.exec('ROLLBACK'); db.close() }
}
const roles=['monitor','choice','opening']
export function codeReviews(times,readings) {
  ensure(readings.length>=2 && new Set(times).size===times.length && times.length>0,'Need at least two reviews of the same distinct patrols')
  const rows=readings.map(r=>{
    ensure(Array.isArray(r) && r.length===times.length && new Set(r.map(x=>x.at)).size===times.length,'Bad timeline')
    const sorted=times.map(t=>r.find(x=>x.at===t))
    for (const x of sorted) {
      ensure(x && roles.includes(x.role) && typeof x.bridge==='boolean' && typeof x.falsifiable==='boolean','Invalid coding')
      ensure(typeof x.note==='string' && x.note.length>=4,'Explain the coding')
    }
    return sorted
  })
  ensure(new Set(rows.map(hash)).size===rows.length,'Duplicated reading material')
  const count=xs=>Object.fromEntries([...roles,'bridge','falsifiable'].map(k=>[k,xs.filter(x=>x.role===k||x[k]===true).length]))
  const unanimous=key=>times.filter((_,i)=>new Set(rows.map(x=>x[i][key])).size===1).length
  const agreed=times.map((_,i)=>Object.fromEntries(['role','bridge','falsifiable'].map(k=>[k,
    rows.every(x=>x[i][k]===rows[0][i][k]) ? rows[0][i][k] : null])))
  return {n:times.length, readers:rows.map(count), shared:count(agreed),
    agreement:{role:unanimous('role'),bridge:unanimous('bridge'),falsifiable:unanimous('falsifiable')},
    reviewHash:hash(rows),method:'只读每轮有效决策。跟进包括未提出新取舍的纠偏，取舍要求放弃可行选项，新机会要求既有任务外可检验的增长路径。跨项目要求因果或复用。可改判要求可观测条件和相应行动。'}
}
export function publicNotes(notes) {
  ensure(Array.isArray(notes),'Notes must be an array')
  return notes.map(row=>Object.fromEntries(['at','title','observed','limit','source'].map(k=>{
    ensure(typeof row[k]==='string' && row[k].trim().length && row[k].length<=2500,'Invalid note field '+k)
    return [k,row[k]]
  })))
}
export function auditWindows({dbPath,portfolio='personal',from,to,readings=[],notes=[]}) {
  from=timestamp(from);to=timestamp(to)
  const start=Date.parse(from),end=Date.parse(to)
  ensure(end>start,'Empty time window')
  const audit=(a,b)=>auditField({dbPath,portfolio,from:new Date(a).toISOString(),to:new Date(b).toISOString()})
  const current=audit(start,end)
  const {times,delivered,independent}=getContext(dbPath,portfolio,from,to)
  ensure(current.patrol.runs===times.length,'Ledger changed. Retry using a closed window.')
  return {current, earlier:audit(2*start-end,start),week:audit(end-7*86400000,end),delivered,independent,
    ratings:readings.length?codeReviews(times,readings):null, notes:publicNotes(notes)}
}
