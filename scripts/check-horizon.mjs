// Verify prompt transport without starting a model, reading the user's home
// directory or changing a mandate. CLI output is a transport double only.
import {registerHooks} from 'node:module'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {readFileSync} from 'node:fs'
import {strict as a} from 'node:assert'
import {hash,freeze,read} from '../src/core.mjs'
const plan=read(process.argv[2])
const captures=[],result={}
let output=''
globalThis.__captureHorizon=async(key,system,prompt,sig,json)=>{
  a.equal(key,'codex')
  a.ok(sig instanceof AbortSignal&&json)
  captures.push({system,prompt})
  return {model:'offline',raw:JSON.stringify(output)}
}
const paths=Object.values(plan.roots).map(root=>pathToFileURL(join(resolve(root),'brain/dist/kernel-cli.js')).href)
const intercept=new Set()
registerHooks({load(url,ctx,next){
 if(!paths.includes(url))return next(url,ctx)
 intercept.add(url)
 const f=['disableCodexMcp','environment','execute','isolatedGrok','locate','providerEnv','removeScratch','userConfig','terminate']
 return {format:'module',shortCircuit:true,source:'export const runLocalCli=globalThis.__captureHorizon;\n'+f.map(k=>'export const '+k+'=()=>{throw Error("transport reached")}').join('\n')}
}})
for(const [arm,folder] of Object.entries(plan.roots)){
 const root=resolve(folder),mod=p=>import(pathToFileURL(join(root,p+'.js')))
 const {allocateStrategy,reflectAstra,reviewAstra,planAstra,astraSystem}=await mod('brain/dist/astra')
 const {strategicMission,strategicAutonomy}=await mod('host/dist/astra-mission')
 const {reflectionInput}=await mod('host/dist/astra-reflection')
 const {selectCore}=await mod('host/dist/core-select')
 const goal=strategicMission+'\n'+strategicAutonomy
 const {CORE_FILES}=await mod('protocol/dist/corefiles')
 const files=Object.fromEntries(CORE_FILES.map(x=>[x.name,readFileSync(join(root,'brain/corefiles/defaults',x.name),'utf8')]))
 const core=selectCore(files,{revision:12,hash:'0'.repeat(64)},{scene:'cycle',portfolio:'test',question:'',budget:56000})
 const checks={}
 const add=(stage,system,prompt='')=>{checks[stage]={system:hash(system),data:hash(prompt),chars:system.length}}
 const run=async(stage,fn,reply)=>{
    captures.length=0
    output=reply
    await fn()
    a.equal(captures.length,1)
    const {system,prompt}=captures[0]
    add(stage,system,prompt)
    return captures[0]
 }
 const asOf='2026-01-01T00:00:00Z',signal=AbortSignal.timeout(15000)
 const actor={kernel:'codex',aids:true,context:{mode:'shadow',lane:'explore',budget:{},catalog:{}}}
 const allocation=await run('allocate',()=>allocateStrategy({...actor,context:{goal,studies:[],pending:[],outside:true}},signal),{grants:[],reason:'测试'})
 a.equal(JSON.parse(allocation.prompt).goal,goal)
 const open=reflectionInput({independent:()=>({all:new Map(),view:{}}),now:asOf},{op:'rethink',basis:'open'},20000,goal).input
 const observation=await run('outside',()=>reflectAstra('codex',{...open,budget:{more:2},conditionsDeferred:'principal',catalog:{web:false,search:false,cachedPages:7,publicOnly:true}},signal),{})
 a.equal(JSON.parse(observation.prompt).mandate,undefined)
 a.deepEqual(JSON.parse(observation.prompt).materials,[])
 a.ok(!observation.system.includes(goal.slice(0,36)))
 const sample=await run('conditions',()=>reflectAstra('codex',{op:'signals',asOf,mandate:goal,materials:[]},signal),{})
 a.equal(JSON.parse(sample.prompt).mandate,goal)
 const planCall=await run('plan',()=>planAstra({...actor,core},signal),{})
 await run('nakedPlan',()=>planAstra(actor,signal),{})
 await run('review',()=>reviewAstra('codex',{asOf,evidence:{items:[]},draft:'待复核'},signal),{opinion:'保留未知'})
 const decision=astraSystem({...actor,core},true)
 add('decision',decision)
 add('nakedDecision',astraSystem(actor,true))
 for(const file of ['GOALS.md','HEARTBEAT.md']){
   const sections=files[file].split(/\r?\n/).map(line=>line.trim()).filter(line=>line&&!line.startsWith('#'))
   a.ok(sections.length&&sections.every(line=>decision.includes(line)&&planCall.system.includes(line)),file)
 }
 result[arm]=checks
}
a.equal(intercept.size,3)
if(plan.regime==='focus'){
 for(const step of ['allocate','conditions','outside','nakedPlan','review','nakedDecision','plan','decision'])
   a.notEqual(result.B[step].system,result.C[step].system,step)
 for(const step of ['allocate','conditions'])a.notEqual(result.B[step].data,result.C[step].data)
}else{
 for(const step of ['allocate','conditions','outside','nakedPlan','review','nakedDecision']){
   a.equal(result.A[step].system,result.B[step].system,step)
   a.notEqual(result.A[step].system,result.C[step].system,step)
 }
 for(const step of ['allocate','conditions'])a.equal(result.B[step].data,result.C[step].data)
}
for(const step of ['plan','decision'])a.equal(new Set(Object.values(result).map(t=>t[step].system)).size,3)
for(const step of ['outside','review','plan'])a.equal(new Set(Object.values(result).map(t=>t[step].data)).size,1)
freeze(join(plan.output,'prompt-check.json'),result)
console.log('Offline prompts checked',Object.keys(result.A),hash(result))
