import { esc as e, clockCN } from './page.mjs'
import { realChoices, blindChoices, outcomeChoices } from './owner.mjs'

function legend(k,desc,n) {return `<li><span><i class="dot ${k}"></i>${desc}</span><b>${n}</b></li>`}
function meter(r) {
  const seq=['monitor','choice','opening'].flatMap(type=>Array(r.shared[type]).fill(type))
  const dots=Array.from({length:r.n},(_,i)=>`<i class="${seq[i]||'unknown'}"></i>`).join('')
  return `<aside class="distribution panel"><div class="eyebrow">正式巡查 · 独立判读</div>
    <div class="total"><strong>${r.n}</strong> 轮最终判断</div>
    <div class="segments" aria-hidden="true">${dots}</div><ul class="legend">
    ${legend('monitor','跟进与纠偏',r.shared.monitor)}
    ${legend('choice','有代价的取舍',r.shared.choice)}
    ${legend('opening','可验证的新方向',r.shared.opening)}
    ${seq.length<r.n?legend('unknown','评审分歧',r.n-seq.length):''}</ul>
    <p class="muted">${r.readers.length} 位独立模型评审，${r.agreement.role}/${r.n} 轮分类一致</p></aside>`
}
function metric(title,value,note,accent='') {
  return `<div class="metric ${accent}"><span>${e(title)}</span><strong>${e(value)}</strong><small>${e(note)}</small></div>`
}
function hero(field,editor,summary,overall) {
  const r=field?.ratings
  const title=editor.title || (field ? '从实际判断看主脑表现' : '主脑在什么情况下更有用？')
  const intro=editor.subtitle || (field ? '这里分别记录巡查结果、判断内容和后续反馈。' : '用相同的托付和事件记录，比较归档巡查与同一配置的单次直答。')
  const stamp=field?`截至 ${clockCN(field.current.window.to)} · 北京时间`:'本机封存 · 同题对照'
  return `<div class="hero ${r?'':'no-aside'}"><div class="hero-copy">
    <div class="eyebrow"><i class="dot choice"></i>${e(stamp)}</div>
    <h1>${e(title)}</h1><p class="lead">${e(intro)}</p>
    <div class="hint">${e(editor.hint||'判断质量、交付速度和实际帮助分开计算。')}</div></div>
    ${r?meter(r):''}</div>`+
    (field?`<div class="metrics">
    ${metric('正式调度完成',field.current.schedule.completed+' / '+field.current.schedule.recorded,'按有记录的检查计数')}
    ${metric('即时提醒',field.current.patrol.notified+' 次',field.delivered.included+' 轮另被收入简报')}
    ${overall?metric('主脑原题交卷',overall.delivered.astra+' / '+overall.n,'直答 '+overall.delivered.direct+' / '+overall.n+'　复测另计'):metric('首套题双方交卷',summary?summary.paired+' / '+summary.n:'未测试',summary?'两边均提交有效答卷':'本次只看正式账本')}
    ${metric('能归因的实际收益','未知','手动收口不能证明改变决策','warm')}
    </div>`:'')
}
function compare(field) {
  const windows=[field.earlier,field.current,field.week]
  const table=[
    ['检查完成 / 入账',w=>w.schedule.completed+' / '+w.schedule.recorded],
    ['超时标记',w=>w.schedule.timeout],
    ['有效巡查',w=>w.patrol.runs],
    ['静默 / 建议 / 提问',w=>[w.patrol.decisions.quiet,w.patrol.decisions.recommend,w.patrol.decisions.ask].join(' / ')],
    ['即时通知成功回执',w=>w.patrol.notified],
    ['新卡 / 用户标完成',w=>w.actions.created+' / '+w.actions.ownerDone],
    ['有成功外部抓取的巡查',w=>w.evidence.patrolsWithFetch],
    ['成功抓取 / 尝试',w=>w.evidence.fetchOk+' / '+w.evidence.fetchAttempts],
    ['完成深研 / 改写当轮',w=>w.patrol.deepResearch.finished+' / '+w.patrol.deepResearch.revised],
    ['自报范围外发现 / 全部',w=>w.patrol.newClaims+' / '+w.patrol.discoveries],
    ['完成耗时中位数',w=>w.schedule.latencyMs.p50==null?'—':Math.round(w.schedule.latencyMs.p50/1000)+' 秒'],
    ['完成耗时 P95',w=>w.schedule.latencyMs.p95==null?'—':Math.round(w.schedule.latencyMs.p95/1000)+' 秒']
  ]
  const labels=['前一等长时段','当前窗口','近 7 天']
  return `<details class="panel detail-card"><summary>展开正式运行对照表</summary>
    <div class="scroll"><table><thead><tr><th>调度账本</th>${labels.map(x=>`<th>${x}</th>`).join('')}</tr></thead>
    <tbody>${table.map(([label,value])=>`<tr><td>${label}</td>${windows.map(w=>`<td>${e(value(w))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    ${windows.map((w,i)=>`<p class="muted"><b>${labels[i]}</b>　${clockCN(w.window.from)} 至 ${clockCN(w.window.to)}　
      ${Object.entries(w.patrol.byKernel).filter(([,n])=>n).map(([k,n])=>`${e(k)} × ${n}`).join('，')||'无有效巡查'}</p>`).join('')}
    <p class="muted">不同日期的任务、托付、代码和内核可能同时变化。这里不能把前后差异归因于模型切换。7 天与两个短窗口重叠。</p></details>`
}
function independentDetails(c) {
  const a=c.strategy.independent,d=c.evidence.drafts
  if(!a&&!d)return ''
  const blocks=[]
  if(a){
    const s=a.status
    blocks.push(`独立分配调用 ${a.sessions} 次，决定投入 ${s.allocated} 次，主动留空 ${s.idle} 次。失败 ${s.failed} 次，失效 ${s.stale} 次，截止时尚无完整回执 ${s.incomplete} 次。`)
    if(a.matched)blocks.push(`核对到 ${a.matched} 份分配单，授权 ${a.grants} 项研究，合计上限 ${a.cap} 次，其中 ${a.reserveReview} 项显式预留复核。这是额度安排，实际扣费另计。`)
    if(c.strategy.handovers)blocks.push(`${c.strategy.handoverJobs} 项研究有 ${c.strategy.handovers} 次假设交接。交接本身不会立项。`)
  }
  if(d)blocks.push(`巡查有 ${d.observed} 轮记录完整初稿，自查 ${d.self} 轮，实际取得复判回执 ${d.reviewed} 轮，保留待核稿 ${d.provisional} 轮。首次成稿`+
    (d.observed===1?'约 '+Math.round(d.earliestMs/1000)+' 秒。':'用时 '+Math.round(d.earliestMs/1000)+' 至 '+Math.round(d.latestMs/1000)+' 秒。'))
  return '<div class="callout"><strong>资源与交接</strong>'+blocks.map(s=>'<p>'+e(s)+'</p>').join('')+'</div>'
}
function fieldSection(field,editor) {
  const {current:c,week:w,ratings:r,independent:i}=field
  const s=c.strategy, f=c.patrol.watchFocus, a=w.actions
  const same=r?.readers.map(t=>t.falsifiable)
  const conditional=same?Array.from(new Set(same)).join('、'):''
  const research=c.patrol.deepResearch
  return `<section id="field"><div class="eyebrow">01　真实表现</div><h2>她在什么地方做出了判断？</h2>
  <p class="deck">${clockCN(c.window.from)} 至 ${clockCN(c.window.to)}，北京时区。${r?`首轮评审一致认出 ${r.shared.bridge} 次跨项目联系。写清“看到什么就改做什么”的判断，各自认出 ${conditional} 轮。${e(editor.bridge||'')}`:''}</p>
  <div class="two field-grid">
    <article class="panel"><div class="eyebrow">独立研究</div><h3>哪些想法进入了建议？</h3>
    <ul class="lined">
    <li><span>实际有模型调用的后台任务</span><b>${i.withModel}</b></li>
    <li><span>发生独立重选的任务</span><b>${s.rethinkJobs}</b></li>
    <li><span>有语义关联 / 记忆回查记录</span><b>${s.relateJobs} / ${i.withRecall}</b></li>
    <li><span>既有重选又有静默结案</span><b>${i.withRethinkAndQuiet}</b></li>
    <li><span>既调用模型又有决策事件</span><b>${i.withModelAndDecision}</b></li>
    </ul><p class="muted">按有日志的研究任务统计，事件可重叠。另有 ${research.finished} 次巡查关联深研，其中 ${research.revised} 次替换当轮结论。后台研究与巡查分别计数。</p></article>
    <article class="panel"><div class="eyebrow">近 7 天的行动卡</div><h3>谁把事情标成了完成？</h3>
    <ul class="lined"><li><span>定时巡查新增卡片</span><b>${a.created}</b></li>
    <li><span>后来被替代</span><b>${a.byStatus.superseded}</b></li>
    <li><span>由主脑标完成</span><b>${a.brainDone}</b></li>
    <li><span>由本人标完成</span><b>${a.ownerDone}</b></li></ul>
    <p class="muted">窗口结束后再更新、无法还原当时状态的有 ${a.censored} 张。阅读、采纳、拒绝和最终收益需要分别取证。</p></article></div>
    ${independentDetails(c)}<div class="callout"><strong>集中度</strong><p>同一关注项在 ${f.largestItemRuns}/${c.patrol.runs} 轮中被提议更新。共有 ${f.distinctItems} 个带标识的关注项。维护同一项可能有新证据，不足以判定重复打扰。</p></div>
    ${c.evidence.reads?`<div class="callout"><strong>材料复查</strong><p>共 ${c.evidence.reads.attempts} 次读取，${c.evidence.reads.ok} 次成功。能解析的 ${c.evidence.reads.parsed} 次读取涉及 ${c.evidence.reads.distinct} 个来源标识，其中 ${c.evidence.reads.crossPatrol} 个跨轮重访。同轮重读相同来源 ${c.evidence.reads.repeatRef} 次，参数完全相同的有 ${c.evidence.reads.identicalWithinPatrol} 次。分段取证也会重读同一来源。</p></div>`:''}
    ${editor.trace?`<div class="callout"><strong>归因核查</strong><p>${e(editor.trace)}</p></div>`:''}
    ${compare(field)}
    ${field.notes?.length?`<h3 class="subhead">从现场回看</h3><div class="two notes">${field.notes.map(x=>`<article class="panel"><div class="eyebrow">${e(x.at)}</div>
      <h3>${e(x.title)}</h3><p>${e(x.observed)}</p><p class="caveat">${e(x.limit)}</p><span class="muted">${e(x.source)}</span></article>`).join('')}</div>`:''}
  </section>`
}
function feedbackSection(feedback) {
  if(!feedback) return ''
  const choices={...blindChoices,astra:'主脑',direct:'直答'}
  const table=(rs,labels)=>Object.entries(rs).map(([k,n])=>`${e(labels[k])} ${n}`).join('　')||'暂无'
  return `<section id="feedback"><div class="eyebrow">仅限本机</div><h2>本人的反馈</h2>
    <p>真实经历　${table(feedback.actual,realChoices)}</p><p>后续结果　${table(feedback.outcomes,outcomeChoices)}</p>
    <p>模拟偏好　${table(feedback.blind,choices)}</p><p class="muted">每条取最近一次导入的选择。这是本人自报，未做因果验证。</p></section>`
}

export { hero, metric, fieldSection, feedbackSection }
