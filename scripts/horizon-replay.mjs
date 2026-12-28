// Run one isolated strategic episode. The local manifest and its receipts may
// contain private evidence. Never point the output at a tracked directory.
import {strict as assert} from 'node:assert'
import {readFileSync,existsSync,cpSync,mkdtempSync,copyFileSync,rmSync,realpathSync,readdirSync} from 'node:fs'
import {tmpdir,homedir} from 'node:os'
import {resolve,dirname,join,relative} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {parseArgs} from 'node:util'
import {hash,name,read,save,freeze,timestamp} from '../src/core.mjs'

const {positionals:[path,arm,which],values:{live,register}}=parseArgs({allowPositionals:true,
 options:{live:{type:'boolean'},register:{type:'boolean'}}})
assert.ok(path&&['A','B','C'].includes(arm)&&which&&!(live&&register))
const cfg=read(path),p=cfg.portfolio,c=cfg.cases.find(item=>item.id===name(which))
assert.ok(c&&['portfolio','discovery'].includes(c.kind))
const root=resolve(cfg.roots[arm]),control=resolve(cfg.roots.A)
const out=resolve(cfg.output),dir=join(out,arm)
const mod=(n,folder=root)=>import(pathToFileURL(join(folder,n+'.js')))
const {AgendaStore}=await mod('host/dist/agenda-store')
const {AstraStore}=await mod('host/dist/astra-store')
const {ObserveWorld}=await mod('host/dist/observe-world')
const {coreSnapshot,publishCore,restoreCore}=await mod('host/dist/corefiles')
const {strategicMission,strategicAutonomy}=await mod('host/dist/astra-mission')
const originalGoal=await mod('host/dist/astra-mission',control)
const {pendingOpportunities}=await mod('host/dist/world-opportunities')
const {allocationDesk,takeAllocation}=await mod('host/dist/astra-allocation')
const {directStrategy,strategyState}=await mod('host/dist/astra-strategy')
const {runAstra}=await mod('host/dist/astra-engine')
const {allocateStrategy}=await mod('brain/dist/astra')
const iso=()=>new Date().toISOString()
const stamp=(event,fields={})=>console.log(JSON.stringify({at:iso(),case:which,arm,event,...fields}))
const elapsed=t=>Math.round((performance.now()-t)/100)/10
const fileHash=f=>hash(readFileSync(f))
const compiled=Object.fromEntries(['protocol','runtime','host','brain'].flatMap(n=>
  readdirSync(join(root,n,'dist'),{recursive:true}).filter(f=>/\.(js|json)$/.test(f)).toSorted().map(f=>{
    const rel=join(n,'dist',f)
    return [rel.replaceAll('\\','/'),fileHash(join(root,rel))]
  })))
const build=hash(compiled)
const at=timestamp(c.at),slot=Date.parse(at)
const kernel='codex'
const raw=f=>readFileSync(f,'utf8').replaceAll('\r\n','\n')
const cliPath=join(process.env.CODEX_HOME||join(homedir(),'.codex'),'config.toml')
const setting=raw(cliPath).split(/^\[/m)[0]
const model=setting.match(/^model\s*=\s*"([^"]+)"/m)?.[1]
const effort=setting.match(/^model_reasoning_effort\s*=\s*"([^"]+)"/m)?.[1]
assert.ok(!process.env.GCA_CODEX_BIN,'Use the same locally installed CLI throughout this experiment')
assert.equal(model,cfg.model)
assert.equal(effort,cfg.effort)
const inputFile=join(dir,which+'.input.json'),answerFile=join(dir,which+'.json')
const startFile=join(dir,which+'.started.json')
if(live)assert.ok(!existsSync(answerFile)&&!existsSync(startFile),'Attempt already started; preserve its outcome')
const source=realpathSync(c.snapshot),fingerprint=fileHash(source)
const scratch=mkdtempSync(join(tmpdir(),'astra-horizon-'))
const file=join(scratch,'state.sqlite')
const studyMode=c.kind==='discovery'
const original=ObserveWorld.load
let db
try{
 copyFileSync(source,file)
 cpSync(join(dirname(source),'corefiles'),join(scratch,'corefiles'),{recursive:true})
 db=new AgendaStore(file,()=>at)
 db.dataDirectory=scratch
 const s=new AstraStore(db,p)
 const v=s.policy(),cfg0=db.config(p)
 assert.ok(s.enabled()&&v.settings.shadow&&v.settings.selfDirected&&v.settings.openLeads&&v.settings.opportunityScan)
 assert.deepEqual([cfg0.kernel,v.settings.calls,v.settings.dailyCalls,v.settings.seconds],[kernel,cfg.limit.calls,cfg.limit.daily,cfg.limit.seconds])
 const base=coreSnapshot(db)
 assert.equal(cfg0.goal,originalGoal.strategicMission+'\n'+originalGoal.strategicAutonomy)
 assert.equal(db.one("SELECT count(*) n FROM astra_jobs WHERE portfolio=? AND status='running'",p).n,0)
 assert.equal(db.one("SELECT count(*) n FROM astra_strategy_sessions WHERE portfolio=? AND slot>=?",p,slot).n,0)
 assert.ok(db.one("SELECT max(at) latest FROM core_publications").latest<at)
 const names=['GOALS.md','HEARTBEAT.md']
 const proposed={...base.files}
 for(const key of names){
   const body=base.files[key].replaceAll('\r\n','\n')
   const template=tree=>raw(join(tree,'brain','corefiles','defaults',key)).trim()
   const old=template(control)
   assert.ok(body.startsWith(old),'Core differs from template; do not replace local edits')
   proposed[key]=template(root)+body.slice(old.length)
 }
 // Publish an equal number of new versions on each disposable copy. Overlay
 // just the prompt seen by the host so grants, subscriptions and provenance do
 // not change as a side effect of a production mandate migration.
 const edit={baseRevision:base.version.revision,requestId:'local-horizon-replay'}
 const publication=arm==='A'?restoreCore(db,{...edit,sourceRevision:base.version.revision}):
   publishCore(db,{...edit,files:proposed})
 assert.equal(publication.revision,base.version.revision+1)
 const goal=strategicMission+'\n'+strategicAutonomy
 const config=db.config.bind(db)
 db.config=(id,...args)=>{const x=config(id,...args);return id===p?{...x,goal}:x}
 assert.deepEqual(coreSnapshot(db).files,proposed)
 assert.deepEqual(s.policy(),v)
 db.run("UPDATE agenda_schedules SET next_ms=? WHERE portfolio=?",slot+3600000,p)
 const balance=s.balance()
 assert.ok(balance.dayLeft>=cfg.limit.calls)
 const releases=()=>db.one('select count(*) n from astra_release where portfolio=?',p).n
 const beforeRelease=releases()
 ObserveWorld.load=async(store,opts={})=>{
   assert.equal(store.db,db)
   const w=await original.call(ObserveWorld,store,{...opts,cutoff:at,volumes:async()=>[]})
   assert.ok(!w.web&&!w.search&&!w.catalog().roots.length)
   assert.equal(w.coreRevision,publication.revision)
   return w
 }
 const world=await ObserveWorld.load(s)
 const archive=world.matches({})
 assert.ok(archive.every(r=>r.seen<=at&&(!r.happenedAt||r.happenedAt<=at)))
 const eligible=archive.filter(r=>r.source!=='core'||!names.some(k=>r.title===k+' · v'+publication.revision))
 assert.equal(archive.length-eligible.length,2)
 const sort=rows=>rows.sort((a,b)=>a[0].localeCompare(b[0]))
 const evidence=hash(sort(eligible.map(r=>[r.ref,r.seen,hash(r)])))
 const originals=new Map(archive.map(x=>[x.ref,x]))
 const {available,choices}=allocationDesk(s,slot,'strategy').offers
 assert.equal(available,cfg.limit.calls-1)
 const visible=archive.length,web=archive.filter(r=>r.source==='web').length
 const profile={kernel,model,effort,cli:cfg.account,profile:hash([model,effort,cfg.account])}
 const context={episode:c.id,kind:c.kind,asOf:at,archive:fingerprint,visible,web,evidence,balance,
  offer:hash(choices),policy:hash(v),authority:hash(s.scope()),core:publication.revision,
  mandate:s.mandateVersion(),limit:cfg.limit,profile,...(studyMode?{grant:c.grant}:{})}
 const stageCode=hash(compiled['brain/dist/astra.js'])
 const check=join(out,'matched',which+'.json')
 const compare=actual=>{
  const {goal:given,...common}=actual
  assert.equal(given,goal)
  const signature=hash(common)
  return signature
 }
 const direct=async(model,signal)=>directStrategy(s,slot,world,signal,model)
 const dryReply={model:'local-check',reply:{reason:'离线核对',grants:[]}}
 const fixed={model:'controlled-grant',reply:{reason:'隔离的新研究机会',grants:[{study:'new',purpose:'自主选择',...c.grant}]}}
 const done=async (real=false)=>{
   const started=performance.now(),signal=AbortSignal.timeout(cfg.limit.window*1000)
   let menu
   const pending=()=>pendingOpportunities(s)
   const older=new Map(pending().map(o=>[o.lead.ref,o.handover?.ref]))
   const plan=await direct(async(input,deadline)=>{
     menu=compare(input.context)
     if(!real)return dryReply
     const expected=read(inputFile)
     assert.equal(menu,expected.input.menu)
     return studyMode?fixed:allocateStrategy(input,deadline)
   },signal)
   const session=strategyState(s)
   if(!menu)throw Error('Historical slot did not request allocation')
   const input={...context,menu}
   if(!real){
     assert.equal(session.status,'idle')
     const rec={arm,case:c.id,input,build,stageCode,goal:hash(goal),personality:hash(proposed['GOALS.md']),
       heartbeat:hash(proposed['HEARTBEAT.md']),profile:hash(profile),code:fileHash(fileURLToPath(import.meta.url)),protocol:fileHash(path)}
     if(register){
       freeze(check,input)
       freeze(inputFile,rec)
     }
     stamp('checked',{visible,web,choices:choices.length,hash:hash(input).slice(0,14),build:build.slice(0,8),menu:menu.slice(0,15)})
     return
   }
   const allocation=elapsed(started)
   const notes=pending().flatMap(o=>o.handover&&o.handover.ref!==older.get(o.lead.ref)?[o.handover]:[])
   const grants=plan?takeAllocation(s,slot):[]
   const summary={arm,case:c.id,started:read(startFile).at,prepared:hash(read(inputFile)),
     session:{status:session.status,model:session.model,error:session.error,reason:session.reason,
       next:session.next,allocated:allocation},plan,notes,studies:[]}
   const progress=(event,x)=>{
     save(join(dir,which+'.'+event+'.json'),JSON.parse(JSON.stringify(x)))
     stamp(event,x.summary)
   }
   progress('allocation',{plan,status:session.status,summary:{status:session.status,elapsed:allocation,error:session.error,
     grants:plan?.grants.map(g=>[g.study==='new'?'new':g.study.startsWith('w_')?'lead':'resume',g.calls,g.outsideCalls??0])}})
   for(const {job,calls:cap,review} of grants){
     if(signal.aborted)break
     const before=s.job(job.id),begin=performance.now()
     const beforeSeq=db.one('SELECT coalesce(max(seq),0) n FROM astra_log WHERE portfolio=?',p).n
     const prior=before.opportunity&&s.opportunitySource(before)
     const role=before.calls?'resume':job.opportunity?'lead':'new'
     try{
       await runAstra(s,job.id,{signal,kernel,revision:job.revision,grant:{calls:cap,review},
         slot:{day:balance.day,remaining:cap,first:new Set([job.id])},
         sources:{scheduledSlot:slot,volumes:async()=>[]}})
     }catch(err){if(!signal.aborted)throw err}
     const now=s.job(job.id)
     const seconds=elapsed(begin),final=now.last&&now.last!==before.last?s.material(job.id,now.last):undefined
     const events=db.rows('SELECT body FROM astra_log WHERE portfolio=? AND job=? AND seq>? ORDER BY seq',p,job.id,beforeSeq).map(r=>JSON.parse(r.body))
     const materials=[...s.materials(job.id)]
     const stages=materials.filter(x=>x.job===job.id&&x.seen>=at&&['draft','inquiry','lead','vision','review','handover'].includes(x.source))
     const get=ref=>materials.find(r=>r.ref===ref)??originals.get(ref)??world.peek(ref)
     const describe=ref=>{
       const r=get(ref)
       return {ref,source:r?.source,project:r?.project,author:r?.author,at:r?.happenedAt,seen:r?.seen,title:r?.title?.slice(0,250)}
     }
     const refs=[...new Set([...final?.refs??[],...stages.flatMap(r=>r.refs??[])])]
     const deliver=final&&now.status==='complete'&&['decision','quiet'].includes(final.source)
     const study={id:job.id,role,source:prior?.title,previousCalls:before.calls,cap,review:review??false,outside:before.outsideCalls??0,
       status:now.status,model:now.model,calls:now.calls-before.calls,seconds,interruption:now.interruption?.kind,error:now.error,
       final,stages,delivered:!!deliver,activity:events.map(e=>e.event),
       gaps:events.filter(e=>['gap','invalid'].includes(e.event)).map(e=>e.detail?.slice(0,260)),
       reads:[...new Set(events.filter(e=>e.event==='read'&&e.ref).map(e=>e.ref))].map(describe),
       cited:(final?.refs??[]).map(describe),
       versions:refs.map(ref=>({...describe(ref),stored:originals.has(ref),hash:get(ref)?hash(get(ref).content):null})),
       receipts:events.filter(e=>['signals','rethink','relate','relate-deferred','scout','rethink-scout','inquiry','draft','handover','review','quiet','decision','vision','model','checkpoint'].includes(e.event)).map(e=>({event:e.event,detail:e.detail?.slice(0,440)}))}
     assert.ok(study.calls<=cap&&study.calls>=0)
     summary.studies.push(study)
     progress('study'+summary.studies.length,{study,summary:{role,cap,seconds,calls:study.calls,status:study.status,
      interruption:study.interruption,delivered:study.delivered}})
     if(['quota','auth','rate_limit'].includes(study.interruption))break
   }
   const actual=s.balance().used-balance.used
   assert.equal(actual,1+summary.studies.reduce((n,x)=>n+x.calls,0))
   assert.ok(actual<=cfg.limit.calls)
   assert.equal(releases(),beforeRelease)
   assert.deepEqual(s.policy(),v)
   assert.equal(fileHash(source),fingerprint)
   const record=JSON.parse(JSON.stringify({...summary,used:actual,models:actual-Number(studyMode),wall:elapsed(started),
     timeout:signal.aborted,completed:iso()}))
   save(answerFile,{...record,digest:hash(record)})
   stamp('finished',{calls:actual,seconds:record.wall,digest:hash(record).slice(0,15)})
   if([record.session.error,...record.studies.map(s=>s.interruption)].some(x=>['quota','auth','rate_limit'].includes(x)))
     throw Error('Model service limit. Stop before further trials.')
 }
 if(live){
   const rec=read(inputFile)
   assert.equal(hash(rec.input),hash(read(check)))
   const {menu,...fixed}=rec.input
   assert.equal(hash(context),hash(fixed))
   assert.deepEqual([build,stageCode,hash(goal),hash(proposed['GOALS.md']),hash(proposed['HEARTBEAT.md']),fileHash(fileURLToPath(import.meta.url)),fileHash(path)],
     [rec.build,rec.stageCode,rec.goal,rec.personality,rec.heartbeat,rec.code,rec.protocol])
   const seal=read(join(out,'registered.json'))
   assert.equal(seal.trials[c.id][arm],hash(rec))
   save(startFile,{at:iso(),prepared:hash(rec),registration:hash(seal)})
 }
 await done(!!live)
}finally{
 ObserveWorld.load=original
 db?.close()
 assert.ok(dirname(scratch)===resolve(tmpdir())&&relative(tmpdir(),scratch).startsWith('astra-horizon-'))
 rmSync(scratch,{recursive:true,force:true,maxRetries:3})
}
