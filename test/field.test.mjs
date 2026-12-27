import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { auditField } from '../src/field.mjs'

const from = '2026-01-01T16:00:00.000Z'
const to = '2026-01-02T16:00:00.000Z'
const midday = '2026-01-02T04:00:00.000Z'
const later = '2026-01-02T04:01:00.000Z'
const privateLabel = 'SECRET_LOCAL_CANARY'

function fixture(t, seed) {
  const dir = mkdtempSync(join(tmpdir(), 'astra-field-'))
  const dbPath = join(dir, 'audit.sqlite')
  t.after(() => { unlinkSync(dbPath); rmdirSync(dir) })
  const db = new DatabaseSync(dbPath)
  try {
    db.exec(`
      CREATE TABLE agenda_cycle_checks(portfolio, at, run_id, body);
      CREATE TABLE dynamic_patrol_runs(portfolio, run_id, at, body);
      CREATE TABLE dynamic_research_runs(portfolio, id, updated_at, body);
      CREATE TABLE dynamic_action_prompts(portfolio, id, created_at, updated_at, matter_id, status, body);
      CREATE TABLE astra_jobs(portfolio, id, body);
      CREATE TABLE astra_log(portfolio, job, at, body);
      CREATE TABLE astra_allocations(portfolio, run, at, body);
      CREATE TABLE astra_usage(portfolio, day, calls);
      CREATE TABLE astra_spend(portfolio, day, lane, calls);
    `)
    function insert(table, ...args) {
      db.prepare('INSERT INTO ' + table + ' VALUES (' + args.map(() => '?').join(',') + ')')
        .run(...args.map(v => v && typeof v === 'object' ? JSON.stringify(v) : v))
    }
    const check = (run, at, props = {}, portfolio = 'personal') =>
      insert('agenda_cycle_checks', portfolio, at, run, { origin: 'scheduled', status: 'ran', ...props })
    const patrol = (run, at, props = {}, portfolio = 'personal') =>
      insert('dynamic_patrol_runs', portfolio, run, at, props)
    seed?.({ check, patrol, insert, db })
  } finally { db.close() }
  return { dbPath, from, to }
}

test('distinguishes page reads, repeated requests, cross-patrol evidence and bad trace inputs',t=>{
  const opts=fixture(t,({check,patrol})=>{
    const fetch=(ref,offset)=>({tool:'read',status:'ok',input:JSON.stringify({op:'read',ref,offset,length:500})})
    check('one',from);check('two',midday)
    patrol('one',from,{trace:[fetch(privateLabel,0),fetch(privateLabel,500),fetch(privateLabel,500)]})
    patrol('two',midday,{trace:[fetch(privateLabel,0),{tool:'read',status:'ok',input:'cut'}, {tool:'read',status:'failed'}]})
  })
  const r=auditField(opts)
  assert.deepEqual(r.evidence.reads,{attempts:6,ok:5,parsed:4,distinct:1,crossPatrol:1,repeatRef:2,identicalWithinPatrol:1})
  assert.ok(!JSON.stringify(r).includes(privateLabel))
})

test('uses half-open UTC completion time, separates skipped checks, deduplicates patrols and leaves the ledger untouched', t => {
  const opts = fixture(t, ({ check, patrol }) => {
    check('a', from, { durationMs: 10, slotMs: 1 })
    check('a', midday, { durationMs: 60, slotMs: 1 })
    check('b', midday, { durationMs: 20, slotMs: 2 })
    check('c', midday, { durationMs: -1 })
    check('d', midday, { status: 'failed', durationMs: 500, timeout: true, interruption: {} })
    check(null, midday, { status: 'quiet' })
    check(null, midday, { status: 'backoff' })
    check('past', '2026-01-01T15:59:59.999Z')
    check('end', to)
    check('manual', midday, { origin: 'manual' })
    check('legacy', midday, { origin: undefined })
    check('foreign', midday, {}, 'other')
    patrol('a', from, { kernel: 'codex' })
    patrol('b', midday, { kernel: 'pi' })
    patrol('c', later, { kernel: 'grok' })
    patrol('a', from, { kernel: 'pi-cli' }, 'other')
    patrol('manual', midday)
  })
  const before = readFileSync(opts.dbPath)
  const result = auditField({ ...opts, from: '2026-01-02T00:00:00+08:00' })
  assert.deepEqual(result.window, { from, to })
  const { schedule, patrol } = result
  assert.equal(schedule.expected, null)
  assert.deepEqual([schedule.recorded, schedule.completed, schedule.failed, schedule.other], [7, 4, 1, 2])
  assert.deepEqual([schedule.withSlot, schedule.distinctSlots, schedule.timeout, schedule.interrupted], [3, 2, 1, 1])
  assert.deepEqual(schedule.latencyMs, { samples: 3, p50: 20, p95: 60 })
  assert.equal(patrol.runs, 2)
  assert.deepEqual(patrol.byKernel, { codex: 1, pi: 1, 'pi-cli': 0, grok: 0, other: 0 })
  assert.deepEqual(readFileSync(opts.dbPath), before)
})

test('counts only linked timely revisions and original card creation, censoring status overwritten after the window', t => {
  const opts = fixture(t, ({ insert, check, patrol }) => {
    check('primary', later)
    patrol('primary', midday, { decision: { kind: 'recommend', notify: true }, deepResearchId: 'r1',
      actionPromptIds: ['older', 'user', 'brain', 'future', 'user', 'manual'] })
    insert('dynamic_research_runs', 'personal', 'r1', later, {
      triggeredByCycleId: 'primary', status: 'finished', finishedAt: later, notified: false,
      output: { decision: { kind: 'quiet', supersedesPatrol: true } }, actionPromptIds: ['new'] })
    check('unlinked', later)
    patrol('unlinked', midday, { decision: { kind: 'ask', notify: true }, deepResearchId: 'r2' })
    insert('dynamic_research_runs', 'personal', 'r2', later, {
      triggeredByCycleId: 'foreign', status: 'finished', finishedAt: later, notified: true })
    check('sent', midday)
    patrol('sent', midday, { decision: { kind: 'recommend', notify: true }, notified: true })
    check('extra', later)
    patrol('extra', midday, { decision: { kind: 'quiet' }, deepResearchId: 'r3' })
    insert('dynamic_research_runs', 'personal', 'r3', later, {
      triggeredByCycleId: 'extra', status: 'finished', finishedAt: later, notified: true, urgency: 'high',
      output: { decision: { kind: 'recommend', notify: false } } })
    const card = (id, created, updated, status, actor, matter = 'one') =>
      insert('dynamic_action_prompts', 'personal', id, created, updated, matter, status, { statusUpdatedBy: actor })
    card('older', '2025-12-15T00:00:00.000Z', midday, 'done', 'user')
    card('manual', from, midday, 'done', 'user')
    card('user', midday, later, 'done', 'user')
    card('brain', midday, later, 'done', 'brain')
    card('future', midday, to, 'done', 'user')
    card('new', later, later, 'draft', 'brain', 'two')
  })
  const { patrol, actions } = auditField(opts)
  assert.deepEqual(patrol.deepResearch, { linked: 3, finished: 2, failed: 0, revised: 1, unresolved: 1 })
  assert.deepEqual(patrol.decisions, { quiet: 2, ask: 1, recommend: 1, other: 0 })
  assert.deepEqual([patrol.notifyRequested, patrol.notified, patrol.requestWithoutReceipt, patrol.notifiedWithoutRequest], [2, 2, 1, 1])
  assert.deepEqual([patrol.falseAlerts, patrol.missedAlerts, actions.verifiedOutcomes], [null, null, null])
  assert.deepEqual([actions.referenced, actions.created, actions.censored, actions.known], [6, 4, 1, 3])
  assert.deepEqual([actions.ownerUpdated, actions.ownerDone, actions.brainDone], [1, 1, 1])
  assert.deepEqual([actions.distinctMatters, actions.largestMatterCards], [2, 3])
  assert.equal(actions.byStatus.done, 2)
})

test('counts repeat targets across patrols, handles truncated inputs and suppresses untrusted output strings', t => {
  const opts = fixture(t, ({ insert, check, patrol }) => {
    const fetch = (path, status = 'ok') => ({ tool: 'fetch', status, input: JSON.stringify({
      url: 'https://private.invalid/' + privateLabel + '/' + path }) })
    const focus = { op: 'upsert', id: privateLabel }
    check(privateLabel, from)
    check('next', midday)
    check(null, midday, { status: privateLabel })
    patrol(privateLabel, from, { kernel: privateLabel, decision: { kind: privateLabel, headline: privateLabel },
      discoveries: [{ isNewOutOfScope: true }, { isNewOutOfScope: false }],
      watchChanges: [focus, focus, { op: 'pause', id: 'unused' }],
      actionPromptIds: [privateLabel],
      trace: [fetch('a'), fetch('a'), fetch('b'), fetch('c', 'failed'), { tool: 'countercheck', status: 'ok' }] })
    patrol('next', midday, { kernel: '__proto__', watchChanges: [focus, { op: 'upsert', id: 'second' }],
      trace: [fetch('a'), { tool: 'fetch', status: 'ok', input: 'truncated' }] })
    insert('dynamic_action_prompts', 'personal', privateLabel, from, midday, privateLabel, privateLabel, {})
  })
  const output = auditField(opts)
  assert.ok(!JSON.stringify(output).includes(privateLabel))
  assert.ok(!JSON.stringify(output).includes('private.invalid'))
  assert.ok(!JSON.stringify(output).includes(opts.dbPath))
  const { evidence, patrol } = output
  assert.equal(patrol.byKernel.other, 2)
  assert.deepEqual([patrol.withCountercheck, patrol.withNewClaim, patrol.discoveries, patrol.newClaims], [1, 1, 2, 1])
  assert.deepEqual(patrol.watchFocus, { runs: 2, distinctItems: 2, largestItemRuns: 2 })
  assert.deepEqual([evidence.fetchAttempts, evidence.fetchOk, evidence.parsedFetches], [6, 5, 4])
  assert.deepEqual([evidence.distinctUrls, evidence.urlsInMultiplePatrols, evidence.patrolsWithFetch], [2, 1, 2])
})

test('keeps shadow events, allocated ceilings and UTC+8 whole-day reservations distinct', t => {
  const opts = fixture(t, ({ insert, check, patrol }) => {
    check('a', midday)
    patrol('a', midday)
    insert('astra_jobs', 'personal', 's1', { mode: 'shadow' })
    insert('astra_jobs', 'personal', 's2', { mode: 'shadow' })
    insert('astra_jobs', 'personal', 'm', { mode: 'manual' })
    for (const event of ['review', 'review', 'model', 'model', 'relate', 'quiet'])
      insert('astra_log', 'personal', 's1', midday, { event })
    insert('astra_log', 'personal', 's2', midday, { event: 'vision' })
    insert('astra_log', 'personal', 's2', to, { event: 'review' })
    insert('astra_log', 'personal', 'm', midday, { event: 'model' })
    insert('astra_log', 'other', 's1', midday, { event: 'model' })
    insert('astra_allocations', 'personal', 'a', midday, { plan: { grants: [{ calls: 4 }, { calls: 3 }] } })
    insert('astra_allocations', 'personal', 'manual', midday, { plan: { grants: [{ calls: 100 }] } })
    insert('astra_spend', 'personal', '2026-01-01', 'explore', 20)
    insert('astra_spend', 'personal', '2026-01-02', 'explore', 3)
    insert('astra_spend', 'personal', '2026-01-02', 'followup', 1)
    insert('astra_spend', 'personal', '2026-01-02', 'manual', 5)
    insert('astra_spend', 'personal', '2026-01-03', 'explore', 30)
    insert('astra_usage', 'personal', '2026-01-01', 20)
    insert('astra_usage', 'personal', '2026-01-02', 9)
  })
  const { strategy: s } = auditField(opts)
  assert.deepEqual([s.jobs, s.reviewJobs, s.visionJobs, s.modelEvents, s.relateJobs], [2, 1, 1, 2, 1])
  assert.deepEqual([s.allocations, s.grantedCalls, s.fullDays, s.spendDays, s.reservedCalls], [1, 7, 1, 1, 4])
  assert.deepEqual(s.allModes, { days: 1, reservedCalls: 9 })
  const partial = auditField({ ...opts, from: '2026-01-01T16:00:00.001Z' }).strategy
  assert.deepEqual([partial.fullDays, partial.spendDays, partial.reservedCalls], [0, 0, null])
})

test('unsupported dates and missing databases fail without creating a file, empty windows do not fabricate data', t => {
  const opts = fixture(t)
  assert.throws(() => auditField({ ...opts, from: '2026-02-30T00:00:00Z' }), TypeError)
  assert.throws(() => auditField({ ...opts, from: '2026-01-01T16:00:00' }), TypeError)
  assert.throws(() => auditField({ ...opts, from: to }), RangeError)
  const absent = opts.dbPath + '.missing'
  assert.throws(() => auditField({ ...opts, dbPath: absent }))
  assert.equal(existsSync(absent), false)
  const { schedule, strategy, patrol } = auditField(opts)
  assert.deepEqual(schedule.latencyMs, { samples: 0, p50: null, p95: null })
  assert.deepEqual([schedule.recorded, patrol.runs, strategy.jobs, strategy.reservedCalls], [0, 0, 0, null])
})

test('independent grants match the original issuer, window and authority without a patrol',t=>{
  const opts=fixture(t,({db,insert})=>{
    db.exec(`CREATE TABLE astra_strategy_sessions(portfolio,slot INTEGER,authority,day,at,body);
      ALTER TABLE astra_allocations ADD COLUMN slot;
      ALTER TABLE astra_allocations ADD COLUMN authority`)
    const start=(slot,status,at=midday,ended=later,owner='personal')=>
      insert('astra_strategy_sessions',owner,slot,'authority','2026-01-02',at,{status,ended,reason:privateLabel})
    const plan=(slot,grants,authority='authority',issuer='strategy',at=later)=>
      insert('astra_allocations','personal','strategy/'+slot,at,{issuer,plan:{grants}},slot,authority)
    start(1,'allocated')
    plan(1,[{study:privateLabel,calls:10,outsideCalls:2,review:true},{calls:7}])
    start(2,'idle');plan(2,[])
    start(3,'failed')
    start(4,'stale')
    start(5,'allocated',midday,to);plan(5,[{calls:750}],'authority','strategy',to)
    start(6,'allocated');plan(6,[{calls:700}],'another')
    start(7,'allocated');plan(7,[{calls:800}],'authority','patrol')
    start(8,'allocated',midday,later,'other');plan(8,[{calls:900}])
    start(9,'allocated',to);plan(9,[{calls:950}])
    insert('astra_jobs','personal','one',{mode:'shadow'})
    insert('astra_log','personal','one',later,{event:'handover',detail:privateLabel})
    insert('astra_log','personal','one',later,{event:'handover',detail:privateLabel})
    insert('astra_usage','personal','2026-01-02',23)
    insert('astra_spend','personal','2026-01-02','followup',16)
  })
  const a=auditField(opts), s=a.strategy, i=s.independent
  assert.deepEqual([s.allocations,s.grantedCalls,s.reservedCalls,s.allModes.reservedCalls],[0,0,16,23])
  assert.deepEqual([i.sessions,i.matched,i.grants,i.cap,i.fullDayDebits],[7,2,2,17,7])
  assert.deepEqual(i.status,{allocated:3,idle:1,failed:1,stale:1,incomplete:1,other:0})
  assert.deepEqual([i.reserveReview,i.outsideCap,s.handovers,s.handoverJobs],[1,2,2,1])
  const part=auditField({...opts,from:midday}).strategy
  assert.deepEqual([part.independent.fullDayDebits,part.independent.sessions,part.reservedCalls],[0,7,null])
  assert.ok(!JSON.stringify(a).includes(privateLabel))
})
test('first structured draft per patrol cannot leak raw notes or imply unobserved reviews',t=>{
  const a=auditField(fixture(t,({check,patrol})=>{
    const draft=(mode,ms)=>({tool:'draft',status:'ok',input:JSON.stringify({mode,ms,turn:2,basis:privateLabel})})
    const ok={tool:'countercheck',status:'ok'}
    for(const [i,trace] of [
      [draft('optional',200),draft('self',500),ok,ok],
      [draft('required',310),{tool:'countercheck',status:'failed'}],
      [draft('self',100)],[draft('optional',160),{tool:'provisional'}],
      [draft(privateLabel,200)],[draft('auto',-1)], [ok],[{tool:'draft',status:'ok',input:'{'}]
    ].entries()){
      check('r'+i,midday)
      patrol('r'+i,midday,{trace})
    }
  }))
  assert.deepEqual(a.evidence.drafts,{observed:4,earliestMs:100,latestMs:310,self:1,optional:2,required:1,
    auto:0,reviewed:1,provisional:1})
  assert.equal(a.strategy.independent,undefined)
  assert.ok(!JSON.stringify(a).includes(privateLabel))
})
