// Offline conformance check. Load the real adapters in this process only,
// replace the final CLI transport before import, and stop at the first request.
// No network or model call, no production writes, no captured text is saved.
import { registerHooks } from 'node:module'
import { strict as assert } from 'node:assert'
import { pathToFileURL } from 'node:url'
import { join,resolve } from 'node:path'
import { asScenario, DEFAULT_ASTRA, hash, loadCases, runPath } from '../src/core.mjs'
import { startEngine } from '../src/engine.mjs'
import { missingContext, preparePacked } from '../src/context.mjs'

const root=resolve(process.env.ASTRA_ROOT||DEFAULT_ASTRA)
const moduleURL=p=>pathToFileURL(join(root,p)).href
const kernel=moduleURL('brain/dist/kernel-cli.js')
const captures=[]
globalThis.__captureEval=(key,system,prompt,signal,json,schema)=>{
  assert.equal(key,'codex')
  assert(signal instanceof AbortSignal)
  captures.push({system,prompt,schema})
  throw Error('Offline: intercepted before CLI invocation')
}
let intercepted=false
registerHooks({load(url,context,next) {
  if (url!==kernel) return next(url,context)
  intercepted=true
  const fns=['disableCodexMcp','environment','execute','isolatedGrok','locate','providerEnv','removeScratch','userConfig','terminate']
  return {shortCircuit:true,format:'module',source:'export const runLocalCli=globalThis.__captureEval;\n'+
    fns.map(x=>'export const '+x+'=()=>{throw Error("Unexpected transport access")};').join('\n')}
}})
const {makeTrial}=await import(moduleURL('test/astra-adviser-lab.mjs'))
const {runNativeExplore}=await import(moduleURL('brain/dist/native-agent.js'))
const engine=await startEngine(root,6)
assert(intercepted,'No kernel stub. Aborting.')
const cases=loadCases('studio,frontier,retrospect,transfer,novel')
const capture=async fn=>{
  captures.length=0
  await fn()
  assert.equal(captures.length,1)
  return captures[0]
}
const check=(record,c)=>{
  assert(record.prompt.includes(c.question),'Question missing: '+c.id)
  for(const s of c.rubric.signals) assert(!record.prompt.includes(s),'Scoring content leaked')
  assert(record.system && record.schema)
}
for(const c of cases) {
  const t=await makeTrial(asScenario(c),root)
  try {
    assert(t.input.archived&&!t.input.allowWeb)
    assert.equal(t.input.maxTurns,6)
    assert.equal(t.input.timeoutMs,480000)
    const base=await capture(()=>engine(c,'astra'))
    const direct=await capture(()=>assert.rejects(engine(c,'direct'),/intercepted/))
    check(base,c);check(direct,c)
    assert.equal(JSON.parse(direct.prompt).goal,t.input.goal)
    assert(t.input.goal.endsWith(c.question))
    const {older,visible,total}=missingContext(c,t.input.sharedEvidence)
    const supplement=await capture(()=>t.run((k,x,s)=>runNativeExplore(k,{...x,
      sharedEvidence:{...x.sharedEvidence,archiveBeforeWindow:older}},s)))
    check(supplement,c)
    assert(supplement.prompt.includes('archiveBeforeWindow'))
    for (const r of c.records) {
      for(const text of [r.request,r.result]){
        const encoded=JSON.stringify(text).slice(1,-1)
        assert(direct.prompt.includes(encoded),'Direct input incomplete: '+c.id)
        assert(supplement.prompt.includes(encoded),'Historical input incomplete: '+c.id)
      }
    }
    console.log(c.id,visible+'/'+total,'->',total+'/'+total)
  } finally {t.close()}
}
if(process.argv[2]) {
  const {manifest,engine:probe}=await preparePacked(root,runPath(process.argv[2]),(process.argv[3]||'ferry').split(','))
  for (const c of manifest.cases) {
    const r=await capture(()=>probe(c,'astra'))
    check(r,c)
    for(const x of c.records) assert(r.prompt.includes(JSON.stringify(x.result).slice(1,-1)))
    assert(r.prompt.includes('archiveBeforeWindow'))
  }
  console.log('matched supplement',manifest.cases.length,'cases')
}
console.log('offline transport verified',cases.length,'cases',hash(cases).slice(0,12))
