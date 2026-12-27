import { ensure } from './core.mjs'
import { fmt } from './page.mjs'
import { median } from './stats.mjs'

const labels={self:'自行核验',optional:'按需复判',required:'要求复判',auto:'沿用默认'}
function check(a) {
  const {turn,ms,mode}=a.draft
  ensure(Object.hasOwn(labels,mode) && Number.isInteger(turn) && turn>=1 &&
    Number.isInteger(ms) && ms>=0 && (a.turns==null||turn<=a.turns),'Invalid first draft trace')
  return a.draft
}

// Never infer a draft or an actual independent review from a legacy tool count.
export function draftSummary(rows) {
  const traced=rows.map(r=>r.astra).filter(a=>a?.draft)
  if(!traced.length) return undefined
  const drafts=traced.map(check)
  const complete=traced.filter(a=>a.ok && !a.provisional)
  return {
    observed:traced.length,
    medianSeconds:median(drafts.map(x=>x.ms/1000)),
    medianTurn:median(drafts.map(x=>x.turn)),
    modes:Object.fromEntries(Object.keys(labels).map(k=>[k,drafts.filter(x=>x.mode===k).length])),
    reviewCompleted:traced.filter(a=>a.review==='ok').length,
    provisional:traced.filter(a=>a.provisional).length,
    finalized:complete.length,
    laterTurn:complete.filter(a=>a.turns>a.draft.turn).length
  }
}

export function draftNote(a) {
  if(!a?.draft) return ''
  const d=check(a)
  return '第 '+d.turn+' 轮形成初稿，约 '+fmt(d.ms/1000)+' 秒，'+labels[d.mode]+'。'+
    (a.provisional?'仅留草稿，不计交卷。':'')
}

export function draftPanel(rows) {
  const s=draftSummary(rows)
  if(!s) return ''
  const choices=Object.entries(s.modes).filter(([,n])=>n).map(([key,n])=>labels[key]+' '+n+' 题').join('，')
  return '<div class="panel pad"><h3>从初稿到定稿</h3><p>'+rows.length+' 题中 '+s.observed+
    ' 题记录了完整初稿，首次成稿中位数为第 '+fmt(s.medianTurn)+' 轮、'+fmt(s.medianSeconds)+' 秒。'+choices+'。'+
    '完成复判 '+s.reviewCompleted+' 题，最终有效交卷 '+s.finalized+' 题，其中 '+s.laterTurn+' 题在后续轮次定稿。</p>'+
    '<p class="muted">初稿是内部记录。'+(s.provisional?'有 '+s.provisional+' 题仅留草稿，仍按超时统计。':'')+
    '复判按实际回执统计，最终交卷才进入盲评。</p></div>'
}
