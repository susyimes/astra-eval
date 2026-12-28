// One original attempt per arm and situation. Stops at incomplete receipts.
// --live uses the locally configured Codex model, including its usage budget.
import {spawn} from 'node:child_process'
import {strict as a} from 'node:assert'
import {parseArgs} from 'node:util'
import {existsSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {ROOT,hash,read} from '../src/core.mjs'
import {registerExperiment} from './horizon-focus.mjs'
const {positionals:[path],values:{live,only,workers}}=parseArgs({allowPositionals:true,
  options:{live:{type:'boolean'},only:{type:'string'},workers:{type:'string',default:'1'}}})
a.ok(path&&['1','2','3'].includes(workers))
const config=resolve(path),cfg=read(config),list=cfg.cases.filter(t=>!only||only===t.id)
a.ok(list.length)
function run(id,arm,flag){
  return new Promise(resolveJob=>{
    const proc=spawn(process.execPath,[join(ROOT,'scripts/horizon-replay.mjs'),config,arm,id,flag],
     {cwd:ROOT,windowsHide:true,stdio:['ignore','inherit','inherit']})
    proc.on('error',err=>{console.error(err.message);resolveJob(false)})
    proc.once('close',code=>resolveJob(code===0))
  })
}
if(!live){
 for(const t of list)for(const arm of t.order)a.ok(await run(t.id,arm,'--register'))
}
if(live||!only){
 const registered=registerExperiment(config)
 console.log('Matched scenarios, judge rubric and builds',hash(registered))
 if(live){
   for(const t of list){
     const jobs=[...t.order],pool=[]
     for(const arm of jobs){
        const path=join(cfg.output,arm,t.id)
        if(existsSync(path+'.json')){
          const {digest,...r}=read(path+'.json')
          a.equal(digest,hash(r))
          a.equal(r.prepared,registered.trials[t.id][arm])
          a.equal(r.arm,arm)
          a.equal(t.id,r.case)
          console.log('Preserved',t.id,arm,r.session.status)
          continue
        }
        a.ok(!existsSync(path+'.started.json'),'Unfinished attempt, investigate before further calls.')
        pool.push(arm)
     }
     while(pool.length){
       const outcomes=await Promise.all(pool.splice(0,Number(workers)).map(arm=>run(t.id,arm,'--live')))
       a.ok(outcomes.every(Boolean),'One or more episodes failed, stopping batch.')
     }
   }
 }
}
