import { ensure } from './core.mjs'
import { median } from './stats.mjs'
import { esc as e, fmt } from './page.mjs'

function slices(study,bins) {
  const {stats}=study
  const ids=bins.flatMap(x=>x.ids)
  ensure(ids.length===stats.n && new Set(ids).size===ids.length && stats.rows.every(r=>ids.includes(r.id)),'Cohorts must cover each planned case exactly once')
  return bins.map(({name,ids})=>{
    const rows=stats.rows.filter(r=>ids.includes(r.id))
    ensure(rows.length,'Empty cohort')
    const result=arm=>{
      const entries=rows.map(r=>r[arm]).filter(Boolean)
      const ok=entries.filter(x=>x.ok)
      return {n:rows.length,answered:ok.length,timeout:entries.filter(x=>x.issue==='timeout').length,
        seconds:median(ok.map(x=>x.seconds)),operations:median(entries.map(x=>x.operations?.length).filter(Number.isFinite)),
        countercheck:ok.filter(x=>x.review==='ok').length,reviewFailed:ok.filter(x=>x.review==='failed').length,
        notify:ok.filter(x=>x.decision?.notify).length}
    }
    return {name,astra:result('astra'),direct:result('direct')}
  })
}
function sliceTable(study,bins) {
  if(!bins) return ''
  const by=slices(study,bins)
  return `<div class="cohort panel pad"><div class="scroll"><table><thead><tr><th>按题型查看</th><th>主脑交卷</th><th>直答交卷</th><th>主脑超时</th><th>主脑完成复判</th><th>主脑操作中位数</th></tr></thead>
  <tbody>${by.map(({name,astra:a,direct:d})=>`<tr><td>${e(name)}</td><td>${a.answered} / ${a.n}</td><td>${d.answered} / ${d.n}</td><td>${a.timeout}</td><td>${a.answered?a.countercheck+' / '+a.answered:'—'}</td><td>${fmt(a.operations)}</td></tr>`).join('')}</tbody></table></div>
  <p class="muted">按题意事后分组，覆盖每题一次。操作数包括已留存的失败尝试。复判指有效答卷中首次独立核对有成功记录，未做复判不直接扣分。</p></div>`
}
function panelSection(field,panel) {
  if (!panel) return ''
  ensure(panel.split===field.current.window.from && panel.from===field.earlier.window.from &&
    panel.to===field.current.window.to && panel.current?.n===field.current.patrol.runs &&
    panel.earlier?.n===field.earlier.patrol.runs,'Masked panel does not match ledger windows')
  const line=(label,t)=>`<tr><td>${label}</td><td>${t.n}</td><td>${t.readers.map(x=>x.monitor).join(' / ')}</td><td>${t.readers.map(x=>x.choice).join(' / ')}</td><td>${t.readers.map(x=>x.opening).join(' / ')}</td><td>${t.agreement.role} / ${t.n}</td></tr>`
  return `<details class="panel detail-card"><summary>隐藏内核和前后分组后，结论稳不稳？</summary>
    <p>另请 ${panel.current.readers.length} 位独立模型评审重读 ${panel.current.n+panel.earlier.n} 份混排判断。下表按评审顺序列出各自统计。</p>
    <div class="scroll"><table><thead><tr><th>入账窗口</th><th>轮数</th><th>跟进</th><th>取舍</th><th>新方向</th><th>分类一致</th></tr></thead>
    <tbody>${line('等长前窗',panel.earlier)}${line('当前窗口',panel.current)}</tbody></table></div>
    <p class="muted">独立于首轮分类。仅展示决策内容，移除内核标签和显式时间分组，正文中的语言、事件和日期仍可能暗示来源。各窗任务不同，不能推断因果。</p></details>`
}

export { slices,sliceTable,panelSection }
