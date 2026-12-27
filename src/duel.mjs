import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { ensure, hash, groupCases, loadRun, read, resultFor, runPath, save, validate } from './core.mjs'
import { makeBundle, decode } from './blind.mjs'
import { currentGuidance, guidanceFor } from './guidance.mjs'
import { summarise, median } from './stats.mjs'

// This comparison is only between two historical Astra arms. The positional
// adapter for the common blinding format is local to this module. No synthetic
// attempts or relabelled votes are ever written into the original runs.
export function sourceForDuel(dir) {
  const m=loadRun(dir)
  const cases=guidanceFor(m,currentGuidance(dir))
  const results=Object.fromEntries(m.cases.map(c=>[c.id,resultFor(dir,m,c,'astra')]))
  return {manifest:m,cases,results}
}
const environmentKeys=['modelRequested','effortConfigured','kernel','node','os','cliOverride','adapterHash']
const aliases={astra:'candidate',direct:'baseline'}
const translate=x=>aliases[x]||x
export function makeDuel(baseline,candidate,groups,seed=randomBytes(24).toString('hex')) {
  const a=baseline.manifest,b=candidate.manifest
  ensure(hash(a)!==hash(b) && a.deadlineMs===b.deadlineMs && Number.isFinite(a.deadlineMs),'Choose different runs with a shared clock')
  ensure(environmentKeys.every(k=>a.build[k]===b.build[k]),'Duel configuration differs')
  const subset=groupCases(baseline.cases).filter(cs=>groups.includes(cs[0].pair??cs[0].id))
  ensure(subset.length && subset.length===groups.length,'Select complete known groups')
  const cases=validate(subset.flat())
  const rows=cases.map(c=>{
    const other=candidate.cases.find(x=>x.id===c.id)
    ensure(other && hash(c)===hash(other) && a.inputs[c.id]?.goal && a.inputs[c.id].goal===b.inputs[c.id]?.goal,
      'Duel requires identical evidence, question, assessment and goal')
    const first=baseline.results[c.id],second=candidate.results[c.id]
    ensure(first && second,'Both runs must have terminal attempts')
    return {id:c.id,astra:second,direct:first}
  })
  const manifest={cases,baseline:hash(a),candidate:hash(b),groups,attempts:hash(rows)}
  const get=(c,arm)=>rows.find(r=>r.id===c.id)[arm]
  const packets=rows.some(r=>r.astra.ok&&r.direct.ok)?
    [false,true].map(reverse=>makeBundle(manifest,get,{seed,reverse,singles:true})):[]
  const plan={...manifest,cases:hash(cases),seed,packets:packets.map(p=>hash(p.packet))}
  return {cases,rows,packets,plan}
}
export function scoreDuel(data,answers) {
  const {packets,rows,cases}=data
  ensure(answers.length===packets.length,'Need exactly one review for each blinded order')
  const reviews=packets.map(({key},i)=>({reviewer:'reader-'+(i+1),...decode(answers[i],key)}))
  const s=summarise(cases,rows,reviews)
  const describe=arm=>{
    const completed=rows.filter(r=>r[arm].ok)
    return {answered:completed.length,reviewed:completed.filter(r=>r[arm].review==='ok').length,
      timeout:rows.filter(r=>!r[arm].ok && r[arm].issue==='timeout').length,
      seriousAny:s.quality[arm].seriousAny,axes:s.quality[arm].axes}
  }
  const paired=rows.filter(r=>r.astra.ok&&r.direct.ok)
  const timing=paired.filter(r=>Number.isFinite(r.astra.seconds)&&Number.isFinite(r.direct.seconds))
  const votes=Object.fromEntries(Object.entries(s.voteTally).map(([k,v])=>[translate(k),v]))
  return {baseline:data.plan.baseline,candidate:data.plan.candidate,groups:data.plan.groups,n:s.n,
    covered:s.scored,paired:paired.length,deltaSeconds:median(timing.map(r=>r.astra.seconds-r.direct.seconds)),votes,
    candidateOnly:rows.filter(r=>!r.direct.ok && r.astra.ok).length,baselineOnly:rows.filter(r=>r.direct.ok && !r.astra.ok).length,
    bothFailed:rows.filter(r=>!r.direct.ok && !r.astra.ok).length,
    ...Object.fromEntries(Object.entries(aliases).map(([arm,side])=>[side+'Stats',describe(arm)])),
    reviews:hash(answers),
    results:s.rows.map(r=>({id:r.id,pick:translate(r.pick),
      votes:r.votes.map(v=>({first:translate(v.first),pick:translate(v.pick),why:v.why,
        ...Object.fromEntries(Object.entries(aliases).map(([k,vk])=>[vk,v[k]]))}))})),
    contrasts:s.groups.flatMap(g=>g.contrasts.map(x=>({ids:x.ids,reader:x.reviewer,
      baseline:x.direct,candidate:x.astra,why:x.why})))}
}
export const duelData=(baseline,candidate,groups,seed)=>makeDuel(sourceForDuel(runPath(baseline)),sourceForDuel(runPath(candidate)),groups,seed)
export function issueDuel(dir,baseline,candidate,groups) {
  const data=duelData(baseline,candidate,groups)
  save(join(dir,'duel.json'),{baseline,candidate,plan:data.plan})
  for(const [i,p] of data.packets.entries()) save(join(dir,'reader-'+(i+1),'packet.json'),p.packet)
  return {n:data.rows.length,paired:data.rows.filter(r=>r.astra.ok&&r.direct.ok).length,readers:data.packets.length}
}
export function resolveDuel(dir,files) {
  const {baseline,candidate,plan}=read(join(dir,'duel.json'))
  const data=duelData(baseline,candidate,plan.groups,plan.seed)
  ensure(hash(data.plan)===hash(plan),'Source, trial or review packet changed')
  const answers=files.map(path=>read(path))
  const score=scoreDuel(data,answers)
  save(join(dir,'verdicts.json'),answers)
  save(join(dir,'duel-summary.json'),score)
  return {n:score.n,paired:score.paired,covered:score.covered,votes:score.votes}
}
export function verifiedDuel(dir) {
  const {baseline,candidate,plan}=read(join(dir,'duel.json'))
  const data=duelData(baseline,candidate,plan.groups,plan.seed)
  const score=scoreDuel(data,read(join(dir,'verdicts.json')))
  ensure(hash(data.plan)===hash(plan) && hash(score)===hash(read(join(dir,'duel-summary.json'))),'Duel verification failed')
  return score
}
