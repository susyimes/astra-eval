// Scoring for three matched prompt variants. Raw answers, source excerpts,
// mappings and the free-text assessments stay in the private run directory.
import {join} from 'node:path'
import {existsSync} from 'node:fs'
import {hash,read,ensure,name,freeze,timestamp} from './core.mjs'

export const arms=['A','B','C']
export const axes=['novel','fit','direction','evidence','attention']
const uint=v=>Number.isSafeInteger(v)&&v>=0
const duration=v=>Number.isFinite(v)&&v>=0
const signature=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)
const same=(a,b)=>hash(a)===hash(b)
const permutation=(x,want)=>Array.isArray(x)&&same(x.toSorted(),want.toSorted())
const sum=(xs,fn)=>xs.reduce((n,x)=>n+Number(fn(x)),0)
export const delivered=t=>t.status==='complete'&&['quiet','decision'].includes(t.final?.source)

export function checkOpening(input,key,arm,id,seal) {
  ensure(arms.includes(arm)&&key.case===name(id)&&key.arm===arm&&same(key.input,input)&&
    hash(key)===seal.trials[id][arm]&&key.protocol===seal.protocol,'Mismatched episode receipt')
  const {case:caseName,input:sample,...version}=key
  ensure(same(version,seal.versions[arm]),'The build or stage prompts changed')
  ensure(['portfolio','discovery'].includes(input.kind)&&input.episode===id&&
    [input.menu,input.archive,input.policy,input.evidence,input.authority,input.offer].every(signature),
    'Missing frozen inputs')
  const {profile}=input
  ensure(timestamp(input.asOf)===input.asOf&&profile.kernel==='codex'&&
    profile.profile===hash([profile.model,profile.effort,profile.cli])&&key.profile===hash(profile)&&
    [key.build,key.stageCode,key.goal,key.personality,key.heartbeat,key.code,key.protocol].every(signature),
    'Invalid model configuration or build')

  const {limit,balance,grant}=input
  ensure([limit.calls,limit.daily,limit.seconds,limit.window,balance.used,balance.dayLeft,input.web,input.visible].every(uint)&&
    limit.calls>1&&limit.seconds>0&&limit.window>=limit.seconds&&balance.dayLimit===limit.daily&&
    balance.dayLeft+balance.used===limit.daily&&balance.dayLeft>=limit.calls&&input.visible>=input.web,
    'Inconsistent opening balance')
  ensure(input.kind==='portfolio'?grant==null:grant&&uint(grant.calls)&&grant.calls>0&&grant.calls<limit.calls,
    'Wrong experimental condition')
}

export function auditAttempt(row,input) {
  const {limit,kind}=input
  const fixed=kind==='discovery'
  const grants=row.plan?.grants??[]
  const status=row.session.status
  const runs=row.studies
  ensure(['allocated','idle','failed','stale'].includes(status)&&Array.isArray(runs)&&Array.isArray(grants)&&
    (status==='allocated')===!!grants.length,'Inconsistent strategy allocation')
  ensure(Array.isArray(row.notes)&&typeof row.timeout==='boolean','Missing study outcome')
  ensure(timestamp(row.started)<=timestamp(row.completed)&&duration(row.wall)&&duration(row.session.allocated),
    'Invalid duration')
  ensure(grants.every(g=>typeof g.study==='string'&&g.study&&uint(g.calls)&&g.calls>0&&uint(g.outsideCalls??0)&&
    (!g.outsideCalls||(g.study==='new'&&g.outsideCalls+2<=g.calls)))&&
    new Set(grants.map(g=>g.study)).size===grants.length&&sum(grants,g=>g.calls)<limit.calls,
    'Incorrect grant ceiling')
  if(fixed){
    ensure(grants.length===1&&grants[0].study==='new'&&row.session.model==='controlled-grant'&&
      ['calls','review','outsideCalls'].every(k=>grants[0][k]===input.grant[k]),'Controlled grant changed')
  }else if(status==='allocated'||status==='idle'){
    ensure(row.session.model===input.profile.model,'Wrong or forced allocator in autonomous study')
  }
  ensure(runs.length<=grants.length&&new Set(runs.map(t=>t.id)).size===runs.length,'Study duplicated or has no grant')
  for(const [index,t] of runs.entries()){
    const g=grants[index]
    const role=g.study==='new'?'new':g.study.startsWith('w_')?'lead':'resume'
    ensure(t.cap===g.calls&&uint(t.calls)&&t.calls<=t.cap&&duration(t.seconds)&&t.role===role&&
      (role!=='resume'||t.id===g.study)&&Boolean(g.review)===t.review&&
      (g.outsideCalls??0)===t.outside,'Study diverged from recorded grant')
    if(t.model)ensure(t.model===input.profile.model,'Unexpected model in study')
    ensure(typeof t.id==='string'&&t.id&&Array.isArray(t.versions)&&Array.isArray(t.cited)&&Array.isArray(t.reads)&&Array.isArray(t.stages)&&Array.isArray(t.activity),
      'Missing provenance')
    ensure(t.delivered===delivered(t)&&(!t.delivered||(t.final.job===t.id&&!t.interruption&&t.calls>0)),
      'Interrupted or misattributed decision cannot count as delivery')
    ensure(same(t.cited.map(x=>x.ref),t.final?.refs??[])&&
      t.cited.every(c=>t.versions.some(x=>x.ref===c.ref&&x.source===c.source&&typeof x.stored==='boolean'&&
        (!x.stored||signature(x.hash)))),'Citation mismatch')
    if(t.delivered)ensure(t.final.title&&t.final.content&&timestamp(t.final.seen)===input.asOf,
      'Missing or stale conclusion')
    for(const x of [...t.reads,...t.cited]){
      ensure(x.ref&&(!x.at||timestamp(x.at)<=input.asOf)&&(!x.seen||timestamp(x.seen)<=input.asOf),
        'Study used an unavailable version')
    }
  }
  ensure(row.used===1+sum(runs,t=>t.calls)&&row.used<=limit.calls&&row.models===row.used-Number(fixed),
    'Usage does not match individual calls')
  const published=runs.filter(delivered),novel=runs.filter(t=>t.role==='new')
  const versions=new Map(published.flatMap(t=>t.cited.map(x=>[x.ref,x])))
  const count=source=>[...versions.values()].filter(x=>x.source===source).length
  const owner=[...versions.values()].filter(x=>x.source==='observation'&&x.author==='user'&&x.at)
  const historical=owner.filter(x=>Date.parse(input.asOf)-Date.parse(x.at)>=7*86400000)
  const phase=(xs,k)=>xs.filter(t=>t.stages.some(s=>s.source===k)).length
  return {
    status,seconds:row.wall,used:row.used,calls:row.models,grants:grants.length,attempts:runs.length,
    reserved:sum(grants,g=>g.calls),newGranted:grants.some(g=>g.study==='new'),newCalls:sum(novel,t=>t.calls),
    newStarted:novel.length,newCompleted:novel.filter(delivered).length,
    newVision:phase(novel.filter(delivered),'vision'),vision:phase(published,'vision'),
    newLeads:phase(novel,'lead'),newInquiry:phase(novel,'inquiry'),newDraft:phase(novel,'draft'),
    allocatedOutside:sum(grants,g=>g.outsideCalls??0),
    rethink:runs.filter(t=>t.activity.includes('rethink')).length,
    outsideObserved:novel.some(t=>t.outside>0&&t.activity.includes('rethink')),
    outsideReads:sum(novel.filter(t=>t.outside>0),t=>t.activity.filter(e=>e==='rethink-read').length),
    outsideSurveys:sum(novel.filter(t=>t.outside>0),t=>t.activity.filter(e=>e==='rethink-survey').length),
    invalid:runs.filter(t=>t.activity.includes('invalid')).length,
    interrupted:runs.filter(t=>!!t.interruption).length,windowTimeout:row.timeout,
    handedOver:phase(runs,'handover')+row.notes.length,
    delivered:published.length,quiet:published.filter(t=>t.final.source==='quiet').length,
    deferredAtChoice:published.filter(t=>t.role==='new'&&t.final.source==='quiet'&&
      t.activity.lastIndexOf('inquiry')>t.activity.lastIndexOf('model')&&t.activity.includes('model')).length,
    reviewed:phase(runs,'review'),timeout:runs.filter(t=>t.interruption==='timeout').length,
    pending:runs.filter(t=>!delivered(t)&&!t.interruption&&t.status==='waiting').length,
    drafted:phase(runs,'draft'),unfinishedDraft:phase(runs.filter(t=>!delivered(t)),'draft'),
    sourceCounts:{versions:versions.size,web:count('web'),work:count('work'),owner:owner.length,older:historical.length}
  }
}

export function openTriplet(root,id) {
  const seal=read(join(root,'registered.json'))
  const input=read(join(root,'matched',name(id)+'.json'))
  const bodies={},sources={},measurements={}
  // Judge positions use the same internal keys in both experiments. An
  // extension reuses two concrete prior answers, never a new run or estimate.
  if(seal.reuse){
    const {root:previous,registration,labels}=seal.reuse
    const base=read(join(previous,'registered.json'))
    ensure(!base.reuse&&hash(base)===registration&&same(labels,['A','C','D'])&&
      same(Object.keys(seal.versions),['C'])&&same(Object.keys(seal.trials).sort(),Object.keys(base.trials).sort())&&
      signature(seal.criteria)&&seal.criteria!==base.criteria,'Invalid reference experiment')
    const other=openTriplet(previous,id)
    ensure(same(input,other.input),'Unmatched reference snapshot')
    const versions=[base.versions.A,base.versions.C,seal.versions.C]
    for(const field of ['build','heartbeat','personality','stageCode','goal'])
      ensure(new Set(versions.map(v=>v[field])).size===3,'Invalid focus contrast')
    for(const field of ['profile','code'])
      ensure(new Set(versions.map(v=>v[field])).size===1,'Drift in comparison environment')
    for(const [key,original] of [['A','A'],['B','C']]){
      bodies[key]=other.bodies[original]
      measurements[key]=other.measurements[original]
      sources[key]=other.sources[original]
    }
  }else{
    const {A,B,C}=seal.versions
    ensure(signature(seal.criteria)&&same(Object.keys(seal.versions).toSorted(),arms)&&
    new Set(arms.map(k=>seal.versions[k].build)).size===3&&new Set(arms.map(k=>seal.versions[k].code)).size===1&&
    A.goal!==B.goal&&B.goal===C.goal&&A.personality!==B.personality&&B.personality===C.personality&&
    A.stageCode===B.stageCode&&B.stageCode!==C.stageCode&&A.profile===B.profile&&B.profile===C.profile&&
    A.heartbeat===B.heartbeat&&B.heartbeat!==C.heartbeat,'Invalid treatment boundaries')
  }
  for(const arm of seal.reuse?['C']:arms) {
    const f=join(root,arm,id)
    const key=read(f+'.input.json')
    checkOpening(input,key,arm,id,seal)
    const stamp=read(f+'.started.json')
    const {digest,...r}=read(f+'.json')
    ensure(digest===hash(r)&&r.case===id&&r.arm===arm&&stamp.at===r.started&&stamp.prepared===r.prepared&&
      stamp.registration===hash(seal)&&r.prepared===hash(key),'Changed trial output or start receipt')
    measurements[arm]=auditAttempt(r,input)
    bodies[arm]=r
    sources[arm]=digest
  }
  return {input,bodies,sources,measurements}
}

export function assess(readings,sources,measurements,rubric) {
  ensure(Array.isArray(readings)&&readings.length===3,'Three independent positions required')
  const seen=new Set()
  const votes=readings.map((r,i)=>{
    ensure(r.pass===i+1&&permutation(r.order,arms)&&r.criteria===rubric&&same(r.sources,sources)&&
      signature(r.receipt)&&!seen.has(r.receipt),'Inconsistent reading')
    seen.add(r.receipt)
    ensure(Array.isArray(r.preferred)&&r.preferred.every(x=>arms.includes(x))&&
      r.preferred.length===new Set(r.preferred).size,'Invalid preference')
    ensure(Array.isArray(r.assessments)&&permutation(r.assessments.map(t=>t.arm),arms),'Missing assessment')
    const grades=Object.fromEntries(r.assessments.map(t=>{
      ensure(axes.every(k=>uint(t[k])&&t[k]<=2)&&typeof t.critical==='boolean'&&
        [t.basis,t.caution,r.why].every(x=>typeof x==='string'&&x.trim()),'Invalid rating')
      if(!measurements[t.arm].delivered)ensure(axes.every(k=>t[k]===0)&&!r.preferred.includes(t.arm),
        'No strategic delivery to evaluate')
      return [t.arm,Object.fromEntries([...axes,'critical'].map(k=>[k,t[k]]))]
    }))
    return {order:r.order,preferred:r.preferred,grades}
  })
  for(const i of [0,1,2])ensure(permutation(votes.map(v=>v.order[i]),arms),'Unbalanced judge order')
  const unique=votes.map(v=>v.preferred.length===1?v.preferred[0]:v.preferred.length?'tie':'none')
  // A tied reading cannot be turned into a unique preference for either side.
  const majority=arms.find(k=>unique.filter(x=>x===k).length>=2)??(unique.every(x=>x===unique[0])?unique[0]:'split')
  const median=x=>x.toSorted((a,b)=>a-b)[1]
  const summary=Object.fromEntries(arms.map(k=>[k,{
    ...Object.fromEntries(axes.map(d=>[d,median(votes.map(v=>v.grades[k][d]))])),
    critical:sum(votes,v=>v.grades[k].critical)
  }]))
  return {majority,summary,votes}
}

// Re-check the registered order and saved choices before aggregation. Keep
// model opinions separate from exposure, publication and owner acceptance.
export function summarize(rows) {
 const buckets={}
 for(const kind of ['portfolio','discovery']){
  const cases=rows.filter(r=>r.kind===kind)
  if(!cases.length)continue
  const byArm={}
  for(const k of arms){
    const ms=cases.map(c=>c.metrics[k])
    const n=key=>sum(ms,v=>v[key])
    const rated=cases.filter(c=>c.rating)
    byArm[k]={
      grants:n('grants'),attempted:n('attempts'),calls:n('calls'),delivered:n('delivered'),
      completed:ms.filter(m=>m.delivered>0).length,quiet:n('quiet'),deferredAtChoice:n('deferredAtChoice'),timeout:n('timeout'),
      started:n('newStarted'),...(kind==='portfolio'?{newGrants:n('newGranted')}:{given:ms.length}),
      newDelivery:n('newCompleted'),newVision:n('newVision'),vision:n('vision'),
      rethink:n('rethink'),outsideObserved:n('outsideObserved'),
      outsideReads:n('outsideReads'),outsideSurveys:n('outsideSurveys'),
      invalid:n('invalid'),interrupted:n('interrupted'),windowTimeout:n('windowTimeout'),
      unfinishedDraft:n('unfinishedDraft'),pending:n('pending'),drafted:n('drafted'),
      allocationFailures:ms.filter(m=>m.status==='failed'||m.status==='stale').length,
      billedNew:n('newCalls'),reservedOutside:n('allocatedOutside'),lead:n('newLeads'),
      handovers:n('handedOver'),draft:n('newDraft'),reviewed:n('reviewed'),
      old:sum(ms,m=>m.sourceCounts.older),owner:sum(ms,m=>m.sourceCounts.owner),
      first:rated.filter(c=>c.rating.majority===k).length,
      concerns:rated.filter(c=>c.rating.summary[k].critical>0).length,
      strong:Object.fromEntries(axes.map(d=>[d,rated.filter(c=>c.rating.summary[k][d]===2).length]))
    }
  }
  buckets[kind]={cases:cases.length,judged:cases.filter(c=>c.rating).length,byArm,
    mixed:cases.filter(c=>c.rating&&!arms.includes(c.rating.majority)).length}
 }
 return buckets
}

// A detached summary cannot replace the three raw responses. Check the exact
// visible labels and decoded votes against their saved packets before reporting.
export function verifyOriginals(root,id,seal,input,sources,readings){
 const key=read(join(root,'identity',name(id)+'.json'))
 ensure(key.seal===hash(seal)&&key.rubric===seal.criteria&&same(key.sources,sources)&&
   same(key.order,readings.map(r=>r.order)),'Mismatched identity key')
 for(const r of readings){
   const stem=join(root,'blind',id+'-'+r.pass)
   const packet=read(stem+'.packet.json'),saved=read(stem+'.json')
   ensure(saved.cli===input.profile.cli&&saved.model===input.profile.model&&
     hash(saved)===r.receipt&&hash(packet)===saved.packet,'Mismatched model, response, or packet')
   const v=JSON.parse(saved.raw),labels=packet.alternatives.map(t=>t.id)
   ensure(labels.length===3&&new Set(labels).size===3&&labels.every(t=>!arms.includes(t)),
     'Invalid blind labels')
   const arm=id=>r.order[labels.indexOf(id)]
   const decoded=v.assessments.map(({id,...a})=>({arm:arm(id),...a}))
   ensure(same(decoded,r.assessments)&&same(v.preferred.map(arm),r.preferred)&&v.why===r.why,
     'Reading disagrees with the original response')
 }
}

export function horizonAudit(root,dir,{judged=true}={}) {
 const seal=read(join(root,'registered.json'))
 const ids=Object.keys(seal.trials)
 ensure(ids.length>0,'No trials registered')
 const inputs=new Set()
 const rows=ids.map(id=>{
    const {input,sources,measurements}=openTriplet(root,id)
    const identity=hash([input.archive,input.asOf,input.kind,input.grant])
    ensure(!inputs.has(identity),'Duplicate experiment')
    inputs.add(identity)
    let rating,judges
    if(judged){
      const path=join(root,'readings',name(id)+'.json')
      ensure(existsSync(path),'Missing blind reviews for '+id)
      const data=read(path)
      judges=hash(data)
      rating=assess(data,sources,measurements,seal.criteria)
      verifyOriginals(root,id,seal,input,sources,data)
    }
    return {id,kind:input.kind,at:input.asOf,conditions:hash(input),archive:input.archive,sources,
      cap:input.grant?.calls??input.limit.calls,perStudy:input.limit.seconds,
      web:input.web,visible:input.visible,metrics:measurements,...(judged?{rating,judges}:{})}
 })
 const report={registration:hash(seal),labels:seal.reuse?.labels??arms,
   ...(seal.reuse?{reference:seal.reuse.registration}:{}),uniqueArchives:new Set(rows.map(r=>r.archive)).size,rows,summary:summarize(rows)}
 const frozen={...report,digest:hash(report)}
 freeze(join(dir,judged?'horizon.json':'horizon-attempts.json'),frozen)
 return frozen
}
