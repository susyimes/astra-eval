import {esc as e} from './page.mjs'
import {ensure,hash} from './core.mjs'

const topics={answered:'回应',partial:'部分回应',different:'转向别题',absent:'缺答'}
const choices={prior:'原版',candidate:'新版',tie:'并列',unknown:'无法比较'}
export function strategySection(data,labels=[],notes=[]) {
  if(!data)return ''
  const judged=data.rows.every(r=>r.reviews.length===2)
  const side=(label,s,reviews)=>`<tr><td>${label}</td><td>${s.calls}</td>
    <td>${s.delivered} / ${s.attempts}</td><td>${s.reviewed}</td><td>${s.timedOut}</td>
    <td>${s.opportunityDelivered} / ${s.opportunity}</td><td>${s.allocatorNotes??'—'} / ${s.studyNotes}</td>
    <td>${reviews.map(v=>topics[v.original]).join('、')||'未评'}</td></tr>`
  const cases=data.rows.map((r,i)=>{
    const scores=v=>[v.value,v.evidence,v.owner].join(' / ')
    const title=e(labels[i]||'案例 '+(i+1))
    const note=notes[i]
    const patrol=x=>`调用 ${x.patrol} 次，${x.patrolDelivered?'已交卷':'未交卷'}`
    if(note)ensure(note.digest===hash(r),'Strategic commentary no longer matches the comparison')
    const [first,second]=r.reviews.map(v=>v.verdict)
    const result=!judged?'尚未导入匿名评审。':first!==second?
      '评审意见有分歧，一次为'+choices[first]+'，另一次为'+choices[second]+'。':
      first==='tie'?'两次盲评均判为并列。':first==='unknown'?'两次都缺少可比较的证据。':'两次盲评都选了'+choices[first]+'。'
    const response=judged&&r.reviews.every(v=>v.candidate.original===r.reviews[0].candidate.original)?
      '评审对新版原题的判断一致，均为“'+topics[r.reviews[0].candidate.original]+'”。':''
    return `<div class="panel pad"><h3>${title}</h3>
      <p><b>${e(result)}</b> ${e(response)}</p>
      ${note?`<p>${e(note.text)}</p>`:''}
      <p class="muted">归档观察 ${r.observations} 条。战略上限 ${r.cap} 次，巡查另计。两边的归档输入和时限一致。</p>
      <div class="scroll"><table><thead><tr><th>版本</th><th>战略调用</th><th>结案 / 启动</th><th>实际复判</th><th>研究超时</th><th>原题单独结案 / 启动</th><th>分配交接 / 研究交接</th><th>回应原题</th></tr></thead><tbody>
        ${side('原版',r.prior,r.reviews.map(v=>v.prior))}
        ${side('新版',r.candidate,r.reviews.map(v=>v.candidate))}
      </tbody></table></div>
      ${judged?`
      <details><summary>查看取舍、证据和本人负担的评分</summary>
      ${r.reviews.map((v,j)=>`<p>评审 ${j+1}　原版 ${scores(v.prior)}　新版 ${scores(v.candidate)}</p>`).join('')}
      <p class="muted">每项 0 至 2 分，分高代表取舍更清楚、证据更能区分路线、替本人省下的判断更多。各项独立解读。</p></details>`:''}
      <p class="muted">原版巡查${patrol(r.prior)}。新版巡查${patrol(r.candidate)}。原版与新版分配时分别为 ${r.prior.reserveReview} 项和 ${r.candidate.reserveReview} 项预留复判。另有 ${r.prior.waiting} 份和 ${r.candidate.waiting} 份待验证计划。</p></div>`
  }).join('')
  return `<section id="strategy"><div class="eyebrow">历史战略回放 · ${data.rows.length} 组</div>
    <h2>换题后，原问题还在吗？</h2>
    <p class="deck">两版都能自主分配和重开原题。结案只统计已交付的判断与静默结论。原题可以在主研究中回答，也可单独启动。交接保留转向理由、检验方法和重开条件，单独计数。</p>
    ${cases}
    <p class="muted">历史回放与情境题分别计数。战略调用含分配本身。实际复判按留有复核稿的研究项计。研究者可以调整分配时的预留安排。短横线表示缺少相应记录。${judged?'盲评两次，顺序相反，仅比较当轮可交付的内容。':''}这组材料不能验证真实采纳、付费或未来效果。</p></section>`
}
