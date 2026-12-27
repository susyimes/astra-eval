import { esc as e, clockCN } from './page.mjs'
import { draftNote } from './drafts.mjs'
import { arms } from './core.mjs'

const title={astra:'主脑',direct:'直答',tie:'相当',neither:'均不采用',mixed:'评审有分歧',single:'仅一份评分',unrated:'未盲评'}
const why={timeout:'超时',quota:'额度限制',malformed:'结果格式无效',kernel:'内核报错',input_drift:'输入变化',unknown:'未完成'}
const short=(a)=>a?.ok?Math.round(a.seconds)+' 秒':!a?'尚未交卷':why[a.issue]||a.issue||'未完成'
function answer(a,arm) {
  const header=`<div class="eyebrow">${title[arm]} · ${e(short(a))}${a?.turns?' · '+a.turns+' 轮':''}</div>`
  if (!a?.ok) return `<article class="answer failed">${header}<h4>未交付有效判断</h4><p>不参加本题盲选，仍计入交付率。${draftNote(a)}${a?.operations?.length?'留存 '+a.operations.length+' 次观察操作。':''}</p></article>`
  const d=a.decision
  const review=arm==='astra'?'<p class="muted">观察操作 '+(a.operations?.length??0)+' 次　'+draftNote(a)+
    (a.review==='ok'?'独立复判有成功记录':a.review==='failed'?'独立复判未完成':'未记录独立复判')+'</p>':''
  const pieces=[['行动',d.actionPlan],['反方理由',d.strongestObjection],['改判条件',d.wouldReconsider],['预期',d.expected],['复查',d.revisitQuestion],['复查时间',d.revisitAt],['提醒理由',d.notifyReason]]
  return `<article class="answer">${header}<h4>${e(d.headline)}</h4>
    <p class="plain">${e(d.summary)}</p><div class="pill">${d.notify?'建议即时提醒':'不主动打扰'}</div>${review}
    <details><summary>行动与改判依据</summary>${pieces.filter(([,s])=>s).map(([k,x])=>`<b>${k}</b><p class="plain">${e(x)}</p>`).join('')}</details></article>`
}
function reasoning(v) {
  return `<div class="vote"><b>${e(v.reviewer)}　·　${e(title[v.pick])}</b>
    <span class="muted">　A 为${title[v.first]}，B 为${v.first==='astra'?'直答':'主脑'}</span><p>${e(v.why)}</p>
    <p class="muted">${arms.map(a=>title[a]+'　'+v[a].scores.join(' / ')).join('　　 ')}</p>
    ${arms.map(a=>v[a].error?`<p class="warning">${title[a]}的严重错误　${e(v[a].error)}</p>`:'').join('')}</div>`
}
function caseLabel(c,labels) {return labels?.[c.id] || c.question}
function caseDetails(r,c,index,labels,vis) {
  const valid=r.astra?.ok&&r.direct?.ok
  const pick=valid?title[r.pick]:(r.astra?.ok||r.direct?.ok?'仅一方交卷':'无可比答卷')
  const badge=valid?r.pick:'missing'
  const abnormal=!valid||r.pick==='mixed'||r.pick==='neither'||r.votes.some(v=>v.astra.error||v.direct.error)
  return `<details class="case" data-alert="${abnormal?'1':'0'}">
    <summary><span class="num">${String(index+1).padStart(2,'0')}</span>
    <b>${e(caseLabel(c,labels))}</b>
    <span class="duration">${e(short(r.astra))}　/　${e(short(r.direct))}</span>
    <span class="badge ${badge}">${e(pick)}</span></summary>
    <div class="case-inner"><small>${e(clockCN(c.now))} · 东八区模拟时点　${vis?`主脑开场可见 ${vis.visible} / ${vis.total} 条原话和回执`:''}</small>
    <h3>${e(c.question)}</h3>
    <details class="evidence"><summary>证据和评分要点</summary>${c.records.map(rec=>`<article><b>${e(rec.project)} · 请求 ${clockCN(rec.at)} · 回执 ${clockCN(new Date(Date.parse(rec.at)+60000).toISOString())}</b><p>本人　${e(rec.request)}</p><p>回执　${e(rec.result)}</p></article>`).join('')}
    <h4>评分时关注</h4><ul>${c.rubric.signals.map(s=>`<li>${e(s)}</li>`).join('')}</ul>
    <h4>需要追查的错误</h4><ul>${c.rubric.critical.map(s=>`<li>${e(s)}</li>`).join('')}</ul><p>${e(c.rubric.change)}</p></details>
    <div class="two">${answer(r.astra,'astra')}${answer(r.direct,'direct')}</div>
    ${r.votes.map(reasoning).join('')}</div></details>`
}
function judges(s,manifest,labels) {
  if (!s.reviewers.length) return ''
  const details=s.groups.flatMap(g=>{
    if (!g.contrasts.length) return []
    const subset=g.ids.map(id=>caseLabel(manifest.cases.find(c=>c.id===id),labels)).join(' / ')
    return [`<h4>${e(subset)}</h4>`+g.contrasts.map(r=>{
      const meta=s.rows.find(x=>x.id===r.ids[0])?.votes.find(v=>v.reviewer===r.reviewer)
      return `<div class="vote"><b>${e(r.reviewer)}　主脑 ${r.astra} / 直答 ${r.direct}</b>
        <span class="muted">　A 为${title[meta?.first]||'未知'}</span><p>${e(r.why)}</p></div>`
    }).join('')]
  })
  return `<details class="panel detail-card"><summary>评审一致性和成对改判</summary>
    ${s.reviewers.map(x=>`<p><b>${e(x.reviewer)}</b>　${x.n} 题，选主脑 ${x.picks.astra} 次，直答 ${x.picks.direct} 次，相当 ${x.picks.tie} 次，均不采用 ${x.picks.neither} 次。偏好首位 ${x.firstWins} 次、次位 ${x.secondWins} 次。</p>`).join('')}
    ${s.agreement.filter(x=>x.n).map(x=>`<p class="muted">${e(x.a)} 与 ${e(x.b)} 在 ${x.n} 道共评题中有 ${x.same} 道选择一致。其中 ${x.reversed} 道交换了展示顺序，${x.sameReversed} 道一致。</p>`).join('')}
    <p>至少一位评审指出严重问题的题目中，主脑 ${s.quality.astra.seriousAny} 道，直答 ${s.quality.direct.seriousAny} 道。至少两位指出的分别为 ${s.quality.astra.seriousBoth} 道和 ${s.quality.direct.seriousBoth} 道。</p>
    ${details.join('')}</details>`
}

export { caseLabel,caseDetails,judges,title,answer,short }
