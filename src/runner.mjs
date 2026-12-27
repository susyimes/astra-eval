import { join } from 'node:path'

import { arms, attemptFile, ensure, freeze, hash, resultFor, save } from './core.mjs'
import { environment, startEngine } from './engine.mjs'

export async function prepare(root,cases,turns=6) {
  ensure(Number.isInteger(turns) && turns >= 2 && turns <= 7,'Turns must be 2..7')
  const build = environment(root)
  const engine = await startEngine(root,turns)
  const inputs = {}
  for (const c of cases) inputs[c.id] = await engine(c,'astra',true)
  const manifest = {version:1, cases, caseHash:hash(cases), build, inputs, arms, turns, deadlineMs:480000}
  return {manifest,engine}
}
export function plan(manifest, selected=arms) {
  // Alternate which arm gets the first slot. A pair is the unit of inference.
  return manifest.cases.flatMap((c,i) => (i%2 ? [...arms].reverse() : arms)
    .filter(a => selected.includes(a)).map(arm => ({c,arm})))
}
function issueOf(err) {
  const msg = String(err?.message || '')
  if (/429|quota|rate.?limit|usage limit/i.test(msg)) return 'quota'
  if (/timeout|timed out|abort/i.test(msg)) return 'timeout'
  if (/json|decision/i.test(msg)) return 'malformed'
  return 'kernel'
}
export async function runTrials(dir,manifest,engine,options={}) {
  const {workers=1,selected=arms,log=console.log} = options
  ensure([1,2].includes(workers) && selected.length && selected.every(a=>arms.includes(a)), 'Select 1 or 2 workers and valid arms')
  freeze(join(dir,'manifest.json'),manifest)
  const key = hash(manifest), queue = plan(manifest,selected)
  let stopped=false, failed=0, pending=0, finished=0
  async function work() {
    while (!stopped && queue.length) {
      const {c,arm} = queue.shift()
      const prev = resultFor(dir,manifest,c,arm)
      if (prev) { if (!prev.ok) failed++; continue }
      const file = attemptFile(dir,c.id,arm), started = new Date().toISOString()
      try { save(file+'.started',{started,manifest:key}) } catch(e) {
        if (e.code !== 'EEXIST') throw e
        pending++; log('incomplete or running',c.id,arm); continue
      }
      log('start',started,c.id,arm)
      let result
      try {
        result = await engine(c,arm)
        if (hash(result.inputs) !== hash(manifest.inputs[c.id])) {
          result = {ok:false,issue:'input_drift'}
          stopped = true
        }
      } catch (e) {
        result = {ok:false,issue:issueOf(e),seconds:Math.round((Date.now()-Date.parse(started))/100)/10}
      }
      save(file,{manifest:key,id:c.id,arm,started,ended:new Date().toISOString(),digest:hash(result),result})
      finished++
      if (!result.ok) {
        failed++
        if (/429|quota|limit|auth|capacity/i.test(result.issue || '') || failed >= 2) stopped = true
      }
      log('finish',c.id,arm,result.ok ? 'ok' : result.issue,result.seconds,result.turns)
    }
  }
  await Promise.all(Array.from({length:workers}, work))
  return {finished,failed,pending,remaining:queue.length,stopped}
}
