import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync, linkSync, unlinkSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'

export const ROOT = fileURLToPath(new URL('../', import.meta.url))
export const DEFAULT_ASTRA = resolve(ROOT, '../god-core-agent')
export const arms = ['astra', 'direct']
export const read = file => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''))
export const stable = value => JSON.stringify(value, (_, v) =>
  v && typeof v === 'object' && !Array.isArray(v) && !Buffer.isBuffer(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v)
export const hash = x => createHash('sha256').update(Buffer.isBuffer(x) ? x : stable(x)).digest('hex')
export function ensure(condition, message) {
  if (!condition) throw new Error(message)
}
export function name(s) {
  ensure(typeof s === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(s) &&
    !/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s), 'Invalid identifier: ' + s)
  return s
}
export const runPath = id => join(ROOT, 'runs', name(id))
export function save(file, obj) {
  mkdirSync(dirname(file), {recursive:true})
  const tmp = file + '.' + randomUUID() + '.tmp'
  writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', {encoding:'utf8', flag:'wx', mode:0o600})
  try { linkSync(tmp, file) } finally { unlinkSync(tmp) }
}
export function freeze(file, value) {
  if (!existsSync(file)) {
    try { save(file, value) } catch (e) { if (e.code !== 'EEXIST') throw e }
  }
  ensure(hash(read(file)) === hash(value), 'Frozen inputs differ. Choose a new run: ' + file)
}
export function timestamp(s) {
  ensure(typeof s === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(s)
    && Number.isFinite(Date.parse(s)), 'Expected ISO timestamp with offset')
  ensure(new Date(s.slice(0,10)).toISOString().slice(0,10) === s.slice(0,10), 'Invalid calendar date')
  return new Date(s).toISOString()
}
export const asScenario = c => ({
  now:timestamp(c.now), focus:c.question,
  rows:c.records.map(r => [r.project, timestamp(r.at), r.request, r.result])
})
function prose(s) { ensure(typeof s === 'string' && s.trim() && s.length <= 5000, 'Empty or oversized text') }
function exact(value, keys) {
  ensure(value && typeof value === 'object' && Object.keys(value).sort().join('|') === keys.split(' ').sort().join('|'), 'Unexpected fields. Expected ' + keys)
}
export function validate(cases) {
  ensure(Array.isArray(cases) && cases.length, 'No cases')
  const ids = new Set(), inputs = new Set(), pairs = new Map()
  for (const c of cases) {
    exact(c, 'id pair now question records rubric')
    name(c.id)
    ensure(!ids.has(c.id), 'Duplicate id: ' + c.id)
    ids.add(c.id)
    const now = Date.parse(timestamp(c.now))
    prose(c.question)
    ensure(Array.isArray(c.records) && c.records.length >= 2, 'Not enough evidence')
    let prev = -Infinity
    for (const r of c.records) {
      exact(r, 'at project request result')
      const at = Date.parse(timestamp(r.at))
      ensure(at >= prev && at + 60000 <= now, 'Out of order or future evidence: ' + c.id)
      prev = at
      ;[r.request,r.result,r.project].forEach(prose)
    }
    exact(c.rubric, 'critical signals change')
    for (const key of ['critical','signals']) {
      ensure(Array.isArray(c.rubric[key]) && c.rubric[key].length, key)
      c.rubric[key].forEach(prose)
    }
    prose(c.rubric.change)
    const digest = hash(asScenario(c))
    ensure(!inputs.has(digest), 'Duplicate evidence and question')
    inputs.add(digest)
    if (c.pair !== null) {
      name(c.pair)
      pairs.set(c.pair, [...(pairs.get(c.pair) || []), c])
    }
  }
  for (const [group, items] of pairs) {
    ensure(items.length === 2, 'Expected exactly two variants: ' + group)
    const [a,b] = items.map(asScenario)
    ensure(a.now === b.now && a.focus === b.focus && a.rows.length === b.rows.length,
      'Mismatched pair context: ' + group)
    const delta = a.rows.filter((r,i) => hash(r) !== hash(b.rows[i]))
    ensure(delta.length === 1, 'Expected one changed record: ' + group)
  }
  return cases
}
export function loadCases(spec, root=ROOT) {
  const sets = spec.split(',').map(name)
  return validate(sets.flatMap(s => read(join(root,'cases',s + '.json'))))
}
export function groupCases(cases) {
  return [...Map.groupBy(cases, c => c.pair === null ? 'case-' + c.id : 'pair-' + c.pair).values()]
}
export const attemptFile = (dir,id,arm) => join(dir,'answers',name(id) + '.' + name(arm) + '.json')
export function loadRun(dir) {
  const m = read(join(dir, 'manifest.json'))
  validate(m.cases)
  ensure(hash(m.cases) === m.caseHash, 'Case snapshot corrupted')
  return m
}
export function resultFor(dir,m,c,arm) {
  const file = attemptFile(dir, c.id, arm)
  if (!existsSync(file)) return null
  const a = read(file)
  ensure(a.manifest === hash(m) && a.id === c.id && a.arm === arm && a.digest === hash(a.result), 'Attempt does not match this run')
  return a.result
}
