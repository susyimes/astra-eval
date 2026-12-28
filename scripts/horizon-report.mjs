// Render only audited, completed rounds. Do not re-run models or change inputs.
import {join} from 'node:path'
import {readdirSync,readFileSync,writeFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {parseArgs} from 'node:util'
import {read,hash,ensure,runPath} from '../src/core.mjs'
import {horizonAudit} from '../src/horizon.mjs'
import {pageData,renderHorizon,deliveryChecks,joinDiagnostics} from '../src/horizon-view.mjs'
import {registerExperiment} from './horizon-focus.mjs'

const {positionals:[path],values:{run,focus,delivery:diagnostics}}=parseArgs({allowPositionals:true,options:{
 run:{type:'string'},focus:{type:'string'},delivery:{type:'string',multiple:true}
}})
ensure(run&&path,'Expected the original plan, --run name and optional --focus plan')
const dir=runPath(run)
function load(plan,out){
  registerExperiment(plan)
  const root=read(plan).output
  return pageData(root,horizonAudit(root,out))
}
const main=load(path,dir)
const groups=focus?[load(focus,join(dir,'focus')),main]:[main]
ensure(!diagnostics||focus,'Delivery diagnostics require the original focus experiment')
const results=[]
for(const delivery of diagnostics??[]){
  // Only load the redactor from the same trusted, frozen host used at registration.
  const {output,roots}=read(delivery),seal=read(join(output,'registered.json'))
  ensure(hash(readFileSync(delivery))===seal.protocol,'Wrong delivery plan')
  const root=roots.C
  const files=['brain','host','runtime','protocol'].flatMap(part=>{
    const dist=join(part,'dist')
    return readdirSync(join(root,dist),{recursive:true}).filter(f=>/\.(js|json)$/.test(f)).map(f=>[
      join(dist,f).replaceAll('\\','/'),hash(readFileSync(join(root,dist,f)))])
  })
  ensure(hash(Object.fromEntries(files))===seal.versions.C.build,'Different diagnostic build')
  const {redactSensitive}=await import(pathToFileURL(join(root,'brain/dist/kernels.js')))
  const rows=deliveryChecks(output,read(focus).output,groups[0].report,redactSensitive)
  results.push({seal,rows})
}
const detail=results.length?joinDiagnostics(results):undefined
for(const owner of [false,true]){
  const file=join(dir,owner?'owner.html':'index.html')
  writeFileSync(file,renderHorizon(groups,owner,detail),{mode:0o600})
  console.log(file)
}
