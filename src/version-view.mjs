import {asScenario,ensure,hash} from './core.mjs'
import {median} from './stats.mjs'
import {pairedAttention} from './delivery.mjs'
import {draftSummary} from './drafts.mjs'
import {fmt} from './page.mjs'
import {metric} from './field-view.mjs'

// Only dedicated Astra-to-Astra ballots are eligible. Never deduce a version
// preference from two separate comparisons against a direct answer.
export function versionSummary(studies,baselines,comparisons) {
  if(!baselines.length) return
  const lookup=xs=>new Map(xs.map(s=>[hash(s.manifest),s]))
  const old=lookup(baselines),current=lookup(studies),rows=[]
  const settings=new Set(),questions=new Set(),ids=new Set()
  const config=m=>[m.build,m.turns,m.deadlineMs,m.variant]
  for(const d of comparisons) {
    const a=old.get(d.baseline), b=current.get(d.candidate)
    if(!a||!b) continue
    settings.add(hash([config(a.manifest),config(b.manifest)]))
    for(const r of d.results) {
      const q=b.manifest.cases.find(c=>c.id===r.id)
      const first=a.stats.rows.find(x=>x.id===r.id)?.astra
      const last=b.stats.rows.find(x=>x.id===r.id)?.astra
      ensure(q&&first&&last,'Comparison missing its source')
      questions.add(hash(asScenario(q)))
      ids.add(q.id)
      rows.push({astra:last,direct:first,verdict:r})
    }
  }
  // Keep separate detailed comparisons for repeated or mixed experiments.
  if(settings.size!==1||questions.size!==rows.length||ids.size!==rows.length)return
  const valid=k=>rows.filter(r=>r[k].ok).length
  const paired=rows.filter(r=>r.astra.ok&&r.direct.ok)
  const graded=paired.filter(r=>r.verdict.votes.length>=2)
  const timed=paired.filter(r=>[r.astra.seconds,r.direct.seconds].every(Number.isFinite))
  const attention=pairedAttention(paired)
  const cards=paired.filter(r=>[r.astra.cards,r.direct.cards].every(x=>Number.isInteger(x)&&x>=0))
  const countCards=k=>cards.reduce((n,r)=>n+r[k].cards,0)
  return {
    n:rows.length,baseline:valid('direct'),candidate:valid('astra'),paired:paired.length,graded:graded.length,
    timed:timed.length,deltaSeconds:median(timed.map(r=>r.astra.seconds-r.direct.seconds)),
    preferences:Object.fromEntries(['baseline','candidate','tie','mixed','neither'].map(k=>
      [k,graded.filter(r=>r.verdict.pick===k).length])),
    notify:{baseline:paired.filter(r=>r.direct.decision.notify).length,
      candidate:paired.filter(r=>r.astra.decision.notify).length},
    proposals:{n:cards.length,baseline:countCards("direct"),candidate:countCards("astra")},
    visibleLengthDelta:attention.lengthDelta,drafts:draftSummary(rows)
  }
}

export function versionPanel(s) {
  if(!s)return ''
  const v=s.preferences,dt=s.deltaSeconds
  const speed=dt==null?'—':(dt>0?'+':'')+fmt(dt)+' 秒'
  return `<section id="versions"><div class="eyebrow">版本对照 · ${s.n} 道同题</div>
    <h2>交卷更及时，判断也更好吗？</h2>
    <div class="metrics">
    ${metric('原版交卷',s.baseline+' / '+s.n,'保留原始答卷与超时记录')}
    ${metric('新版交卷',s.candidate+' / '+s.n,'只有最终判断计入交卷')}
    ${metric('同题用时差',speed,s.timed?s.timed+' 题新版减原版的中位数':'缺少同题的两份完成时间')}
    ${metric('双方完成且已双评',s.paired?s.graded+' / '+s.paired:'无共同交卷',s.paired?'只看两版主脑的匿名比较':'没有可用于判断优劣的成对答卷')}</div>
    <div class="panel pad">${s.graded?`<p>在可比的 ${s.graded} 题中，新版获选 ${v.candidate} 题，原版 ${v.baseline} 题，${v.tie} 题相当，${v.mixed} 题评审有分歧，${v.neither} 题均不采用。</p>`:''}
    ${s.paired?`<p>双方交卷的 ${s.paired} 题中，原版建议即时提醒 ${s.notify.baseline} 次，新版 ${s.notify.candidate} 次。评测没有实际投递。</p>`:''}
    ${s.proposals.n?`<p>双方都记录了行动卡的 ${s.proposals.n} 题中，原版起草 ${s.proposals.baseline} 张，新版 ${s.proposals.candidate} 张。卡片数无法说明本人实际要批准几次。</p>`:''}
    <p class="muted">每道题单独配对再统计。未交卷的题只影响交付率。下文另有与模型直答的对照，两种盲评各自独立。</p></div></section>`
}
