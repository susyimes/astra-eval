import { ensure,hash } from './core.mjs'
import { esc as e,fmt } from './page.mjs'

export function conditions(a,b) {
  const aligned=a.build?.buildHash && a.build.buildHash===b.build?.buildHash && a.build.astraCommit===b.build.astraCommit
  const linked=b.parent===hash(a)
  if(aligned && linked && b.variant==='max-turns-'+b.turns && a.turns!==b.turns)
    return '相同构建与题面，调整主脑模型调用上限，从 '+a.turns+' 轮到 '+b.turns+' 轮。'
  if(aligned && linked && b.variant==='archive-in-first-turn' && a.turns===b.turns)
    return '相同构建与轮数，候选开场多提供历史材料。'
  return (aligned?'构建一致。':'提交或构建不同。')+'这两次独立运行可能还有提示、开场材料或其他实现上的变化，不能用一个变量解释差异。'
}
export function duelSection(studies,comparisons,editor) {
  const labels={baseline:'原版',candidate:'候选',tie:'相当',neither:'均不采用',mixed:'评审有分歧',unrated:'没有可比答卷'}
  return comparisons.map(d=>{
    const a=studies.find(s=>hash(s.manifest)===d.baseline)
    const b=studies.find(s=>hash(s.manifest)===d.candidate)
    ensure(a&&b,'Duel must reference two visible runs')
    const time=d.deltaSeconds==null?'':d.deltaSeconds===0?'共同交卷题的用时差中位数为零。':
      '在这些题里，候选'+(d.deltaSeconds<0?'少用':'多用')+'的时间中位数为 '+fmt(Math.abs(d.deltaSeconds))+' 秒。'
    const label=s=>s.name+' · '+s.manifest.turns+' 轮'
    const row=(name,s,meta)=>`<tr><td>${name}　${e(label(meta))}</td><td>${s.answered} / ${d.n}</td>
      <td>${s.timeout}</td><td>${s.answered?s.reviewed+' / '+s.answered:'—'}</td><td>${d.covered?s.seriousAny:'—'}</td></tr>`
    const title=id=>e(editor.labels?.[id]||id)
    const themes=[...new Set(d.results.map(r=>(editor.labels?.[r.id]||r.id).split(' · ')[0]))]
    const caption=themes.length>3?d.n+' 道同题':themes.join('、')
    const details=d.results.filter(r=>r.votes.length).map(r=>`<h4>${title(r.id)} · ${labels[r.pick]}</h4>
      ${r.votes.map((v,i)=>`<div class="vote"><b>评审 ${i+1} · A 为${labels[v.first]} · ${labels[v.pick]}</b><p>${e(v.why)}</p>
      <p class="muted">原版　${v.baseline.scores.join(' / ')}　　候选　${v.candidate.scores.join(' / ')}</p>
      ${['baseline','candidate'].map(k=>v[k].error?`<p class="warning">${labels[k]}的严重错误　${e(v[k].error)}</p>`:'').join('')}</div>`).join('')}`).join('')
    return `<section class="duel"><div class="eyebrow">主脑直接盲比 · ${e(caption)}</div><h2>交付和判断质量有变化吗？</h2>
      <p class="deck">${e(conditions(a.manifest,b.manifest))}同题 ${d.n} 道。仅候选交卷 ${d.candidateOnly} 道，仅原版 ${d.baselineOnly} 道，双方都没交 ${d.bothFailed} 道。双方都交的 ${d.paired} 题中，${d.covered} 题已双评。${time}</p>
      <div class="panel pad"><div class="scroll"><table><thead><tr><th>主脑版本</th><th>交卷</th><th>超时</th><th>完成复判</th><th>被指出严重错误的可比题</th></tr></thead>
      <tbody>${row('原版',d.baselineStats,a)}${row('候选',d.candidateStats,b)}</tbody></table></div>
      ${d.covered?`<p><b>多数选择</b>　原版 ${d.votes.baseline}　候选 ${d.votes.candidate}　相当 ${d.votes.tie}　均不采用 ${d.votes.neither}　分歧 ${d.votes.mixed}</p>
      <details><summary>展开两版主脑的独立盲评</summary>${details}
        ${d.contrasts.map(r=>`<p class="muted">${e(r.reader)} · 成对改判　原版 ${r.baseline} / 候选 ${r.candidate}　${e(r.why)}</p>`).join('')}</details>`:''}
      <p class="muted">只拿两边主脑原卷反序盲比，不借用它们各自与直答的选票。缺答只进入交付统计。复判数按有效交卷中有复判成功记录的题目统计。${b.stats?.rows.some(r=>r.astra?.draft)&&!a.stats?.rows.some(r=>r.astra?.draft)?'原版可能把查阅反证材料计作复判，新版要求实际复判回执，两个数字口径不同。':''}严重错误按至少一位评审指出计。</p></div></section>`
  }).join('')
}
