// Default: prepare packets locally. --live sends only anonymous packets to
// the registered model. --decode verifies saved responses without inference.
import {strict as a} from 'node:assert'
import {existsSync,readFileSync} from 'node:fs'
import {homedir} from 'node:os'
import {resolve,join} from 'node:path'
import {parseArgs} from 'node:util'
import {pathToFileURL} from 'node:url'
import {hash,save,read,freeze} from '../src/core.mjs'
import {openTriplet,assess} from '../src/horizon.mjs'
import {assignment,verifyOrder,parser,projectAnswers,packet,decodeReading} from '../src/horizon-blind.mjs'
import {loadCorpus} from './horizon-corpus.mjs'
import {rubricFor,registerExperiment} from './horizon-focus.mjs'

const {positionals:[path],values:{only,live,decode}}=parseArgs({allowPositionals:true,
  options:{only:{type:'string'},live:{type:'boolean'},decode:{type:'boolean'}}})
a.ok(path&&!(live&&decode),'Choose local preparation, live review, or offline decoding')
const cfg=read(path),root=resolve(cfg.output),registration=registerExperiment(path),criteria=rubricFor(cfg)
const chosen=cfg.cases.filter(c=>!only||c.id===only)
a.ok(chosen.length)
const mod=file=>import(pathToFileURL(join(resolve(cfg.roots.A),file)))
const {z}=await mod('node_modules/zod/index.js')
if(live){
  a.ok(!process.env.GCA_CODEX_BIN)
  const config=join(process.env.CODEX_HOME||join(homedir(),'.codex'),'config.toml')
  const header=readFileSync(config,'utf8').split(/^\[/m)[0]
  a.equal(header.match(/^model\s*=\s*"([^"]+)"/m)?.[1],cfg.model)
  a.equal(header.match(/^model_reasoning_effort\s*=\s*"([^"]+)"/m)?.[1],cfg.effort)
  process.env.GCA_CODEX_MODEL=cfg.model
}

const keep=(file,body)=>{
  if(decode)a.ok(existsSync(file),'Missing original input for '+file)
  freeze(file,body)
}
for(const c of chosen){
  const id=c.id,row=openTriplet(root,id),sources=row.sources
  const corpus=await loadCorpus(cfg,c,row.input)
  const projection=projectAnswers(row,corpus)
  const keyPath=join(root,'identity',id+'.json')
  const order=existsSync(keyPath)?read(keyPath).order:assignment()
  verifyOrder(order)
  const seal=hash(registration),rubric=hash(criteria)
  a.equal(registration.criteria,rubric)
  keep(keyPath,{seal,sources,order,projection:hash(projection),rubric})
  const readings=[]
  for(const pass of [1,2,3]){
    const schema=parser(z,pass),json=z.toJSONSchema(schema)
    const input=packet(projection,order,pass)
    const prompt=JSON.stringify(input),file=join(root,'blind',id+'-'+pass)
    const request=hash([criteria,prompt,json])
    keep(file+'.packet.json',input)
    if(!live&&!decode){
      console.log(JSON.stringify({id,pass,prepared:true,characters:prompt.length,materials:input.materials.length}))
      continue
    }
    const answer=file+'.json'
    if(live&&!existsSync(answer)){
      const {runLocalCli}=await mod('brain/dist/kernel-cli.js')
      const started=Date.now()
      save(file+'.started.json',{request,at:new Date(started).toISOString()})
      const result=await runLocalCli('codex',criteria,prompt,AbortSignal.timeout(600000),true,json)
      save(answer,{request,packet:hash(input),model:result.model,cli:result.identity?.split(' session=')[0],
        seconds:Math.round((Date.now()-started)/100)/10,at:new Date().toISOString(),raw:result.raw})
    }
    a.ok(existsSync(answer),'Missing original blind judgment')
    const saved=read(answer),stamp=read(file+'.started.json')
    a.equal(saved.request,request)
    a.equal(saved.packet,hash(input))
    a.equal(stamp.request,request)
    a.ok(Date.parse(saved.at)>=Date.parse(stamp.at))
    a.equal(saved.cli,cfg.account)
    a.equal(saved.model,cfg.model)
    const vote=schema.parse(JSON.parse(saved.raw))
    readings.push({...decodeReading(order,pass,vote),criteria:rubric,sources,receipt:hash(saved)})
    if(live)console.log(JSON.stringify({id,pass,checked:true,seconds:saved.seconds,model:saved.model}))
  }
  if(live||decode){
    const result=assess(readings,sources,row.measurements,rubric)
    if(decode){
      freeze(join(root,'readings',id+'.json'),readings)
      console.log(JSON.stringify({id,majority:result.majority,critical:readings.flatMap(r=>r.assessments.filter(t=>t.critical).map(t=>t.arm))}))
    }
  }
}
