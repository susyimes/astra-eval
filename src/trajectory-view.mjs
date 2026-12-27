import { ensure } from './core.mjs'
import { esc as e } from './page.mjs'

export function trajectorySection(field,study,copy) {
  if (!study) return ''
  const {from,to,counts,readers,consensus:all,outside:s,codes}=study
  ensure(field.current.window.from===from && field.current.window.to===to &&
    counts.withModel===field.independent.withModel && counts.withRethink<=counts.withModel &&
    counts.linked+counts.unresolved===counts.withRethink && counts.linked===codes.length &&
    readers.length>=2,'Research paths do not match ledger window')
  const outside=all.scope.outside
  const pivot=codes.filter(x=>x.scope==='outside' && x.route==='switched')
  const unexplained=pivot.filter(x=>x.rationale==='thin')
  const render=(caption,row,n)=>`<tr><td>${caption}</td><td>${n}</td><td>${row.route.kept}</td><td>${row.route.narrowed}</td>
    <td>${row.route.switched}</td><td>${row.route.unknown+row.route.mixed}</td><td>${row.test.kept}</td><td>${row.value.brief}</td></tr>`
  const examples=copy?.examples||[]
  if(examples.length)ensure(copy.packetId===study.packetId,'Research examples refer to another packet')
  const detail=examples.map(x=>{
    ensure(codes.some(r=>r.key===x.key),'Unknown research example')
    return `<article><h3>${e(x.title)}</h3><p>${e(x.text)}</p></article>`
  }).join('')
  const held=s.value.hold
  const headline=outside?'有新问题。后来还在查同一件事吗？':'独立重选以后，问题怎样变化？'
  return `<article class="panel pad study-paths">
    <div class="eyebrow">后台研究 · 候选机会的去向</div><h3>${headline}</h3>
    <p>有模型调用的 ${counts.withModel} 项研究中，${counts.withRethink} 项发生独立重选。能从候选追到正式选题和静默结论的有 ${counts.linked} 项。${counts.unresolved?'另有 '+counts.unresolved+' 项不符合完整静默链的条件。':''}
    ${readers.length} 位评审一致认为，最初有 <b>${outside} 项</b>提出了当前交付之外的可验证路径。${outside?`其中 ${pivot.length} 项后来换了核心问题，有 ${unexplained.length} 项没有充分交代转向依据。原假设仍有后续检验条件的有 ${s.test.kept} 项。`:''}</p>
    ${outside?`<p><strong>当时值得写进简报的有几项？</strong>　评审一致选入 ${s.value.brief} 项，建议暂缓 ${held} 项，未知或分歧 ${s.value.unknown+s.value.mixed} 项。</p>`:''}
    ${detail?'<div class="two notes">'+detail+'</div>':''}
    <details><summary>查看研究去向和评审口径</summary><div class="scroll"><table>
      <thead><tr><th>起点</th><th>研究数</th><th>保留</th><th>收窄</th><th>换题</th><th>无法确定</th><th>保留原检验</th><th>建议进简报</th></tr></thead>
      <tbody>${render('全部完整记录',all,counts.linked)}${render('其中，当前交付之外',s,outside)}</tbody></table></div>
      <p class="muted">各列只计一致意见。保留、收窄、换题与无法确定互斥，最后两列另行判断。收窄仍然能用证据影响原假设。换题后，即使新问题有价值，回答也未必能解决原问题。未保留检验不等于应当继续投入。</p>
      <p class="muted">按同一研究内的候选、选题和结论文本判读。闭环仅含静默结案且能唯一关联的记录。正文可能暗示来源。这里评估研究材料里的假设去向，不能证明有市场、本人未曾想到、确实收到消息或之后没有别处跟进。研究任务和定时巡查是两组记录，不能把数量相减。</p>
    </details></article>`
}
