import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { ensure, hash, loadRun, read, save, validate } from './core.mjs'

// Amend assessment language without rewriting an existing candidate run.
// A change to the actual situation, pairing or personal question needs a new run.
export function guidanceFor(manifest,patch) {
  if(!patch) return manifest.cases
  ensure(patch.manifest===hash(manifest) && typeof patch.reason==='string' && patch.reason.trim(),'Unmatched assessment amendment')
  const ids=new Set(manifest.cases.map(c=>c.id))
  ensure(Object.keys(patch.rubrics).every(id=>ids.has(id)),'Unknown rubric')
  return validate(manifest.cases.map(c=>Object.hasOwn(patch.rubrics,c.id)?{...c,rubric:patch.rubrics[c.id]}:c))
}
export function currentGuidance(dir) {
  const file=join(dir,'guidance.json')
  return existsSync(file)?read(file):null
}
export function amend(dir,updated,reason) {
  const m=loadRun(dir),rubrics={}
  validate(updated)
  for(const c of updated) {
    const prior=m.cases.find(x=>x.id===c.id)
    ensure(prior && hash({...c,rubric:prior.rubric})===hash(prior),'Only rubric changes are allowed')
    if(hash(prior.rubric)!==hash(c.rubric))rubrics[c.id]=c.rubric
  }
  ensure(Object.keys(rubrics).length,'No rubric changes')
  const patch={manifest:hash(m),reason,rubrics}
  guidanceFor(m,patch)
  save(join(dir,'guidance.json'),patch)
  return {count:Object.keys(rubrics).length,patch:hash(patch)}
}

export function inheritGuidance(parent,dir) {
  const original=loadRun(parent),child=loadRun(dir)
  ensure(child.parent===hash(original),'Wrong study for inherited guidance')
  const patch=currentGuidance(parent)
  const parentCases=guidanceFor(original,patch)
  const required=child.cases.map(c=>parentCases.find(x=>x.id===c.id))
  ensure(required.every((p,i)=>p && hash({...p,rubric:child.cases[i].rubric})===hash(child.cases[i])),
    'Parent and diagnostic evidence differ')
  const prior=currentGuidance(dir)
  if(prior){
    ensure(hash(guidanceFor(child,prior))===hash(required),'Diagnostic guidance differs from parent')
    return {count:0}
  }
  if(hash(child.cases)===hash(required)) return {count:0}
  ensure(patch,'Unexplained diagnostic assessment change')
  return amend(dir,required,patch.reason)
}
