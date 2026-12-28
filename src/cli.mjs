import { parseArgs } from 'node:util'
import { join, resolve } from 'node:path'
import { existsSync } from 'node:fs'
import { DEFAULT_ASTRA, arms, ensure, loadCases, hash, name, read, runPath, save, loadRun } from './core.mjs'
import { prepare } from './runner.mjs'
import { runBatch } from './batch.mjs'
import { evaluate } from './stats.mjs'
import { issuePacket, accept, checkedKey } from './blind.mjs'
import { auditWindows } from './field-review.mjs'
import { inheritGuidance } from './guidance.mjs'
import { inspectContext, runPacked } from './context.mjs'

const help = [
  'Astra Eval  ·  Node 24+',
  'check   [--sets studio,frontier] [--root ../god-core-agent] [--offline]',
  'run     --run R --sets studio,frontier --live [--workers 2] [--arms astra,direct] [--continue-timeouts]',
  'horizon --run R --root PRIVATE_TRIAL_DIR [--offline]   (matched A/B/C, --offline for outcomes before judging)',
  'strategy --run R --baseline DIR --candidate DIR --groups ID,ID [--readings DECODED.jsonl]',
  'evidence --run R --baseline DIR --candidate DIR --groups ID,ID [--days 7]',
  'audit   --run R --from ISO --to ISO [--db PATH] [--readings FILE,FILE] [--notes FILE]',
  'panel   --run R --from ISO --to ISO [--db PATH]   (private local field packet)',
  'panel-score --run R --readings FILE,FILE',
  'trajectory --run R --from ISO --to ISO [--db PATH]   (private candidate paths)',
  'trajectory-score --run R --readings FILE,FILE',
  'probe   --run S --parent R --groups PAIR[,PAIR] --live [--workers 1]',
  'budget  --run S --parent R --groups PAIR[,PAIR] --turns 3 --live',
  'duel    --run D --baseline R --candidate S --groups PAIR[,PAIR]',
  'duel-score --run D [--readings FILE,FILE]',
  'duel-check --run S --duels D1,D2  (read-only, candidate-only reruns)',
  'blind   --run R --tag T --out FILE [--groups PAIR[,PAIR]] [--against TAG] [--singles]',
  'amend   --run R --sets SET --reason TEXT',
  'sensitivity --run R --tags T1,T2 --readings FILE,FILE',
  'accept  --run R --tag T --reviewer J --file FILE',
  'agy     --run R --tag T --packet FILE --out FILE --live [--effort medium]',
  'status  --run R',
  'report  --run R [--also R2] [--probes S1,S2] [--duels D] [--references OLD] [--field FILE] [--editor FILE]',
  'verify  --run R  (read-only, uses report options)',
  'feedback --run R --file FILE',
  '配置 --root 指向已编译主脑。不会向主脑回写任何记录。只有带 --live 的 run、probe、budget 和 agy 会调用模型。'
].join('\n')
const strings = ['run','sets','root','db','portfolio','from','to','readings','notes','turns','workers','arms','tag','tags','out','file','reviewer','packet','effort','groups','against','parent','also','probes','duels','references','baseline','candidate','field','editor','reason','days']
const options=Object.fromEntries(strings.map(key=>[key,{type:'string'}]))
for(const b of ['help','offline','live','singles','continue-timeouts']) options[b]={type:'boolean'}
const csv = x=>x.split(',').map(name)
const log = obj=>console.log(JSON.stringify(obj,null,2))
function required(value,key) {
  ensure(typeof value==='string' && value.trim(),'Missing --'+key)
  return value
}
async function main() {
  const {values:v,positionals}=parseArgs({options,allowPositionals:true})
  const [cmd]=positionals
  if(v.help || !cmd || cmd==='help') return console.log(help)
  ensure(positionals.length===1,'Choose one command')
  const root=resolve(v.root ?? DEFAULT_ASTRA)
  const need=k=>required(v[k],k)
  const live=()=>ensure(v.live && !v.offline,'Explicit --live required for model calls')
  const getCases=()=>loadCases(v.sets ?? 'studio,frontier')
  if(cmd==='check') {
    const cases=getCases()
    console.log('validated',cases.length,'cases',hash(cases))
    if (!v.offline) {
      const {manifest}=await prepare(root,cases,Number(v.turns??6))
      log({build:manifest.build,initialEvidence:await inspectContext(root,manifest)})
    }
    return
  }
  const dir=runPath(need('run'))
  switch(cmd) {
    case 'run': {
      live()
      const existing=existsSync(join(dir,'manifest.json'))?loadRun(dir):null
      const {manifest,engine}=await prepare(root,existing&&!v.sets?existing.cases:getCases(),Number(v.turns??existing?.turns??6))
      if (manifest.build.trackedChanges) console.warn('Astra has tracked changes. Compare build hashes in addition to commits.')
      const result=await runBatch(dir,manifest,engine,{continueTimeouts:v['continue-timeouts'],workers:Number(v.workers??1),selected:v.arms?csv(v.arms):arms})
      log(result)
      if (result.stopped || result.pending || result.failed) process.exitCode=2
      return
    }
    case 'panel': {
      const {issuePanel}=await import('./panel.mjs')
      log(issuePanel(join(dir,'panel'),{dbPath:resolve(v.db??join(root,'.agent-data','state.sqlite')),
        portfolio:v.portfolio??'personal',split:need('from'),to:need('to')}))
      return
    }
    case 'panel-score': {
      const {scorePanel}=await import('./panel.mjs')
      const result=scorePanel(join(dir,'panel'),need('readings').split(','))
      save(join(dir,'panel-summary.json'),result)
      log(result)
      return
    }
    case 'trajectory': {
      const {issueTrajectory}=await import('./trajectory.mjs')
      log(issueTrajectory(join(dir,'trajectory'),{dbPath:resolve(v.db??join(root,'.agent-data','state.sqlite')),
        portfolio:v.portfolio??'personal',from:need('from'),to:need('to')}))
      return
    }
    case 'trajectory-score': {
      const {scoreTrajectory}=await import('./trajectory.mjs')
      const result=scoreTrajectory(join(dir,'trajectory'),need('readings').split(','))
      save(join(dir,'trajectory-summary.json'),result)
      log({counts:result.counts,consensus:result.consensus})
      return
    }
    case 'horizon': {
      const {horizonAudit}=await import('./horizon.mjs')
      const report=horizonAudit(resolve(need('root')),dir,{judged:!v.offline})
      log({cases:report.rows.length,digest:report.digest,summary:report.summary})
      return
    }
    case 'strategy': {
      const {strategyAudit}=await import('./strategy.mjs')
      log(strategyAudit(dir,resolve(need('baseline')),resolve(need('candidate')),csv(need('groups')),
        v.readings?v.readings.split(','):[]))
      return
    }
    case 'evidence': {
      const {evidenceAudit}=await import('./evidence.mjs')
      log(evidenceAudit(dir,resolve(need('baseline')),resolve(need('candidate')),csv(need('groups')),Number(v.days??7)))
      return
    }
    case 'audit': {
      const dbPath=resolve(v.db??join(root,'.agent-data','state.sqlite'))
      ensure(existsSync(dbPath),'Ledger not found')
      const data=auditWindows({dbPath,portfolio:v.portfolio??'personal',from:need('from'),to:need('to'),
        readings:v.readings?v.readings.split(',').map(read):[],notes:v.notes?read(v.notes):[]})
      const file=join(dir,'field.json')
      save(file,data)
      log({file,window:data.current.window,scheduled:data.current.schedule,patrol:data.current.patrol,ratings:data.ratings})
      return
    }
    case 'probe': {
      live()
      const r=await runPacked(root,runPath(need('parent')),dir,csv(need('groups')),Number(v.workers??1))
      inheritGuidance(runPath(need('parent')),dir)
      log(r)
      if(r.failed || r.pending || r.stopped) process.exitCode=2
      return
    }
    case 'budget': {
      live()
      const {runBudget}=await import('./budget.mjs')
      const r=await runBudget(root,runPath(need('parent')),dir,csv(need('groups')),Number(need('turns')),Number(v.workers??1))
      inheritGuidance(runPath(need('parent')),dir)
      log(r)
      if(r.failed || r.pending || r.stopped) process.exitCode=2
      return
    }
    case 'duel': {
      const {issueDuel}=await import('./duel.mjs')
      log(issueDuel(dir,need('baseline'),need('candidate'),csv(need('groups'))))
      return
    }
    case 'duel-score': {
      const {resolveDuel}=await import('./duel.mjs')
      log(resolveDuel(dir,v.readings?v.readings.split(','):[]))
      return
    }
    case 'duel-check': {
      const {checkDuels}=await import('./duel-check.mjs')
      const summary=checkDuels(dir,csv(need('duels')))
      log(summary)
      if(!summary.complete)process.exitCode=2
      return
    }
    case 'blind': {
      const opts=v.against?checkedKey(dir,name(v.against)):null
      ensure(!opts||!v.groups,'Reversed order uses the original groups')
      log(issuePacket(dir,need('tag'),resolve(need('out')),opts?{seed:opts.seed,reverse:!opts.reverse,only:opts.only,singles:opts.singles,lockedOut:opts.excluded,revision:opts.revision??1}:
        {only:v.groups?csv(v.groups):null,singles:!!v.singles}))
      return
    }
    case 'amend': {
      const {amend}=await import('./guidance.mjs')
      log(amend(dir,loadCases(need('sets')),need('reason')))
      return
    }
    case 'sensitivity': {
      const {saveSensitivity}=await import('./sensitivity.mjs')
      log(saveSensitivity(dir,evaluate(dir),csv(need('tags')),need('readings').split(',')))
      return
    }
    case 'accept':
      log(accept(dir,need('tag'),need('reviewer'),read(need('file'))))
      return
    case 'agy': {
      live()
      const {judgeAgy}=await import('./agy.mjs')
      log(await judgeAgy(dir,need('tag'),resolve(need('packet')),resolve(need('out')),{effort:v.effort,reviewer:v.reviewer}))
      return
    }
    case 'status': {
      const {stats}=evaluate(dir)
      log({planned:stats.n,paired:stats.paired,scored:stats.scored,groups:stats.groupTally,availability:stats.availability,
        rows:stats.rows.map(r=>[r.id,...arms.map(a=>r[a]?.ok?'ok':r[a]?.issue??(r.started[a]?'pending':'-')),r.pick])})
      return
    }
    case 'verify':
    case 'report': {
      const {buildReport,verifyReport}=await import('./report.mjs')
      const {reportOptions}=await import('./report-config.mjs')
      const options=reportOptions(dir,v)
      if(cmd==='report')log(buildReport(dir,options))
      else {
        const result=verifyReport(dir,options)
        log(result)
        if(!result.complete)process.exitCode=2
      }
      return
    }
    case 'feedback': {
      const {importFeedback}=await import('./owner.mjs')
      log(importFeedback(dir,read(need('file'))))
      return
    }
    default: throw new Error('Unknown command. Use --help')
  }
}
try { await main() } catch (e) { console.error(e.message); process.exitCode=1 }
