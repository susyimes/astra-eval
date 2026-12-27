import { median } from './stats.mjs'
import { ensure } from './core.mjs'
import { esc as e,fmt } from './page.mjs'

// Preserve all attempts in the denominator. The slider never reruns a model.
// Analytic cutoffs describe completed decisions only, without interpreting their quality.
export function deliveryAt(rows,seconds) {
  ensure(Number.isFinite(seconds)&&seconds>=0,'Invalid delivery window')
  const timely=(r,arm)=>r[arm]?.ok && Number.isFinite(r[arm].seconds) &&
    r[arm].seconds>=0 && r[arm].seconds<=seconds
  const byArm=arm=>rows.filter(r=>timely(r,arm)).length
  return {n:rows.length,astra:byArm('astra'),direct:byArm('direct'),
    both:rows.filter(r=>timely(r,'astra') && timely(r,'direct')).length,
    pending:rows.filter(r=>!r.astra || !r.direct).length}
}

export function pairedAttention(rows) {
  const both=rows.filter(r=>r.astra?.ok&&r.direct?.ok)
  const count=(a,d)=>both.filter(r=>r.astra.decision.notify===a && r.direct.decision.notify===d).length
  const visible=(row,key)=>{
    const d=row[key].decision
    return Array.from(d.headline+d.summary).length
  }
  return {n:both.length,bothNotify:count(true,true),bothQuiet:count(false,false),
    onlyAstra:count(true,false),onlyDirect:count(false,true),
    astraLength:median(both.map(r=>visible(r,'astra'))),
    directLength:median(both.map(r=>visible(r,'direct'))),
    lengthDelta:median(both.map(r=>visible(r,'astra')-visible(r,'direct')))}
}

export function attentionPanel(rows) {
  const x=pairedAttention(rows)
  if(!x.n)return ''
  return `<details class="panel detail-card"><summary>两边想在什么时候打扰我？</summary>
    <p>在双方都有答卷的 ${x.n} 题中，${x.bothNotify} 题都建议立即提醒，${x.bothQuiet} 题都选择不打扰。仅主脑想提醒 ${x.onlyAstra} 题，仅直答想提醒 ${x.onlyDirect} 题。</p>
    <p>标题和摘要合计的中位数，主脑 ${fmt(x.astraLength)} 个字符，直答 ${fmt(x.directLength)} 个字符。同题相减的中位数为 ${fmt(x.lengthDelta)} 个字符。</p>
    <p class="muted">这里统计模型的提醒意愿和回答篇幅，含标点，不含展开后的行动计划。模拟题未真实发送。是否打扰、是否省心，仍以本人反馈为准。</p></details>`
}

export function splitVotes(rows) {
  const mixed=rows.filter(r=>r.pick==='mixed')
  const choices=mixed.map(r=>new Set(r.votes.map(v=>v.pick)))
  const opposite=choices.filter(s=>s.has('astra') && s.has('direct')).length
  const soft=choices.filter(s=>s.size===2 && s.has('tie') && (s.has('astra') || s.has('direct'))).length
  return {opposite,soft,other:mixed.length-opposite-soft}
}

export function deliveryBox(study,idx) {
  const max=study.manifest.deadlineMs/1000
  const rows=study.stats.rows
  if(!Number.isInteger(max)||!rows.length) return ''
  const initial=Math.min(240,max)
  const counts=deliveryAt(rows,initial)
  const elapsed=arm=>rows.filter(r=>r[arm]?.ok&&Number.isFinite(r[arm].seconds)&&r[arm].seconds>=0)
    .map(r=>r[arm].seconds).sort((a,b)=>a-b)
  const meter=(arm,label)=>`<div class="wait-track ${arm}" data-times="${e(JSON.stringify(elapsed(arm)))}">
    <b>${label}</b><div class="wait-rail"><i style="width:${counts[arm]/counts.n*100}%"></i></div>
    <span>${counts[arm]} / ${counts.n}</span></div>`
  return `<div class="wait-box panel pad">
    <div><label for="wait${idx}">我愿意等 <output for="wait${idx}">${initial} 秒</output></label>
    <input id="wait${idx}" type="range" min="0" max="${max}" value="${initial}" step="1" aria-valuetext="${initial} 秒"></div>
    <div class="wait-results" data-n="${counts.n}" aria-live="polite">${meter('astra','主脑')}${meter('direct','直答')}</div>
    <p class="muted">拖动查看这批题在所选时间内交出完整判断的数量。超时和未交卷都保留在分母中。${counts.pending?'还有 '+counts.pending+' 题未跑完。':''}仅回看原始耗时，不估算调整时限后的表现。</p></div>`
}

export function initWait() {
  for(const box of document.querySelectorAll('.wait-box')) {
    const input=box.querySelector('input'), label=box.querySelector('output')
    const total=Number(box.querySelector('.wait-results').dataset.n)
    const series=[...box.querySelectorAll('.wait-track')].map(el=>({el,times:JSON.parse(el.dataset.times)}))
    function update(){
      const value=Number(input.value)
      const display=(value>=60?Math.floor(value/60)+' 分 ':'')+(value%60 || value===0?value%60+' 秒':'')
      label.textContent=display.trim()
      input.setAttribute('aria-valuetext',display.trim())
      for(const {el,times} of series){
        const n=times.filter(t=>t<=value).length
        el.querySelector('span').textContent=n+' / '+total
        el.querySelector('i').style.width=(n/total*100)+'%'
      }
    }
    input.addEventListener('input',update)
    update()
  }
}
