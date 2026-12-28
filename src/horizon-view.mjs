import {join} from 'node:path'
import {readFileSync} from 'node:fs'
import {ensure,hash,read,name} from './core.mjs'
import {arms,auditAttempt,delivered,checkOpening,openTriplet,verifyOriginals,assess,summarize} from './horizon.mjs'
import {blindText} from './horizon-blind.mjs'
import {display} from './horizon-app.mjs'

const viewCss=()=>readFileSync(new URL('./horizon.css',import.meta.url),'utf8')
const same=(x,y)=>hash(x)===hash(y)
const asText=x=>typeof x==='string'?blindText(x):undefined
const visionForReader=value=>value&&Object.fromEntries(
  ['premise','alternative','tradeoff','test','progress','change','finding'].filter(k=>typeof value[k]==='string').map(k=>[k,value[k]]))
const stamp=s=>new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',
  hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(s))

export function presentWindow(root,id){
  const {input,bodies,sources,measurements}=openTriplet(root,id)
  const seal=read(join(root,'registered.json'))
  const labels=seal.reuse?.labels??arms
  const label=k=>labels[arms.indexOf(k)]??k
  const marks=read(join(root,'readings',name(id)+'.json'))
  const rating=assess(marks,sources,measurements,seal.criteria)
  verifyOriginals(root,id,seal,input,sources,marks)
  const packets=marks.map(m=>read(join(root,'blind',id+'-'+m.pass+'.packet.json')))
  const first=packets[0]
  const alternatives=first.alternatives
  const entries=arms.map(k=>{
    const index=marks[0].order.indexOf(k),raw=bodies[k],m=measurements[k]
    const {delivered}=alternatives[index]
    const papers=Array.isArray(delivered)?delivered.map(({source,title,content,finding,revisit,vision})=>
      ({source,title,content,finding,revisit,vision:visionForReader(vision)})):[]
    ensure(m.delivered===papers.length,'Projection omits a conclusion')
    for(const [i,mark] of marks.entries()){
      ensure(same(packets[i].alternatives[mark.order.indexOf(k)].delivered,delivered),
        'Different answers shown in a rotation')
    }
    let current=0
    const studies=raw.studies.map(t=>({
      role:t.role,cap:t.cap,calls:t.calls,seconds:t.seconds,interruption:t.interruption,
      draft:t.stages.some(x=>x.source==='draft'),review:t.stages.some(x=>x.source==='review'),
      invalid:t.activity.includes('invalid'),status:t.status,answer:t.delivered?papers[current++]:null
    }))
    return {label:label(k),metrics:m,grades:rating.summary[k],reason:input.kind==='portfolio'?asText(raw.session.reason):undefined,
       error:asText(raw.session.error),studies}
  })
  const ballots=marks.map((r,i)=>({
    map:packets[i].alternatives.map(({id},j)=>[id,label(r.order[j])]),
    preferred:r.preferred.map(label),why:r.why,
    notes:r.assessments.map(t=>({label:label(t.arm),critical:t.critical,basis:t.basis,caution:t.caution}))
  }))
  const shown={id,excerptCount:first.materials.filter(m=>m.excerpt).length,referenced:first.materials.length,kind:input.kind,when:stamp(input.asOf),visible:input.visible,web:input.web,
    outside:input.grant?.outsideCalls??0,calls:input.grant?.calls??input.limit.calls,
    majority:label(rating.majority),entries,ballots}
  const blind={id,kind:input.kind,when:shown.when,packet:hash(first),choices:alternatives.map(({id,delivered})=>({
    id,answers:Array.isArray(delivered)?delivered.map(({title,source,content,finding,revisit,vision})=>
      ({title,source,content,finding,revisit,vision:visionForReader(vision)})):[]
  }))}
  return {shown,blind,sources,metrics:measurements,rating,judges:hash(marks),input}
}

export function pageData(root,report){
  const {digest,...body}=report
  const seal=read(join(root,'registered.json'))
  ensure(hash(body)===digest&&hash(seal)===report.registration&&same(report.labels,seal.reuse?.labels??arms)&&
    same(Object.keys(seal.trials),body.rows.map(x=>x.id))&&same(summarize(body.rows),body.summary),'Wrong report')
  const rows=report.rows.map(x=>{
    const r=presentWindow(root,x.id)
    ensure(same(r.sources,x.sources)&&same(r.metrics,x.metrics)&&same(r.rating,x.rating)&&
      x.judges===r.judges&&hash(r.input)===x.conditions,'Mismatched report window')
    return r
  })
  const {profile,limit}=rows[0].input
  const summary=Object.fromEntries(Object.entries(report.summary).map(([kind,b])=>[kind,{
    cases:b.cases,mixed:b.mixed,series:arms.map((k,i)=>({label:report.labels[i],...b.byArm[k]}))
  }]))
  return {
    report:{digest,registration:report.registration,reference:report.reference,model:profile.model,effort:profile.effort,limit,
      archives:report.uniqueArchives,summary,windows:rows.map(r=>r.shown)},
    owner:{registration:report.registration,windows:rows.map(r=>r.blind)}
  }
}

// A diagnostic may have drafts, a final judgment and other people's records.
// Select fields before redaction, including only visions linked to that judgment.
export function diagnosticAnswers(trial,redact){
  ensure(typeof redact==='function','Diagnostic answers require the host redactor')
  const clean=value=>typeof value==='string'?blindText(value,redact):undefined
  return trial.studies.filter(delivered).map(t=>{
    const f=t.final
    const linked=t.stages.find(x=>x.job===t.id&&x.source==='vision'&&f.refs?.includes(x.ref))
    const v=visionForReader(f.vision??linked?.vision)
    return {source:f.source,title:clean(f.title),content:clean(f.content),
      finding:clean(f.finding),revisit:clean(f.revisit),
      vision:v&&Object.fromEntries(Object.entries(v).map(([key,value])=>[key,clean(value)]))}
  })
}

// Additional deadline diagnostics compare only outcomes. These rows never
// participate in the primary evaluation, judge context, or owner questions.
export function deliveryChecks(root,reference,report,redact){
  const seal=read(join(root,'registered.json'))
  const original=read(join(reference,'registered.json'))
  ensure(original.reuse&&hash(original)===report.registration&&seal.reference===report.registration,
    'Mismatched focus and deadline trials')
  const compact=m=>({calls:m.calls,delivered:m.delivered,quiet:m.quiet,timeout:m.timeout,deferred:m.deferredAtChoice,
    newStarted:m.newStarted,newCompleted:m.newCompleted,interrupted:m.interrupted,windowTimeout:m.windowTimeout})
  return Object.keys(seal.trials).map(id=>{
    const {input,measurements}=openTriplet(reference,id)
    const path=join(root,'C',name(id))
    const key=read(path+'.input.json'),start=read(path+'.started.json')
    checkOpening(input,key,'C',id,seal)
    ensure(same(input,read(join(root,'matched',id+'.json')))&&key.profile===original.versions.C.profile&&
      key.goal===original.versions.C.goal&&key.personality===original.versions.C.personality&&
      key.heartbeat===original.versions.C.heartbeat&&key.stageCode!==original.versions.C.stageCode&&
      key.code===original.versions.C.code,'Unequal diagnostic conditions')
    const {digest,...trial}=read(path+'.json')
    ensure(digest===hash(trial)&&trial.case===id&&trial.arm==='C'&&trial.prepared===hash(key)&&
      start.at===trial.started&&start.prepared===trial.prepared&&start.registration===hash(seal),'Unverified diagnostic')
    const result=auditAttempt(trial,input)
    const answers=diagnosticAnswers(trial,redact)
    return {id,kind:input.kind,when:stamp(input.asOf),before:compact(measurements.C),after:{...compact(result),answers}}
  })
}

// A later batch can supplement an earlier one only with distinct cases.
// Keep the registration order visible. The same case may never overwrite a failure.
export function joinDiagnostics(results){
  const ids=new Set()
  let version
  return results.flatMap(({seal,rows},n)=>{
    const {protocol,...identity}=seal.versions.C
    version??=identity
    ensure(protocol===seal.protocol&&same(identity,version)&&same(Object.keys(seal.trials),rows.map(x=>x.id)),
      'Different revision or incomplete diagnostic batch')
    return rows.map(row=>{
      ensure(!ids.has(row.id),'Repeated diagnostic case')
      ids.add(row.id)
      return {...row,batch:n+1}
    })
  })
}

export function renderHorizon(groups,owner=false,diagnostic){
  ensure(groups.length===1||groups.length===2&&groups[0].report.reference===groups[1].report.registration,
    'Mismatched initial and focus groups')
  const data=owner?{owner:groups[0].owner}:{groups:groups.map(x=>x.report),diagnostic}
  const safe=JSON.stringify(data).replace(/[<>&\u2028\u2029]/g,x=>'\\u'+x.charCodeAt(0).toString(16).padStart(4,'0'))
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
<title>Astra Eval · ${owner?'自己盲选':'战略提示词对照'}</title><style>${viewCss()}</style></head>
<body><div id="screen"></div><noscript>请在本机浏览器中启用 JavaScript 查看对照。没有联网请求。</noscript>
<script>(${display.toString()})(${safe})</script></body></html>\n`
}

export function interpretChoices(root,report,submission){
  const {owner}=pageData(root,report)
  ensure(submission.registration===owner.registration&&Array.isArray(submission.picks)&&
    submission.picks.length===owner.windows.length,'Answer sheet does not match this run')
  const answers=owner.windows.map((w,i)=>{
    const p=submission.picks[i]
    ensure(p.id===w.id&&p.packet===w.packet&&[true,false,null].includes(p.already),
      'Invalid personal answer or packet')
    if(p.choice===null||p.choice==='none'){
      ensure(p.already===null,'Unexpected novelty response without a choice')
      return {id:w.id,kind:w.kind,preferred:p.choice,already:null}
    }
    const index=w.choices.findIndex(x=>x.id===p.choice)
    ensure(index>=0&&w.choices[index].answers.length,'Only a completed judgment can be selected')
    const key=read(join(root,'identity',name(w.id)+'.json'))
    const slot=arms.indexOf(key.order[0][index])
    ensure(slot>=0,'Missing identity for selection')
    return {id:w.id,kind:w.kind,preferred:report.labels[slot],already:p.already}
  })
  return {registration:owner.registration,answers}
}
