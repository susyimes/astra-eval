import { esc as e, fmt } from './page.mjs'
import { sensitivitySection } from './sensitivity.mjs'
import { draftPanel } from './drafts.mjs'
import { deliveryBox,splitVotes,attentionPanel } from './delivery.mjs'
import { sliceTable } from './slices.mjs'
import { axes } from './blind.mjs'
import { metric } from './field-view.mjs'
import { caseDetails,judges } from './answer-view.mjs'

function dimensions(s) {
  if(!s.scored) return '<p class="muted">没有双评的可比答案。评分保持空白。</p>'
  const row=(label,a,b)=>{
    const bar=(x,key)=>`<div class="barline"><i><span class="${key}" style="width:${x==null?0:x*50}%"></span></i><b>${fmt(x,2)}</b></div>`
    return `<div class="chart-row"><span>${label}</span>${bar(a,'astra')}${bar(b,'direct')}</div>`
  }
  return `<div class="scorecard panel"><div class="chart-row key"><span>双评题均分</span><b><i class="dot choice"></i>主脑</b><b><i class="dot direct"></i>直答</b></div>
    ${axes.map((x,i)=>row(x,s.quality.astra.axes[i],s.quality.direct.axes[i])).join('')}
    ${s.comparedPairs?row('随证据调整',s.quality.astra.contrast,s.quality.direct.contrast):''}
    <p class="muted">每项最高 2 分，先在题内平均，再让每道题等权。${s.comparedPairs?`最后一行单独按 ${s.comparedPairs} 个完整对照组计算。`:''}偏好可以和均分不同。</p></div>`
}
function legendBar(x,n,key,label) {
  return `<li><span><i class="dot ${key}"></i>${label}</span><div class="vote-bar"><i class="${key}" style="width:${x*100/n}%"></i></div><b>${x}</b></li>`
}
function caseSection({manifest:raw,stats:s,context=[],displayCases,amendment,sensitivity},cfg,idx) {
  const manifest=displayCases?{...raw,cases:displayCases}:raw
  const {astra:a,direct:d}=s.availability
  const labels=cfg.labels
  const vote=s.voteTally
  const heading=cfg.heading||'把同一份材料交给两边'
  const n=s.scored
  const split=splitVotes(s.rows)
  const variant=manifest.variant
  const description=cfg.caption||'主脑可以翻查历史，直答一次拿到全部事件。时间上限相同。'
  return `<section id="lab${idx}" class="lab"><div class="eyebrow">${e(cfg.kicker||'02　匿名对照')}</div><h2>${e(heading)}</h2>
    <p class="deck">${e(description)}</p>
    <div class="metrics">${metric('主脑有效交卷',a.returned+' / '+s.n,'失败 '+a.failed+'，待完成 '+a.missing)}
    ${metric('直答有效交卷',d.returned+' / '+s.n,variant?'复用原始答卷':'失败 '+d.failed+'，待完成 '+d.missing)}
    ${metric('同题用时差',s.pairedTimeDelta==null?'—':(s.pairedTimeDelta>0?'+':'')+Math.round(s.pairedTimeDelta)+' 秒','各题主脑减直答的中位数')}
    ${metric('双方完成且已双评',n+' / '+s.n,'覆盖 '+s.groupCovered+' / '+s.groupCount+' 个完整题组')}</div>
    ${cfg.compact?'':deliveryBox({manifest,stats:s},idx)}
    ${draftPanel(s.rows)}${sliceTable({manifest,stats:s},cfg.bins)}
    ${n?`<div class="two overview"><article class="panel pref"><div class="eyebrow">逐题盲选 · 多数意见</div>
      <h3>主脑 ${vote.astra}　直答 ${vote.direct}</h3>
      <ul class="legend">${legendBar(vote.astra,n,'choice','主脑')}${legendBar(vote.direct,n,'direct','直答')}${legendBar(vote.tie,n,'monitor','相当')}${legendBar(vote.neither,n,'opening','均不采用')}${legendBar(vote.mixed,n,'unknown','评审分歧')}</ul>
      <p class="muted">${s.unanimous}/${n} 题获得一致选择。${vote.mixed?`分歧中，${split.soft} 题有评审判相当、也有人选一边，${split.opposite} 题出现相反偏好。${split.other?`另有 ${split.other} 题存在其他分歧。`:''}`:''}成对题共用背景。把分歧中的票也计入，按完整题组的净偏好计算，主脑领先 ${s.groupTally.astra} 组，直答领先 ${s.groupTally.direct} 组，${s.groupTally.tie} 组持平。</p></article>
      ${dimensions(s)}</div>`:'<p class="muted">交卷结果先展示，未形成两份评审的题不参与偏好统计。</p>'}
    ${cfg.compact?'':attentionPanel(s.rows)}
    <div class="case-header"><h3>逐题核验</h3><span class="muted">用时按主脑 / 直答排列</span><button class="link toggle" type="button" aria-pressed="false">只看异常或分歧</button></div>
    <div class="panel case-list">${s.rows.map((r,i)=>caseDetails(r,manifest.cases.find(c=>c.id===r.id),i,labels,context.find(x=>x.id===r.id))).join('')}
    <p hidden class="empty">没有异常或分歧。</p></div>${judges(s,manifest,labels)}${sensitivitySection(sensitivity)}${amendment?`<p class="muted">评分说明更新　${e(amendment)}</p>`:''}
    </section>`
}

export { caseSection }
