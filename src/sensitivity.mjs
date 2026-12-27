import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { ensure,hash,read,save } from './core.mjs'
import { checkedKey,decode } from './blind.mjs'
import { summarise } from './stats.mjs'

// Keep other protocols and readers separate. The answer rows stay immutable.
export function inspectSensitivity(dir,study,{tags,readings}) {
  ensure(tags.length===2 && readings.length===2 && tags[0]!==tags[1],'Two distinct orders required')
  const keys=tags.map(t=>checkedKey(dir,t))
  const [a,b]=keys
  ensure(keys.every(k=>k.revision===3) && a.seed===b.seed && a.reverse!==b.reverse &&
    a.key.length===b.key.length && a.key.every((x,i)=>x.id===b.key[i].id && x.A===b.key[i].B),'Order control failed')
  const ids=new Set(a.key.map(x=>x.id))
  const primary=study.stats.rows.filter(r=>r.votes.length>=2)
  ensure(primary.length===ids.size && primary.every(r=>ids.has(r.id)),'Rescore all previously scored questions')
  const results=study.stats.rows.map(r=>({id:r.id,astra:r.astra,direct:r.direct}))
  const reviews=keys.map((k,i)=>({reviewer:'mask-'+(i+1),...decode(readings[i],k)}))
  const s=summarise(study.manifest.cases,results,reviews)
  return {n:s.scored,main:study.stats.voteTally,masked:s.voteTally,
    same:s.rows.filter(r=>ids.has(r.id)&&primary.find(x=>x.id===r.id).pick===r.pick).length,
    digest:hash([keys,readings]),results:s.rows.filter(r=>ids.has(r.id)).map(r=>({id:r.id,pick:r.pick}))}
}
export function loadSensitivity(dir,study) {
  const file=join(dir,'sensitivity.json')
  if(!existsSync(file)) return null
  const data=read(file)
  ensure(hash([data.tags,data.readings])===data.digest,'Sensitivity record changed')
  return inspectSensitivity(dir,study,data)
}
export function saveSensitivity(dir,study,tags,files) {
  const readings=files.map(path=>read(path))
  const data={tags,readings,digest:hash([tags,readings])}
  const result=inspectSensitivity(dir,study,data)
  save(join(dir,'sensitivity.json'),data)
  return result
}
export function sensitivitySection(result) {
  if(!result) return ''
  const line=(name,v)=>`<tr><td>${name}</td><td>${v.astra}</td><td>${v.direct}</td><td>${v.tie}</td><td>${v.neither}</td><td>${v.mixed}</td></tr>`
  return `<details class="detail-card panel"><summary>复查时间统一格式后，偏好有变化吗？</summary>
    <p>首轮答卷里的复查时间存在固定格式差异。把有效时间都换成东八区后，请另外两位评审按相反顺序重读同一批 ${result.n} 道题。两次逐题多数结果一致的有 ${result.same} 道，包括两次都未形成多数的情况。</p>
    <div class="scroll"><table><thead><tr><th>匿名评审</th><th>主脑</th><th>直答</th><th>相当</th><th>均不采用</th><th>分歧</th></tr></thead>
      <tbody>${line('首次',result.main)}${line('统一后',result.masked)}</tbody></table></div>
    <p class="muted">复评单列。展示格式和评审都改变了，不能只把差异归因于时间格式。语气、篇幅仍可能暗示来源。</p></details>`
}
