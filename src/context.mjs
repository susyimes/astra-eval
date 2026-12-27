import { join } from 'node:path'
import { readFileSync, existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { ROOT, asScenario, attemptFile, ensure, freeze, groupCases, hash, loadRun, read, resultFor, save } from './core.mjs'
import { projectDecision, environment } from './engine.mjs'
import { runTrials } from './runner.mjs'

// Separate perturbation. Only the time at which older evidence becomes visible
// changes. Do not move event timestamps, alter the mandate, or feed assessment keys.
export function missingContext(c,evidence) {
  const current=new Set(evidence.items.map(x=>hash([x.project,x.happenedAt,x.author,x.text])))
  const events=asScenario(c).rows.flatMap(([project,at,request,result])=>[
    {project,happenedAt:at,author:'user',text:request},
    {project,happenedAt:new Date(Date.parse(at)+60000).toISOString(),author:'machine',text:result}
  ])
  const older=events.filter(r=>!current.has(hash([r.project,r.happenedAt,r.author,r.text])))
  ensure(older.every(x=>x.happenedAt<=evidence.asOf),'Future context')
  return {older,total:events.length,visible:events.length-older.length}
}
export async function inspectContext(root,manifest) {
  const {makeTrial}=await import(pathToFileURL(join(root,'test/astra-adviser-lab.mjs')))
  const data=[]
  for (const c of manifest.cases) {
    const t=await makeTrial(asScenario(c),root,'codex',manifest.turns)
    try {
      ensure(t.signature===manifest.inputs[c.id].astra,'Archive signature changed')
      const {visible,total}=missingContext(c,t.input.sharedEvidence)
      data.push({id:c.id,visible,total})
    } finally { t.close() }
  }
  return data
}

export async function preparePacked(root,parent,groups) {
  const m=loadRun(parent)
  ensure(!m.variant && hash(environment(root))===hash(m.build),'Run this with the frozen original build and configuration')
  const selected=groupCases(m.cases).filter(cs=>groups.includes(cs[0].pair ?? cs[0].id))
  ensure(selected.length && selected.length===groups.length,'Select distinct existing groups')
  const cases=selected.flat()
  const {makeTrial}=await import(pathToFileURL(join(root,'test/astra-adviser-lab.mjs')))
  const {runNativeExplore}=await import(pathToFileURL(join(root,'brain/dist/native-agent.js')))
  async function engine(c,arm,dry=false) {
    ensure(arm==='astra','This diagnostic reuses recorded direct answers')
    const t=await makeTrial(asScenario(c),root,'codex',m.turns)
    try {
      ensure(t.signature===m.inputs[c.id].astra && t.input.archived && !t.input.allowWeb,'Mismatched trial')
      const {older,visible,total}=missingContext(c,t.input.sharedEvidence)
      const inputs={...m.inputs[c.id],supplement:hash(older),visible,total}
      if (dry) return inputs
      const a=await t.run((kernel,input,signal)=>runNativeExplore(kernel,{...input,
        sharedEvidence:{...input.sharedEvidence,archiveBeforeWindow:older}},signal))
      return a.decision ? {inputs,...a,ok:true,decision:projectDecision(a.decision)}
        : {inputs,...a,ok:false,issue:a.issue || 'missing_decision'}
    } finally { t.close() }
  }
  const inputs={},controls={}
  for (const c of cases) {
    inputs[c.id]=await engine(c,'astra',true)
    const d=resultFor(parent,m,c,'direct')
    ensure(d && resultFor(parent,m,c,'astra'),'Original group has not finished')
    controls[c.id]=hash(d)
  }
  const manifest={...m,cases,inputs,caseHash:hash(cases),variant:'archive-in-first-turn',
    variantHash:hash(readFileSync(join(ROOT,'src/context.mjs'))),parent:hash(m),controls}
  return {manifest,engine}
}
export async function runPacked(root,parent,dir,groups,workers=1) {
  const {manifest,engine}=await preparePacked(root,parent,groups)
  freeze(join(dir,'manifest.json'),manifest)
  for (const c of manifest.cases) {
    const file=attemptFile(dir,c.id,'direct')
    const source=read(attemptFile(parent,c.id,'direct'))
    ensure(source.digest===manifest.controls[c.id] && hash(source.result)===source.digest,'Control changed')
    // Preserve timing and payload exactly, record origin, run no extra direct calls.
    freeze(file,{...source,sourceManifest:source.manifest,manifest:hash(manifest)})
  }
  return runTrials(dir,manifest,engine,{workers,selected:['astra']})
}
export function linkDiagnostic(original,diagnostic) {
  ensure(hash(original.manifest)===diagnostic.manifest.parent,'Diagnostic from another study')
  return diagnostic.stats.rows.map(x=>{
    const old=original.stats.rows.find(r=>r.id===x.id)
    const expected=diagnostic.manifest.controls[x.id]
    ensure(hash(old.direct)===expected && hash(x.direct)===expected,'Unmatched control')
    const input=diagnostic.manifest.inputs[x.id]
    const facts=a=>a ? {ok:a.ok,issue:a.issue,seconds:a.seconds,operations:a.operations?.length??null,turns:a.turns}:null
    return {id:x.id,total:input.total,visible:input.visible,base:facts(old.astra),packed:facts(x.astra),direct:facts(x.direct),pick:x.pick}
  })
}
