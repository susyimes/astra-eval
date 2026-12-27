import {existsSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {ensure,freeze,hash,name,read} from './core.mjs'

const sides=['prior','candidate']
const validDigest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)
const digest=x=>hash(Buffer.from(JSON.stringify(x)))
const count=n=>Number.isSafeInteger(n)&&n>=0

// The fully enabled arm compares two implementations. Other arms answer
// different questions about allocation authority or availability of leads.
function attempt(dir,id) {
  const receipt=read(join(dir,id+'.input.json')), r=read(join(dir,id+'-D.json'))
  const m=receipt.input
  ensure(validDigest(receipt.signature)&&validDigest(m.hash)&&r.signature===receipt.signature&&
    hash(m)===hash(r.input)&&r.case===id&&r.group==='D'&&r.name===id+'-D'&&
    Number.isFinite(Date.parse(r.completed))&&Date.parse(r.completed)>=Date.parse(r.started)&&
    typeof r.lead==='string'&&r.lead.trim()&&typeof r.question==='string'&&r.question.trim(),
    'Incomplete strategic trial or source mismatch')
  ensure([m.calls,m.daily,m.used,m.patrolTurns,m.visible,r.spent,r.total].every(count)&&
    r.spent<=m.calls&&r.spent+m.used<=m.daily&&count(r.patrol?.turns??0)&&
    (r.patrol.turns??0)<=m.patrolTurns&&r.total===r.spent+(r.patrol.turns??0),
    'Strategic budget mismatch')
  const trials=r.studies
  ensure(Array.isArray(trials)&&trials.every(t=>count(t.calls)&&count(t.cap)&&t.calls<=t.cap&&
    ['inquiry','opportunity','new'].includes(t.role))&&
    trials.reduce((n,t)=>n+t.calls,Number(!!r.session))===r.spent,
    'Study call ledger mismatch')
  const grants=r.allocation?.grants??[]
  ensure(Array.isArray(grants)&&grants.every(g=>count(g.calls)&&g.calls>0)&&
    grants.reduce((n,g)=>n+g.calls,Number(!!r.session))<=Math.min(m.calls,m.daily-m.used)&&
    trials.length<=grants.length,'Grant ceiling exceeded')
  const role=g=>g.study==='new'?'new':g.study===r.current?'inquiry':
    /^w_[a-f0-9]{32}$/.test(g.study)?'opportunity':'other'
  const offers=grants.map(g=>[role(g),g.calls])
  ensure(hash(offers)===hash(r.offered??[])&&new Set(grants.map(role)).size===grants.length&&
    new Set(trials.map(t=>t.role)).size===trials.length&&trials.every(t=>
      offers.some(([key,cap])=>key===t.role&&t.cap<=cap)),'Study does not match its grant')
  ensure(!grants.length||r.session?.status==='allocated','Missing independent grant receipt')
  const done=t=>t.status==='complete'&&['quiet','decision'].includes(t.final?.source)
  const reviewed=t=>t.stages?.some(x=>x.source==='review'&&x.job===t.id)
  const handovers=trials.flatMap(t=>t.stages??[]).filter(x=>x.source==='handover')
  const measurements={
    calls:r.spent,patrol:r.patrol.turns??0,patrolDelivered:!!r.patrol.decision&&!r.patrol.provisional,
    seconds:r.wall,grants:grants.length,reserveReview:grants.filter(g=>g.review===true).length,
    attempts:trials.length,delivered:trials.filter(done).length,reviewed:trials.filter(reviewed).length,
    waiting:trials.filter(t=>t.status==='waiting'&&t.final?.source==='plan').length,
    timedOut:trials.filter(t=>t.interruption==='timeout').length,
    opportunity:trials.filter(t=>t.role==='opportunity').length,
    opportunityDelivered:trials.filter(t=>t.role==='opportunity'&&done(t)).length,
    studyNotes:handovers.length,allocatorNotes:r.handovers?.length??null
  }
  ensure(Number.isFinite(r.wall)&&r.wall>=0&&(r.handovers==null||Array.isArray(r.handovers)),'Missing strategy timing')
  return {r,measurements}
}

function rate(pass,expected) {
  ensure(hash(pass.sources)===hash(expected)&&validDigest(pass.receipt)&&validDigest(pass.criteria)&&
    Array.isArray(pass.order)&&hash(pass.order.toSorted())===hash(sides.toSorted())&&
    Array.isArray(pass.assessments)&&pass.assessments.length===2&&
    Array.isArray(pass.preferred)&&pass.preferred.every(s=>sides.includes(s))&&
    new Set(pass.preferred).size===pass.preferred.length,'Mismatched strategy rating')
  const verdict=pass.preferred.length===2?'tie':pass.preferred[0]??'unknown'
  const scores={}
  for(const side of sides) {
    const a=pass.assessments.find(i=>i.group===side)
    ensure(a&&['answered','partial','different','absent'].includes(a.original)&&
      [a.value,a.evidence,a.owner].every(x=>count(x)&&x<=2),'Invalid strategy rating')
    scores[side]={original:a.original,value:a.value,evidence:a.evidence,owner:a.owner}
  }
  return {verdict,...scores}
}

export function compareStrategy(baseline,candidate,ids,ratings=[]) {
  ensure(ids.length&&ids.length===new Set(ids).size,'Use distinct strategic cases')
  ensure(!ratings.length||ratings.length===ids.length*2,'Expected two readings for every case')
  const configs=new Set(),scenarios=new Set()
  const rows=ids.map(id=>{
    name(id)
    const a=attempt(baseline,id),b=attempt(candidate,id)
    const m=a.r.input
    ensure(hash(m)===hash(b.r.input)&&a.r.lead===b.r.lead&&a.r.question===b.r.question,
      'Different budget, observation window or strategic question')
    configs.add(hash([a.r.signature,b.r.signature,m.kernel,m.calls,m.patrolTurns,m.seconds,m.windowSeconds]))
    scenarios.add(hash([m.hash,a.r.lead,a.r.question]))
    const sources={prior:digest(a.r),candidate:digest(b.r)}
    ensure(sources.prior!==sources.candidate,'Cannot compare the same attempt with itself')
    const votes=ratings.filter(x=>x.case===id).sort((l,r)=>l.pass-r.pass)
    const reviews=votes.map(v=>rate(v,sources))
    if(ratings.length) {
      const [x,y]=votes
      ensure(votes.length===2&&x.pass===1&&y.pass===2&&x.criteria===y.criteria&&x.receipt!==y.receipt&&
        hash(x.order)===hash(y.order.toReversed()),'Need independent reversed strategy readings')
    }
    return {sources,observations:m.visible,cap:m.calls,prior:a.measurements,candidate:b.measurements,reviews}
  })
  ensure(configs.size===1&&scenarios.size===ids.length&&new Set(ratings.map(r=>r.criteria)).size<=1,
    'Repeated scenario or mixed runs and rubrics')
  const body={rows,source:hash([...configs]),judging:ratings.length?hash(ratings):null}
  return {...body,digest:hash(body)}
}

export function strategyAudit(dir,prior,candidate,ids,files=[]) {
  const ratings=files.flatMap(path=>readFileSync(path,'utf8').replace(/^\uFEFF/,'').trim().split(/\r?\n/).map(line=>{
    const rows=JSON.parse(line)
    ensure(Array.isArray(rows)&&rows.length===2,'Invalid decoded strategy readings')
    return rows
  }).flat())
  const result=compareStrategy(prior,candidate,ids,ratings)
  freeze(join(dir,'strategy.json'),result)
  return {cases:result.rows.length,judged:ratings.length/2,digest:result.digest}
}

export function loadStrategy(dir) {
  const path=join(dir,'strategy.json')
  if(!existsSync(path))return
  const {digest:seal,...body}=read(path)
  ensure(hash(body)===seal,'Changed strategic comparison')
  return body
}
