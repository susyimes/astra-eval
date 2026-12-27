import { DatabaseSync } from 'node:sqlite'

const DAY = 86_400_000
const UTC8 = 8 * 3_600_000
const array = value => Array.isArray(value) ? value : []
const nonempty = value => typeof value === 'string' && value.length > 0

function instant(value) {
  if (!nonempty(value) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
      || !Number.isFinite(Date.parse(value))
      || new Date(value.slice(0, 10)).toISOString().slice(0, 10) !== value.slice(0, 10))
    throw new TypeError('审计时间必须是含时区的有效 ISO 时间，最多保留三位小数')
  return new Date(value).toISOString()
}

// Never let arbitrary ledger labels, exception details, IDs or evidence text enter the report.
function increment(bins, label) {
  bins[typeof label === 'string' && Object.hasOwn(bins, label) ? label : 'other']++
}

function parse(value) {
  try { return JSON.parse(value) ?? {} } catch { throw new Error('审计账本中存在不可解析的记录') }
}

// astra_spend only has local day granularity. Exclude both partial days.
function spendingWindow(from, to) {
  const start = Math.ceil((Date.parse(from) + UTC8) / DAY)
  const end = Math.floor((Date.parse(to) + UTC8) / DAY)
  const day = n => new Date(n * DAY).toISOString().slice(0, 10)
  return { start: day(start), end: day(end), fullDays: Math.max(0, end - start) }
}

function snapshot(dbPath, portfolio, from, to) {
  const { start, end, fullDays } = spendingWindow(from, to)
  const db = new DatabaseSync(dbPath, { readOnly: true, timeout: 3000 })
  try {
    db.exec('PRAGMA query_only = ON; BEGIN')
    const rows = (sql, ...args) => db.prepare(sql).all(portfolio, ...args)
    const autonomous=!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='astra_strategy_sessions'").get()
    // Ledger timestamps use UTC ISO milliseconds. Capture a single WAL snapshot,
    // then release the reader before parsing patrol traces or calculating ratios.
    return {
      // The allocator owns a separate model call even on an idle or failed
      // ballot. Match its receipt by portfolio, clock, issuer and authority.
      sessions: autonomous ? db.prepare(`
        SELECT s.day, s.body, a.body plan
        FROM astra_strategy_sessions s
        LEFT JOIN astra_allocations a ON a.portfolio=s.portfolio AND a.slot=s.slot AND a.authority=s.authority
          AND a.run='strategy/'||s.slot AND json_extract(a.body,'$.issuer')='strategy'
          AND a.at>=s.at AND a.at<?
        WHERE s.portfolio=? AND s.at>=? AND s.at<?`).all(to,portfolio,from,to) : null,
      strategyWindow:{start,end,to},
      checks: rows(`
        SELECT c.at, c.run_id, c.body, p.at patrol_at, p.body patrol
        FROM agenda_cycle_checks c LEFT JOIN dynamic_patrol_runs p
          ON p.portfolio = c.portfolio AND p.run_id = c.run_id AND p.at <= c.at
        WHERE c.portfolio = ? AND c.at >= ? AND c.at < ?
        ORDER BY c.at`, from, to),
      research: rows(`
        SELECT id, body FROM dynamic_research_runs
        WHERE portfolio = ? AND updated_at < ?`, to),
      cards: rows(`
        SELECT id, created_at, updated_at, matter_id, status,
               json_extract(body, '$.statusUpdatedBy') actor
        FROM dynamic_action_prompts
        WHERE portfolio = ? AND created_at >= ? AND created_at < ?`, from, to),
      allocations: rows(`
        SELECT run, body FROM astra_allocations WHERE portfolio = ? AND at < ?`, to),
      log: rows(`
        SELECT l.job, json_extract(l.body, '$.event') event, count(*) n
        FROM astra_log l JOIN astra_jobs j ON j.portfolio = l.portfolio AND j.id = l.job
        WHERE l.portfolio = ? AND l.at >= ? AND l.at < ? AND json_extract(j.body, '$.mode') = 'shadow'
        GROUP BY l.job, event`, from, to),
      fullDays,
      usage: rows(`
        SELECT count(*) days, sum(calls) reservedCalls FROM astra_usage
        WHERE portfolio = ? AND day >= ? AND day < ?`, start, end)[0],
      spend: rows(`
        SELECT day, sum(calls) calls FROM astra_spend
        WHERE portfolio = ? AND day >= ? AND day < ? AND lane IN ('explore','followup')
        GROUP BY day`, start, end)
    }
  } finally {
    try { if (db.isTransaction) db.exec('ROLLBACK') } finally { db.close() }
  }
}

function scheduledChecks(checks) {
  const statuses = { ran: 0, failed: 0, busy: 0, backoff: 0, quiet: 0, inactive: 0, other: 0 }
  const schedule = { expected: null, recorded: 0, completed: 0, failed: 0, other: 0, statuses,
    timeout: 0, interrupted: 0, withSlot: 0, distinctSlots: 0 }
  const slots = new Set(), runs = new Map(), durations = []
  for (const row of checks) {
    const check = parse(row.body)
    if (check.origin !== 'scheduled') continue
    schedule.recorded++
    increment(statuses, check.status)
    if (check.timeout === true) schedule.timeout++
    if (check.interruption && typeof check.interruption === 'object') schedule.interrupted++
    if (Number.isSafeInteger(check.slotMs)) {
      schedule.withSlot++
      slots.add(check.slotMs)
    }
    if (check.status !== 'ran') continue
    if (Number.isFinite(check.durationMs) && check.durationMs >= 0) durations.push(check.durationMs)
    if (row.patrol && nonempty(row.run_id) && !runs.has(row.run_id)) {
      runs.set(row.run_id, { at: row.at, patrolAt: row.patrol_at, patrol: parse(row.patrol) })
    }
  }
  durations.sort((a, b) => a - b)
  const percentile = q => durations[Math.ceil(q * durations.length) - 1] ?? null
  schedule.completed = statuses.ran
  schedule.failed = statuses.failed
  schedule.other = schedule.recorded - statuses.ran - statuses.failed
  schedule.distinctSlots = slots.size
  schedule.latencyMs = { samples: durations.length, p50: percentile(0.5), p95: percentile(0.95) }
  return { schedule, runs }
}

function traceSummary(runs) {
  const evidence = { patrolsWithTrace: 0, patrolsAtTraceLimit: 0, patrolsWithFetch: 0, fetchAttempts: 0,
    fetchOk: 0, parsedFetches: 0, distinctUrls: 0, urlsInMultiplePatrols: 0 }
  const counts = new Map(), refs = new Map()
  const drafts={observed:0,earliestMs:null,latestMs:null,self:0,optional:0,required:0,auto:0,reviewed:0,provisional:0}
  const reads = { attempts:0, ok:0, parsed:0, distinct:0, crossPatrol:0, repeatRef:0, identicalWithinPatrol:0 }
  for (const { patrol } of runs.values()) {
    const trace = array(patrol.trace)
    const first=trace.find(e=>e?.status==='ok' && e.tool==='draft')
    if(first) {
      let note
      try {note=JSON.parse(first.input)} catch { /* truncated trace */ }
      if(Number.isSafeInteger(note?.ms)&&note.ms>=0&&Number.isSafeInteger(note.turn)&&note.turn>0&&
        ['self','optional','required','auto'].includes(note.mode)) {
        drafts.observed++
        drafts[note.mode]++
        drafts.earliestMs=Math.min(drafts.earliestMs??note.ms,note.ms)
        drafts.latestMs=Math.max(drafts.latestMs??note.ms,note.ms)
        if(trace.some(e=>e?.tool==='countercheck'&&e.status==='ok')) drafts.reviewed++
        if(trace.some(e=>e?.tool==='provisional'))drafts.provisional++
      }
    }
    if (trace.length) evidence.patrolsWithTrace++
    if (trace.length >= 60) evidence.patrolsAtTraceLimit++
    const inRun = new Set(), seen = new Set(), queries = new Set()
    for (const item of trace) {
      if (item?.tool==='read') {
        reads.attempts++
        if (item.status!=='ok') continue
        reads.ok++
        let q
        try { q=JSON.parse(item.input) } catch { continue }
        if (!nonempty(q?.ref)) continue
        reads.parsed++
        if (seen.has(q.ref)) reads.repeatRef++
        seen.add(q.ref)
        const key=JSON.stringify(Object.fromEntries(Object.entries(q).sort(([a],[b])=>a.localeCompare(b))))
        if (queries.has(key)) reads.identicalWithinPatrol++
        queries.add(key)
        continue
      }
      if (item?.tool !== 'fetch') continue
      evidence.fetchAttempts++
      if (item.status !== 'ok') continue
      evidence.fetchOk++
      // Failed or shortened trace inputs need not be valid JSON.
      let url
      try { url = JSON.parse(item.input)?.url } catch { continue }
      if (!nonempty(url) || !/^https?:\/\//i.test(url)) continue
      evidence.parsedFetches++
      inRun.add(url)
    }
    if (trace.some(item => item?.tool === 'fetch' && item.status === 'ok')) evidence.patrolsWithFetch++
    for (const url of inRun) counts.set(url, (counts.get(url) ?? 0) + 1)
    for (const id of seen) refs.set(id,(refs.get(id)??0)+1)
  }
  reads.distinct=refs.size
  reads.crossPatrol=[...refs.values()].filter(n=>n>1).length
  if(drafts.observed)evidence.drafts=drafts
  evidence.reads=reads
  evidence.distinctUrls = counts.size
  evidence.urlsInMultiplePatrols = [...counts.values()].filter(n => n > 1).length
  return evidence
}

function patrolSummary(runs, research) {
  const reports = new Map(research.map(row => [row.id, row.body]))
  const deepResearch = { linked: 0, finished: 0, failed: 0, revised: 0, unresolved: 0 }
  const watchFocus = { runs: 0, distinctItems: 0, largestItemRuns: 0 }
  const watches = new Map()
  const patrol = { runs: runs.size, byKernel: { codex: 0, grok: 0, pi: 0, 'pi-cli': 0, other: 0 },
    decisions: { quiet: 0, ask: 0, recommend: 0, other: 0 }, notifyRequested: 0, notified: 0,
    requestWithoutReceipt: 0, notifiedWithoutRequest: 0, withActionCards: 0, withNewClaim: 0, discoveries: 0, newClaims: 0,
    withCountercheck: 0, deepResearch, watchFocus, falseAlerts: null, missedAlerts: null }
  const references = new Map()
  for (const [run, { at, patrolAt, patrol: p }] of runs) {
    increment(patrol.byKernel, p.kernel)
    let report
    if (nonempty(p.deepResearchId)) {
      deepResearch.linked++
      const r = parse(reports.get(p.deepResearchId) ?? '{}')
      if (r.triggeredByCycleId === run && r.finishedAt >= patrolAt && r.finishedAt <= at) {
        if (r.status === 'finished') {
          deepResearch.finished++
          report = r
        } else if (r.status === 'failed') deepResearch.failed++
      }
    }
    const revision = report?.output?.decision
    const revised = revision?.supersedesPatrol === true
    if (revised) deepResearch.revised++
    increment(patrol.decisions, (revised ? revision : p.decision)?.kind)
    const request = revision?.notify === true || (!revised && p.decision?.notify === true)
    const delivered = p.notified === true || report?.notified === true
    if (request) patrol.notifyRequested++
    if (delivered) patrol.notified++
    if (request && !delivered) patrol.requestWithoutReceipt++
    if (delivered && !request) patrol.notifiedWithoutRequest++
    const claims = array(p.discoveries).filter(d => d?.isNewOutOfScope === true).length
    patrol.discoveries += array(p.discoveries).length
    patrol.newClaims += claims
    if (claims) patrol.withNewClaim++
    if (array(p.trace).some(t => t?.tool === 'countercheck' && t.status === 'ok')) patrol.withCountercheck++
    const items = new Set(array(p.watchChanges).filter(c => c?.op === 'upsert' && nonempty(c.id)).map(c => c.id))
    if (items.size) watchFocus.runs++
    for (const id of items) {
      const n = (watches.get(id) ?? 0) + 1
      watches.set(id, n)
      watchFocus.largestItemRuns = Math.max(watchFocus.largestItemRuns, n)
    }
    let hasCard = false
    for (const [source, time] of [[p, patrolAt], [report, report?.finishedAt]]) {
      for (const id of array(source?.actionPromptIds)) {
        if (!nonempty(id)) continue
        hasCard = true
        if (!references.has(id)) references.set(id, new Set())
        references.get(id).add(time)
      }
    }
    if (hasCard) patrol.withActionCards++
  }
  deepResearch.unresolved = deepResearch.linked - deepResearch.finished - deepResearch.failed
  watchFocus.distinctItems = watches.size
  return { patrol, references }
}

function actionSummary(cards, references, to) {
  const actions = { referenced: references.size, created: 0, censored: 0, known: 0, ownerUpdated: 0,
    ownerDone: 0, brainDone: 0, byStatus: { draft: 0, copied: 0, in_progress: 0, blocked: 0,
      done: 0, superseded: 0, other: 0 }, distinctMatters: 0, largestMatterCards: 0, verifiedOutcomes: null }
  const matters = new Map()
  for (const card of cards) {
    // A refresh overwrites source_run_id. A creation shares its immutable timestamp
    // with the originating patrol or research report in applyActionPromptOutputs.
    if (!references.get(card.id)?.has(card.created_at)) continue
    actions.created++
    if (nonempty(card.matter_id)) {
      const n = (matters.get(card.matter_id) ?? 0) + 1
      matters.set(card.matter_id, n)
      actions.largestMatterCards = Math.max(actions.largestMatterCards, n)
    }
    if (!(card.updated_at >= card.created_at && card.updated_at < to)) {
      actions.censored++
      continue
    }
    actions.known++
    increment(actions.byStatus, card.status)
    if (card.actor === 'user') actions.ownerUpdated++
    if (card.status === 'done' && card.actor === 'user') actions.ownerDone++
    if (card.status === 'done' && card.actor === 'brain') actions.brainDone++
  }
  actions.distinctMatters = matters.size
  return actions
}

function independentAllocation(sessions,{start,end,to}) {
  if(!sessions) return undefined
  const status={allocated:0,idle:0,failed:0,stale:0,incomplete:0,other:0}
  const out={sessions:sessions.length,status,matched:0,grants:0,cap:0,reserveReview:0,
    outsideCap:0,deferrals:0,shelved:0,fullDayDebits:0}
  for(const row of sessions) {
    const s=parse(row.body)
    if(row.day>=start&&row.day<end)out.fullDayDebits++
    // A later verdict must not leak into an earlier audit.
    const done=Number.isFinite(Date.parse(s.ended))&&Date.parse(s.ended)<Date.parse(to)
    const state=done?s.status:'incomplete'
    increment(status,state)
    if(!['allocated','idle'].includes(state)||!row.plan)continue
    const plan=parse(row.plan).plan
    if(!Array.isArray(plan?.grants))continue
    out.matched++
    out.deferrals+=array(plan.defer).length
    out.shelved+=array(plan.shelve).length
    for(const g of plan.grants) {
      if(!Number.isSafeInteger(g?.calls)||g.calls<=0) continue
      out.grants++
      out.cap+=g.calls
      if(g.review===true)out.reserveReview++
      if(Number.isSafeInteger(g.outsideCalls)&&g.outsideCalls>=0&&g.outsideCalls<=g.calls)
        out.outsideCap+=g.outsideCalls
    }
  }
  return out
}

function strategySummary({ log, allocations, fullDays, usage, spend, sessions, strategyWindow }, runs) {
  // Already grouped by (job, event), so repeated reviews count one job.
  const jobs = new Set(log.map(row => row.job))
  const jobCount = event => log.filter(row => row.event === event).length
  const events = event => log.reduce((n, row) => n + (row.event === event ? row.n : 0), 0)
  const plans = allocations.filter(row => runs.has(row.run)&&parse(row.body).issuer!=='strategy')
  let grantedCalls = 0
  for (const plan of plans) {
    for (const grant of array(parse(plan.body).plan?.grants)) {
      if (Number.isSafeInteger(grant?.calls) && grant.calls >= 0) grantedCalls += grant.calls
    }
  }
  return {
    jobs: jobs.size, modelEvents: events('model'), invalidEvents: events('invalid'),
    reviewJobs: jobCount('review'), rethinkJobs: jobCount('rethink'), relateJobs: jobCount('relate'),
    decisionJobs: jobCount('decision'), visionJobs: jobCount('vision'), quietJobs: jobCount('quiet'),
    failedJobs: jobCount('failed'), allocations: plans.length, grantedCalls,
    handoverJobs:jobCount('handover'),handovers:events('handover'),
    independent:independentAllocation(sessions,strategyWindow),
    fullDays, allModes: { days: usage.days, reservedCalls: usage.reservedCalls }, spendDays: spend.length,
    reservedCalls: spend.length ? spend.reduce((n, row) => n + row.calls, 0) : null
  }
}

/** Public aggregate. Never includes portfolio names, raw event labels or per-row data. */
export function auditField({ dbPath, portfolio = 'personal', from, to }) {
  from = instant(from)
  to = instant(to)
  if (to <= from) throw new RangeError('结束时间须晚于开始时间')
  const data = snapshot(dbPath, portfolio, from, to)
  const { schedule, runs } = scheduledChecks(data.checks)
  const { patrol, references } = patrolSummary(runs, data.research)
  return {
    window: { from, to }, schedule, patrol,
    actions: actionSummary(data.cards, references, to),
    strategy: strategySummary(data, runs),
    evidence: traceSummary(runs),
    limits: [
      '按定时检查入账时间取左闭右开区间。完成指 ran，耗时只统计有记录的完成项，分位取最近秩。超时和中断标记可重叠。缺历史排班，无法推算应跑次数。',
      '巡查按完成记录关联的动态运行去重。决策采用当轮有效修订，显式提醒请求合并巡查和关联研究。高优先级研究可能另行通知。发送仅表示宿主回报成功，缺收件、误报和漏报真值。',
      '范围外发现由模型自报。取证只统计巡查保留的工具轨迹，最多 60 项。跨轮重复按成功抓取中可解析的完整网址精确匹配，无法判断是否浪费或形成新洞见。',
      '关注项集中度只统计提议新增或更新且带显式标识的巡查，每项每轮计一次。重复维护未必意味着重复建议，提议也未必生效。',
      '关联卡涵盖更新。新卡按关联时间与创建时间一致且在窗口内计，同题按事项标识。状态只看新卡，窗口后更新的卡列为未知。用户或主脑标记均无法独立证明实际收益。',
      ...(data.sessions?['独立分配按开始时刻计一次预扣。只认截止前同一时段、授权和来源的回执。拨款上限、已预留复核、执行事件和实际预扣分别统计。独立分配预扣包含在总账中，未计入研究分账。']:[]),
      '战略任务按窗口内有日志的影子研究去重，各事件可重叠，不保证源自同轮巡查。分配是关联巡查授权，模型事件是日志条数。预扣按有记录的东八区完整自然日分别统计影子分账和含手动的全模式总账，两者不可相加。'
    ]
  }
}
