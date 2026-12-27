import {existsSync} from 'node:fs'
import {join} from 'node:path'
import {ensure,freeze,hash,name,read,timestamp} from './core.mjs'
import {loadStrategy} from './strategy.mjs'

const sides=['prior','candidate']
const kinds=['owner','other','work']
const period=days=>{
  ensure(Number.isSafeInteger(days)&&days>=1&&days<=36500,'Use whole days between 1 and 36500')
  return days*86400000
}
const completed=t=>t.status==='complete'&&['decision','quiet'].includes(t.final?.source)
const counter=()=>({total:0,dated:0,within:0})
const blank=()=>Object.fromEntries([...kinds,'unidentified'].map(k=>[k,counter()]))
const count=n=>Number.isSafeInteger(n)&&n>=0

// Count one version per stage and scenario. A repeated reference is not a
// second observation. Neither the prompt clock nor ingestion can date an event.
function measures(studies,at,span){
  const entries=new Map()
  const keys={reads:new Set(),cited:new Set()}
  for(const t of studies){
    ensure(Array.isArray(t.reads)&&Array.isArray(t.cited??[])&&Array.isArray(t.final?.refs??[]),'Missing evidence log')
    const refs=(t.cited??[]).map(x=>x.ref)
    ensure(hash(refs.toSorted())===hash((t.final.refs??[]).toSorted()),'Citation log differs from the delivery')
    for(const field of Object.keys(keys))for(const r of t[field]??[]){
      ensure(typeof r.ref==='string'&&r.ref.length>0,'Missing version identifier')
      const when=r.at==null?null:Date.parse(timestamp(r.at))
      ensure(when===null||when<=at,'Evidence event after the historical cutoff')
      const source=r.source??null,author=r.author??null
      ensure((source===null||typeof source==='string')&&(author===null||typeof author==='string'),'Invalid source metadata')
      const stored=entries.get(r.ref)
      ensure(!stored||stored.source===source&&stored.author===author&&stored.when===when,'One version has conflicting metadata')
      entries.set(r.ref,{source,author,when})
      keys[field].add(r.ref)
    }
  }
  const byStage={}
  for(const [stage,refs] of Object.entries(keys)){
    const stats=blank()
    for(const ref of refs){
      const {source,author,when}=entries.get(ref)
      const group=!source?'unidentified':source==='work'?'work':source==='observation'?(author==='user'?'owner':'other'):null
      if(group===null)continue
      const bucket=stats[group]
      bucket.total++
      if(when!==null){
        bucket.dated++
        if(at-when<span)bucket.within++
      }
    }
    byStage[stage]=stats
  }
  return byStage
}

function extract(dir,id,record,span){
  const r=read(join(dir,id+'-D.json')),input=read(join(dir,id+'.input.json'))
  ensure(hash(Buffer.from(JSON.stringify(r)))===record.source&&r.case===id&&r.group==='D'&&
    r.signature===input.signature&&hash(r.input)===hash(input.input),'Evidence does not match the frozen comparison')
  const complete=r.studies.filter(completed)
  ensure(complete.length===record.delivered,'Delivery count changed')
  const timeout=r.studies.filter(t=>!completed(t)&&t.interruption==='timeout')
  const pending=timeout.map(t=>{
    const own=(t.stages??[]).filter(x=>t.id&&x.job===t.id)
    const drafts=new Set(own.filter(x=>x.source==='draft'&&typeof x.ref==='string'&&x.ref).map(x=>x.ref))
    const review=own.some(x=>x.source==='review'&&Array.isArray(x.refs)&&drafts.has(x.refs[0]))
    return {draft:drafts.size>0,review}
  })
  return {delivered:complete.length,unfinished:pending.length,drafted:pending.filter(x=>x.draft).length,
    reviewed:pending.filter(x=>x.review).length,...measures(complete,Date.parse(timestamp(r.input.at)),span)}
}

export function summarizeEvidence(data) {
  const paired=data.rows.filter(row=>sides.every(k=>row[k].delivered>0))
  const sample=(rows,side,stage,selected=kinds)=>{
    const out=counter()
    for(const row of rows)for(const key of selected)for(const k of Object.keys(out))out[k]+=row[side][stage][key][k]
    return out
  }
  const bySide=Object.fromEntries(sides.map(side=>{
    const totals=Object.fromEntries(['unfinished','drafted','reviewed'].map(k=>[k,data.rows.reduce((n,row)=>n+row[side][k],0)]))
    const stages=Object.fromEntries(['reads','cited'].map(stage=>[stage,{
      all:sample(paired,side,stage),
      ...Object.fromEntries([...kinds,'unidentified'].map(k=>[k,sample(paired,side,stage,[k])]))
    }]))
    return [side,{...totals,...stages}]
  }))
  return {cases:data.rows.length,paired:paired.length,days:data.days,...bySide}
}

export function evidenceAudit(dir,baseline,candidate,ids,days=7){
  const source=loadStrategy(dir),span=period(days)
  ensure(source&&source.rows.length===ids.length&&new Set(ids).size===ids.length,'Use the same cases as strategy in the original order')
  const rows=source.rows.map((r,i)=>Object.fromEntries(sides.map((k,j)=>[k,
    extract(j?candidate:baseline,name(ids[i]),{source:r.sources[k],delivered:r[k].delivered},span)])))
  const body={basis:hash(source),days,rows}
  freeze(join(dir,'evidence.json'),{...body,digest:hash(body)})
  return summarizeEvidence(body)
}

export function loadEvidence(dir,strategy){
  const file=join(dir,'evidence.json')
  if(!existsSync(file))return
  const {digest,...body}=read(file)
  ensure(strategy&&hash(strategy)===body.basis&&hash(body)===digest&&body.rows.length===strategy.rows.length,
    'Evidence summary or strategic inputs changed')
  period(body.days)
  for(const [i,r] of body.rows.entries())for(const side of sides){
    const x=r[side],m=strategy.rows[i][side]
    ensure(x.delivered===m.delivered&&[x.reviewed,x.drafted,x.unfinished].every(count)&&
      x.reviewed<=x.drafted&&x.drafted<=x.unfinished&&x.unfinished<=m.timedOut,'Invalid timeout counts')
    for(const stage of ['reads','cited'])for(const k of [...kinds,'unidentified']){
      const c=x[stage][k]
      ensure([c.total,c.dated,c.within].every(count)&&c.within<=c.dated&&c.dated<=c.total&&
        (x.delivered>0||c.total===0),'Invalid evidence counts')
    }
  }
  return summarizeEvidence(body)
}
