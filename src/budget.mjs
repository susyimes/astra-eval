import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT, attemptFile, ensure, freeze, groupCases, hash, loadRun, read, resultFor } from './core.mjs'
import { inspectContext } from './context.mjs'
import { prepare } from './runner.mjs'
import { runBatch } from './batch.mjs'

// Hold the per-trial clock, inputs, mandate, tools and model fixed. Change only
// the turn budget announced by the existing patrol protocol. No provider config edits.
export async function runBudget(root,parent,dir,groups,turns,workers=1) {
  const original=loadRun(parent)
  const subsets=groupCases(original.cases).filter(cs=>groups.includes(cs[0].pair??cs[0].id))
  ensure(!original.variant && turns!==original.turns && subsets.length===groups.length && groups.length,'Select comparison groups and a different budget')
  const cases=subsets.flat()
  const {manifest,engine}=await prepare(root,cases,turns)
  ensure(hash(manifest.build)===hash(original.build),'Model or runtime changed')
  const visibility=await inspectContext(root,manifest)
  const controls={}
  for(const c of cases) {
    const d=resultFor(parent,original,c,'direct')
    ensure(d&&resultFor(parent,original,c,'astra'),'Incomplete original case')
    ensure(manifest.inputs[c.id].direct===original.inputs[c.id].direct && manifest.inputs[c.id].goal===original.inputs[c.id].goal,'Different control')
    controls[c.id]=hash(d)
  }
  Object.assign(manifest,{parent:hash(original),controls,visibility,variant:'max-turns-'+turns,
    variantHash:hash(readFileSync(join(ROOT,'src/budget.mjs')))})
  freeze(join(dir,'manifest.json'),manifest)
  for(const c of cases) {
    const a=read(attemptFile(parent,c.id,'direct'))
    ensure(a.digest===controls[c.id] && hash(a.result)===a.digest,'Control changed')
    freeze(attemptFile(dir,c.id,'direct'),{...a,sourceManifest:a.manifest,manifest:hash(manifest)})
  }
  return runBatch(dir,manifest,engine,{workers,selected:['astra'],continueTimeouts:true})
}
