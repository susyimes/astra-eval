import { runTrials } from './runner.mjs'
import { arms, resultFor } from './core.mjs'

// A completed timeout is a measurement. Continue with untouched cases on request,
// never retry or overwrite an answer. Other classes of repeated failure halt work.
export async function runBatch(dir,manifest,engine,options={}) {
  let total=0, passes=0, result
  do {
    result=await runTrials(dir,manifest,engine,options)
    ++passes
    total+=result.finished
    if (!result.stopped || !result.finished || !result.remaining || !options.continueTimeouts) break
    const failures=manifest.cases.flatMap(c=>(options.selected??arms).map(a=>resultFor(dir,manifest,c,a)))
      .filter(answer=>answer&&!answer.ok)
    if (!failures.length || failures.some(a=>a.issue!=='timeout')) break
  } while (passes<=manifest.cases.length*arms.length)
  return {...result,finished:total,passes}
}
