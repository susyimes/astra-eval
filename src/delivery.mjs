import { ensure } from './core.mjs'
import { esc as e } from './page.mjs'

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
