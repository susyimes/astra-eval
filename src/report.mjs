import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, basename } from 'node:path'
import { ensure, hash, read, timestamp } from './core.mjs'
import { currentGuidance, guidanceFor } from './guidance.mjs'
import { evaluate } from './stats.mjs'
import { linkDiagnostic } from './context.mjs'
import { provisionOwner, ownerSummary } from './owner.mjs'
import { esc as e, page, topbar, clockCN, fmt } from './page.mjs'
import { initWait, deliveryAt, splitVotes, pairedAttention, combinedView, combinedPanel } from './delivery.mjs'
import { loadSensitivity } from './sensitivity.mjs'
import { verifiedDuel } from './duel.mjs'
import { loadEvidence } from './evidence.mjs'
import { loadStrategy } from './strategy.mjs'
import { strategySection } from './strategy-view.mjs'
import { versionPanel,versionSummary } from './version-view.mjs'
import { draftSummary } from './drafts.mjs'
import { duelSection } from './duel-view.mjs'
import { trajectorySection } from './trajectory-view.mjs'
import { panelSection } from './slices.mjs'
import { hero, fieldSection, feedbackSection } from './field-view.mjs'
import { caseSection } from './case-view.mjs'
import { title, answer, caseLabel, short } from './answer-view.mjs'

function loadStudy(dir) {
  const path=join(dir,'context.json')
  const result=evaluate(dir), amendment=currentGuidance(dir)
  return {...result,sensitivity:loadSensitivity(dir,result),name:basename(dir),context:existsSync(path)?read(path):result.manifest.visibility??[],displayCases:guidanceFor(result.manifest,amendment),amendment:amendment?.reason}
}
function scenarioTiming(m,s,rule) {
  const c=m.cases.find(x=>x.id===rule.id)
  const r=s.rows.find(x=>x.id===rule.id)
  ensure(c&&r && hash(c)===rule.caseHash,'Wrong timing case')
  const available=(Date.parse(timestamp(rule.by))-Date.parse(c.now))/1000-rule.actionSeconds
  ensure(Number.isFinite(available)&&rule.actionSeconds>=0,'Invalid action duration')
  const remaining=arm=>r[arm]?.ok?available-r[arm].seconds:null
  return {available,astra:remaining('astra'),direct:remaining('direct')}
}
function clockBox(study,rule) {
  if(!rule) return ''
  const r=scenarioTiming(study.manifest,study.stats,rule)
  const slack=n=>n==null?'未交卷':n>=0?'余 '+fmt(n,1)+' 秒':'晚 '+fmt(-n,1)+' 秒'
  return `<article class="callout time-box"><strong>${e(rule.title)}</strong>
    <p>${e(rule.note)}</p><div class="time-comparison"><b>主脑　${slack(r.astra)}</b><b>直答　${slack(r.direct)}</b></div>
    <p class="muted">模拟值。把每份答卷的实测耗时从题设的 ${r.available} 秒中扣除，未计通知传递、阅读和反应。模型看到的是冻结时间，不能据此认定真实误事。</p></article>`
}
const variantLabel=m=>m.variant==='archive-in-first-turn'?'提前提供历史':m.turns+' 轮上限'
function diagnosticSection(studies,probes,editor) {
  if (!probes.length && !editor.timing && !editor.experiment && !editor.diagnostics?.length) return ''
  const expanded=probes.map(probe=>{
    const base=studies.find(x=>hash(x.manifest)===probe.manifest.parent)
    ensure(base,'Diagnostic must reference a displayed study')
    ensure(probe.displayCases.every(c=>{
      const source=base.displayCases.find(item=>item.id===c.id)
      return source && hash(c)===hash(source)
    }),'Diagnostic guidance or evidence differs from parent')
    return {base,probe,comparison:linkDiagnostic(base,probe)}
  })
  const timing=x=>`${e(short(x))}${Number.isInteger(x?.operations)?' · '+x.operations+' 次':''}`
  const table=expanded.length?`<div class="panel pad"><div class="scroll"><table>
    <thead><tr><th>题目</th><th>单项改动</th><th>原主脑</th><th>改动后</th><th>改动后复判</th><th>原直答</th></tr></thead>
    <tbody>${expanded.map(({base,probe,comparison})=>comparison.map(row=>{
      const name=caseLabel(base.manifest.cases.find(c=>c.id===row.id),editor.labels)
      const attempt=probe.stats.rows.find(r=>r.id===row.id).astra
      const capped=attempt?.review==='failed' && attempt.gaps?.includes('本轮已到调用上限，未另行复判草稿。')
      const check=!attempt?.ok?'—':attempt.review==='ok'?'完成':capped?'已达轮数上限':attempt.review==='failed'?'未完成':'无记录'
      return `<tr><td>${e(name)}</td><td>${e(variantLabel(probe.manifest))}</td>
        <td>${timing(row.base)}</td><td>${timing(row.packed)}</td><td>${check}</td><td>${e(short(row.direct))}</td></tr>`
    }).join('')).join('')}</tbody></table></div>
    <p class="muted">主脑列为交卷用时和观察操作数。复判按首条独立核对记录区分完成、未完成和无记录。每题上限 480 秒。各变体单独运行，复用同题原始直答。一次只改变开场是否补齐历史，或改变主脑可以调用模型的轮数。未改正式配置。</p></div>`:''
  const details=expanded.map(({probe})=>{
    const s=probe.stats
    if (!s.availability.astra.returned) return ''
    return `<details class="detail-card panel"><summary>${e(variantLabel(probe.manifest))} · ${e(editor.labels?.[s.rows[0].id]?.split(' · ')[0]||probe.name)} 等 · 查看复测答案和盲评</summary>
      ${s.rows.filter(x=>x.astra?.ok).map(r=>`<h4>${e(editor.labels?.[r.id]||r.id)}　·　${title[r.pick]}</h4>
      <div class="two">${answer(r.astra,'astra')}${answer(r.direct,'direct')}</div>
      ${r.votes.map(v=>`<p><b>${e(v.reviewer)} · A 为${title[v.first]} · ${title[v.pick]}</b>　${e(v.why)}</p>`).join('')}`).join('')}</details>`
  }).join('')
  const examples=(editor.diagnostics||[]).map(x=>{
    const trial=[...studies,...probes].find(t=>t.name===x.study)
    const row=trial?.stats.rows.find(r=>r.id===x.id)
    ensure(row && x.digest===hash([trial.manifest.caseHash,row.astra,row.direct,row.votes]),'Example no longer matches the study')
    return `<article class="panel"><div class="eyebrow">${e(x.label)}</div><h3>${e(x.title)}</h3><p>${e(x.text)}</p><p class="muted">${e(x.note)}</p></article>`
  }).join('')
  return `<section id="diagnosis"><div class="eyebrow">诊断实验</div><h2>是材料不足，还是来不及作答？</h2>
    <p class="deck">${e(editor.experiment||'小范围改变一个条件，观察是否还能按时完成。单次变化不足以识别因果。')}</p>${examples?'<div class="two notes">'+examples+'</div>':''}${table}${details}${clockBox(studies[0],editor.timing)}</section>`
}
function editorial(editor) {
  if (!editor.findings?.length) return ''
  return `<section id="choices" class="choices-intro"><div class="eyebrow">当前建议</div>
    <div class="recommendations">${editor.findings.map((x,i)=>`<article><div class="num">0${i+1}</div><h3>${e(x.title)}</h3><p>${e(x.text)}</p></article>`).join('')}</div></section>`
}
function opportunity(editor) {
  const idea=editor.idea
  if (!idea) return ''
  return `<section id="idea"><div class="eyebrow">独立评审提出的候选方向</div>
    <div class="idea"><h2>${e(idea.title)}</h2><p class="deck">${e(idea.text)}</p>
    <div class="two"><article><h3>先花多少</h3><p>${e(idea.first)}</p></article>
      <article><h3>何时停止</h3><p>${e(idea.stop)}</p></article></div>
    <p class="muted">${e(idea.source)}</p></div></section>`
}
function methodSection(studies,field,editor) {
  return `<section id="method"><div class="eyebrow">方法与局限</div><h2>这些数字能说明什么？</h2>
    <div class="panel pad">
    ${field?`<p><b>正式运行</b>　${e(field.ratings?.method||'只统计定时巡查的入账记录。')}　同一模型家族的独立会话仍可能共享偏差。</p>`:''}
    ${studies.length?`<p><b>对照范围</b>　同一目标、证据、模拟时点、CLI 配置和 480 秒上限。主脑走归档巡查与真实观察工具，开场优先拿到最近 24 小时的材料，可自主补查。直答一次拿到全部材料，只允许一次结构化决策。两者的计算成本和信息路径不同。</p>
    <p><b>隔离</b>　模拟库不挂真实目录，关闭外部检索和发送。未复现正式库的长期记忆、全部个人托付、实时数据、后台研究分配和消息投递。模型服务仍接收脱敏题目。配置名不能证明服务端实际路由。</p>
    <p><b>评审</b>　隐藏来源、耗时和工具轨迹，比较证据、取舍、视野、改判与注意力，每项 0 到 2 分。每题至少两份独立评分，过半选择才计入偏好。相当和均不采用各自保留。组内以主脑票减直答票的均值判方向，两边等票时记组持平。分组只纳入全部题都已双评的组。失败纳入交付统计，不对缺失的答案打分。</p>
    <p><b>解释</b>　少量相关案例与模型评审不支持总体胜率推断。评审看全文也可能偏好详细答案。所有题在首轮运行后只能作为回归题，重新验收需要新的未见题。${e(editor.method||'')}</p>`:''}
    ${field?`<details><summary>账本口径与缺失值</summary>${field.current.limits.map(t=>`<p>${e(t)}</p>`).join('')}</details>`:''}
    ${studies.map(x=>{
      const {build:b}=x.manifest
      return `<details><summary>${e(x.name)} · 复现实验编号</summary><p>主脑版本　<code>${e(b.astraCommit)}</code></p>
      <p>模型设置　${e(b.kernel)} / ${e(b.modelRequested)}　推理设置　${e(b.effortConfigured||'随默认')}　主脑上限 ${x.manifest.turns} 轮</p>
      <p>构建　<code>${e(b.buildHash)}</code></p><p>评测适配器　<code>${e(b.adapterHash)}</code></p>
      <p>原始题库　<code>${e(x.manifest.caseHash)}</code></p>
      <p>生效题库及评分依据　<code>${hash(x.displayCases||x.manifest.cases)}</code></p>
      ${x.manifest.variant?`<p>诊断条件　${e(variantLabel(x.manifest))}　<code>${e(x.manifest.variantHash)}</code></p>
        <p>原运行　<code>${e(x.manifest.parent)}</code></p>`:''}
      <p>本次清单　<code>${hash(x.manifest)}</code></p></details>`
    }).join('')}
    </div></section>`
}
function toggleCases(){
  const tables=new ResizeObserver(entries=>{
    for (const {target} of entries) {
      const large=target.clientWidth>0 && target.scrollWidth>target.clientWidth+1
      target.previousElementSibling.hidden=!large
      target.tabIndex=large?0:-1
    }
  })
  for(const el of document.querySelectorAll('.scroll')){
    const hint=document.createElement('small')
    hint.className='muted scroll-hint'
    hint.hidden=true
    hint.textContent='左右滑动可查看完整表格 →'
    el.before(hint)
    el.setAttribute('role','region')
    el.setAttribute('aria-label',el.querySelector('th')?.textContent||'数据表格')
    tables.observe(el)
  }
  for (const b of document.querySelectorAll('.toggle')) b.addEventListener('click',()=>{
    const active=b.getAttribute('aria-pressed')!=='true'
    b.setAttribute('aria-pressed',String(active));b.textContent=active?'查看全部题目':'只看异常或分歧'
    const parent=b.closest('.lab')
    const rows=parent.querySelectorAll('.case')
    let visible=0
    for(const row of rows){row.hidden=active&&row.dataset.alert!=='1';if(!row.hidden)visible++}
    parent.querySelector('.empty').hidden=!!visible
  })
}
function reportPage({studies,probes=[],baselines=[],comparisons=[],strategy,evidence,field,editor={},feedback,panel,trajectory}) {
  const combined=combinedView(studies)
  const visible=[...studies,...probes,...baselines]
  if(baselines.length) {
    const keys=visible.map(s=>hash(s.manifest))
    ensure(new Set(keys).size===keys.length,'Repeated report study')
    const primary=new Set(studies.map(s=>hash(s.manifest)))
    for(const source of baselines) {
      ensure(comparisons.some(d=>d.baseline===hash(source.manifest)&&primary.has(d.candidate)),
        'A reference must be the verified baseline of a reported study')
    }
  }
  const version=versionSummary(studies,baselines,comparisons)
  const links=[['top','总览']]
  if(version)links.push(['versions','换版'])
  if(strategy)links.push(['strategy','战略'])
  if(field)links.push(['field','运行'])
  if(studies.length)links.push([combined?'all-trials':'lab0','盲评'])
  if(probes.length||editor.timing||editor.experiment||editor.diagnostics?.length)links.push(['diagnosis','诊断'])
  links.push(['method','口径'])
  const top=studies.length?topbar(links,'亲自判断','owner.html'):topbar(links,'查看口径','#method')
  const html=top+'<main id="top">'+hero(field,editor,studies[0]?.stats,combined?.summary)+editorial(editor)+versionPanel(version)+strategySection(strategy,editor.strategyLabels,editor.strategyNotes,evidence)+
    (field&&studies.length&&editor.real?.length?'<div class="feedback-entry"><a href="owner.html#actual">我想记录哪条建议真的帮到了我 →</a></div>':'')+
    (field?fieldSection(field,editor)+trajectorySection(field,trajectory,editor.paths)+panelSection(field,panel):'')+combinedPanel(combined)+studies.map((x,i)=>caseSection(x,{...editor.labs?.[i],labels:editor.labels,compact:!!combined},i)).join('')+
    diagnosticSection(studies,probes,editor)+duelSection(visible,comparisons,editor)+opportunity(editor)+feedbackSection(feedback)+methodSection(visible,field,editor)+
    '<footer><span>Astra Eval　·　本机独立评测</span><a href="#top">回到开头 ↑</a></footer></main>'
  return page('主脑表现',html,'('+toggleCases.toString()+')();('+initWait.toString()+')()')
}
function render(dir,{also=[],probes=[],duels=[],references=[],field,editor}={},readOnly=false) {
  const fieldPath=field||join(dir,'field.json')
  const editorPath=editor||join(dir,'editor.json')
  const ledger=existsSync(fieldPath)?read(fieldPath):null
  const plan=existsSync(editorPath)?read(editorPath):{}
  const studies=[dir,...also].filter(d=>existsSync(join(d,'manifest.json'))).map(loadStudy)
  ensure(ledger||studies.length,'No ledger or experiment to report')
  ensure(!also.length||studies.length===1+also.length,'Missing study')
  const diagnostic=probes.map(loadStudy)
  const feedback=ownerSummary(dir)
  const panelFile=join(dir,'panel-summary.json')
  const panel=existsSync(panelFile)?read(panelFile):null
  const pathsFile=join(dir,'trajectory-summary.json')
  const trajectory=existsSync(pathsFile)?read(pathsFile):null
  const comparisons=duels.map(verifiedDuel)
  const baselines=references.map(loadStudy)
  const strategy=loadStrategy(dir),evidence=loadEvidence(dir,strategy)
  const html=reportPage({studies,probes:diagnostic,baselines,comparisons,strategy,evidence,field:ledger,editor:plan,feedback,panel,trajectory})
  const primary=studies[0]
  const owner=primary?provisionOwner(dir,primary.manifest,primary.stats.rows,plan.real||[],readOnly):null
  const stats=[...studies,...diagnostic].map(({name,manifest,stats,sensitivity})=>{
    const {rows,groups,...rest}=stats
    const deadlines=[60,120,240,360,480].filter(s=>s*1000<=manifest.deadlineMs)
    const delivery=deadlines.map(seconds=>({seconds,...deliveryAt(rows,seconds)}))
    return {name,manifest:hash(manifest),delivery,drafts:draftSummary(rows),pairedAttention:pairedAttention(rows),disagreement:splitVotes(rows),sensitivity,...rest}
  })
  const headToHead=comparisons.map(({results,contrasts,...rest})=>rest)
  const files={'report.html':html,'summary.json':JSON.stringify({stats,overall:combinedView(studies)?.summary,versions:versionSummary(studies,baselines,comparisons),strategy,evidence,feedback,headToHead},null,2)+'\n'}
  if(owner) files['owner.html']=owner
  return {files,studies,diagnostic,comparisons}
}

function buildReport(dir,options) {
  const {files,studies,diagnostic,comparisons}=render(dir,options)
  for(const [name,text] of Object.entries(files))writeFileSync(join(dir,name),text)
  return {file:join(dir,'report.html'),studyCount:studies.length,probeCount:diagnostic.length,duelCount:comparisons.length}
}

export function verifyReport(dir,options) {
  const {files,studies,diagnostic,comparisons}=render(dir,options,true)
  for (const [name,text] of Object.entries(files)) {
    const file=join(dir,name)
    ensure(existsSync(file) && readFileSync(file,'utf8')===text,'Missing or stale '+name)
  }
  const checks=[...studies,...diagnostic].map(({name,stats:s})=>{
    const rows=s.rows
    const missing=rows.filter(r=>!r.astra||!r.direct).length
    const reversed=rows.filter(r=>r.astra?.ok && r.direct?.ok && new Set(r.votes.map(v=>v.first)).size===2).length
    return {name,planned:s.n,missing,paired:s.paired,scored:s.scored,reversed,
      complete:missing===0 && s.paired===s.scored && s.paired===reversed}
  })
  return {renderMatches:true,complete:checks.every(x=>x.complete),studies:checks,duels:comparisons.length,
    reportHash:hash(files['report.html'])}
}

export { scenarioTiming,reportPage,buildReport }
