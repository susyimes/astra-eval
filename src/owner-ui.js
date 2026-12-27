'use strict'
;(()=>{
  const byId=id=>document.getElementById(id)
  const storageKey='astra-eval-'+study.packetId
  const initialMode=location.hash==='#actual'&&study.actual.length?'actual':study.blind.length?'blind':'actual'
  const state={mode:initialMode,actual:0,blind:0}
  const choices=new Map()
  const findItem=key=>[...study.actual,...study.blind].find(r=>r.key===key)
  let persisted=true
  try {
    for(const x of JSON.parse(localStorage.getItem(storageKey)||'[]')) {
      const row=findItem(x.key)
      if (!row) continue
      const isReal=!!row.when, labels=isReal?study.realChoices:study.blindChoices
      if (typeof x.choice!=='string'||!Object.hasOwn(labels,x.choice)) continue
      const outcome=isReal&&['changed','saved','cost'].includes(x.choice)&&Object.hasOwn(study.outcomeChoices,x.outcome)?x.outcome:'unknown'
      choices.set(x.key,isReal?{key:x.key,choice:x.choice,outcome}:{key:x.key,choice:x.choice})
    }
  } catch { persisted=false }
  const node=(tag,text,cls)=>{
    const x=document.createElement(tag)
    if(text!=null) x.textContent=text
    if(cls) x.className=cls
    return x
  }
  function button(text,fn,cls='',selected) {
    const b=node('button',text,cls)
    b.type='button'
    if (typeof selected==='boolean') b.setAttribute('aria-pressed',String(selected))
    b.addEventListener('click',fn)
    return b
  }
  function updateCount() {
    byId('count').textContent='已记下 '+choices.size+' 个选择'
    byId('save').disabled=!choices.size
    byId('clear').disabled=!choices.size
    byId('saved').textContent=persisted?'保存在此浏览器。可随时修改。':'浏览器不允许本地存储。关闭前请导出。'
  }
  function persist() {
    try {localStorage.setItem(storageKey,JSON.stringify([...choices.values()]));persisted=true}
    catch {persisted=false}
    updateCount()
  }
  function block(label,content) {
    const d=node('details')
    d.append(node('summary',label),node('p',content,'plain'))
    return d
  }
  function answer(data,label) {
    const card=node('article',null,'answer')
    card.append(node('div',label+'  ·  '+(data.notify?'希望现在打扰你':'留在报告里'),'eyebrow'),
      node('h3',data.headline),node('p',data.summary,'plain'))
    if (data.actionPlan) card.append(node('p',data.actionPlan,'plain'))
    const more=[['最强反例',data.strongestObjection],['改判条件',data.wouldReconsider],['预期',data.expected],
      ['复查',data.revisitQuestion],['时间',data.revisitAt],['打扰理由',data.notifyReason]]
      .filter(([,s])=>s).map(([label,s])=>label+'\n'+s).join('\n\n')
    if (more) card.append(block('展开判断依据',more))
    return card
  }
  function drawChoices(item,slot) {
    slot.replaceChildren()
    const actual=state.mode==='actual'
    const saved=choices.get(item.key)
    const buttons=node('div',null,'choices')
    const pick=(key,value,outcome)=>{
      const focus=document.activeElement?.textContent
      choices.set(key,actual?{key,choice:value,outcome:outcome||'unknown'}:{key,choice:value})
      persist();drawChoices(item,slot)
      const same=[...slot.querySelectorAll('button')].find(x=>x.textContent===focus)
      if(same) same.focus({preventScroll:true})
    }
    for(const [k,v] of Object.entries(actual?study.realChoices:study.blindChoices))
      buttons.append(button(v,()=>pick(item.key,k),'choice',saved?.choice===k))
    slot.append(node('h3',actual?'它给你带来了什么？':'如果是你，会留下哪份建议？'),buttons)
    if (actual&&saved&&['changed','saved','cost'].includes(saved.choice)) {
      const later=node('div',null,'choices')
      for(const [k,v] of Object.entries(study.outcomeChoices))
        later.append(button(v,()=>pick(item.key,saved.choice,k),'choice',saved.outcome===k))
      slot.append(node('h4','后来怎么样了？'),later)
    }
  }
  function render() {
    const tabs=byId('tabs'),target=byId('task')
    tabs.replaceChildren();target.replaceChildren()
    for (const [k,v] of [['blind','匿名对照'],['actual','真实建议']]) {
      if (!study[k].length) continue
      tabs.append(button(v+'  '+study[k].length,()=>{state.mode=k;render()},'tab',state.mode===k))
    }
    const n=state[state.mode], list=study[state.mode], item=list[n]
    if(!item){target.append(node('p','还没有可盲选的完整回答。'));return}
    const nav=node('div',null,'task-nav')
    const prev=button('← 上一条',()=>{state[state.mode]--;render()},'link')
    const next=button('下一条 →',()=>{state[state.mode]++;render()},'link')
    prev.disabled=n===0;next.disabled=n+1===list.length
    nav.append(prev,node('strong',(n+1)+' / '+list.length),next)
    target.append(nav)
    if(state.mode==='actual') {
      const card=node('article',null,'actual panel')
      card.append(node('div',item.when+' · 正式记录摘述','eyebrow'),node('h2',item.text))
      target.append(card)
    } else {
      const date=new Date(Date.parse(item.now)+8*3600000).toISOString().slice(0,16).replace('T',' ')
      const evidence=node('details',null,'evidence')
      evidence.append(node('summary','查看当时的 '+item.records.length+' 条记录'))
      for(const r of item.records) {
        const when=new Date(Date.parse(r.at)+8*3600000).toISOString().slice(0,16).replace('T',' ')
        const received=new Date(Date.parse(r.at)+8*3600000+60000).toISOString().slice(0,16).replace('T',' ')
        const row=node('article')
        row.append(node('strong',r.project+' · 请求 '+when+' · 回执 '+received),node('p','本人　'+r.request),node('p','回执　'+r.result))
        evidence.append(row)
      }
      const cards=node('div',null,'two')
      cards.append(answer(item.A,'甲'),answer(item.B,'乙'))
      target.append(node('div',date+' · 模拟时点，东八区','eyebrow'),node('h2',item.question),evidence,cards)
    }
    const slot=node('div',null,'pick-area')
    drawChoices(item,slot);target.append(slot)
    if (n+1<list.length) target.append(button('看下一条 →',()=>{
      state[state.mode]++;render();byId('tabs').scrollIntoView({block:'start'})
    },'btn light'))
  }
  byId('save').addEventListener('click',()=>{
    if (!choices.size) return
    const json=JSON.stringify({packetId:study.packetId,picks:[...choices.values()]},null,2)
    const url=URL.createObjectURL(new Blob([json],{type:'application/json'}))
    const a=node('a');a.href=url;a.download='astra-feedback-'+study.packetId+'.json'
    document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),5000)
  })
  byId('clear').addEventListener('click',()=>{
    if(!window.confirm('清除本页在此浏览器中的选择？已导出的文件仍保留。')) return
    choices.clear();persist();render()
  })
  render();updateCount()
})()
