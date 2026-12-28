// Embedded verbatim in both private HTML files. Keep all helpers in this scope.
export function display(data) {
  const root=document.getElementById('screen')
  const kinds={portfolio:'自主分配',discovery:'给定新题'}
  const el=(tag,cls='',text)=>{
    const node=document.createElement(tag)
    if(cls)node.className=cls
    if(text!=null)node.textContent=text
    return node
  }
  const box=(cls,...children)=>{
    const node=el('div',cls)
    node.append(...children)
    return node
  }
  const button=(label,fn,cls='option')=>{
    const b=el('button',cls,label)
    b.type='button'
    b.addEventListener('click',fn)
    return b
  }
  const group=(title,cls='options')=>{
    const row=box(cls)
    row.setAttribute('role','group')
    row.setAttribute('aria-label',title)
    return row
  }
  const select=(row,active)=>{
    for(const b of row.children)b.setAttribute('aria-pressed',String(b===active))
  }
  const fold=(title,...children)=>{
    const details=el('details')
    details.append(el('summary','',title),...children)
    return details
  }
  const hint=text=>el('p','hint',text)
  const pad=n=>String(n).padStart(2,'0')
  function switchPaper(tabs,area,show){
    // A sticky switch may be several screens into the previous answer.
    const returnToStart=area.getBoundingClientRect().top<header.offsetHeight+tabs.offsetHeight
    show()
    if(returnToStart)area.scrollIntoView({block:'start'})
  }
  // Only format paired emphasis. Quotes, links and markup stay inert text.
  function prose(source){
    const p=el('p','prose')
    String(source).split(/\*\*([^*\n]+)\*\*/g).forEach((part,i)=>{
      p.append(i%2?el('strong','',part):document.createTextNode(part))
    })
    return p
  }
  function reasoning(vision){
    const parts=[]
    const add=(key,value)=>{
      if(typeof value==='string'&&value.trim())parts.push(el('h4','',key),prose(value))
    }
    for(const [k,label] of Object.entries({
      premise:'判断前提',alternative:'另一种解释',tradeoff:'取舍',test:'如何检验',
      progress:'已有进展',change:'判断的变化',finding:'发现'
    }))add(label,vision[k])
    return parts.length?fold('方向与取舍',...parts):null
  }
  function papers(answers){
    const list=box('papers')
    if(!answers.length)list.append(el('p','empty','本场没有可供评阅的终稿。'))
    answers.forEach((a,i)=>{
      const paper=el('article','paper')
      const type=a.source==='quiet'?'静默判断':'正式判断'
      paper.append(el('div','eyebrow',pad(i+1)+'  /  '+pad(answers.length)+'　'+type),
        el('h3','',a.title),prose(a.content))
      const vision=a.vision&&reasoning(a.vision)
      if(vision)paper.append(vision)
      if(a.finding)paper.append(fold('研究发现与局限',prose(a.finding)))
      if(a.revisit)paper.append(fold('何时再看',prose(a.revisit)))
      list.append(paper)
    })
    return list
  }

  const header=el('header')
  const brand=box('brand',el('span','star'),'Astra ',el('span','thin','Eval'))
  brand.firstChild.setAttribute('aria-hidden','true')
  const bar=box('wrap bar',brand)
  header.append(bar)
  const main=el('main','wrap')
  root.replaceChildren(header,main)
  if(data.owner){
    ownerPage(data.owner)
    return
  }

  function ownerPage({windows,registration}){
    const picks=windows.map(({id,packet})=>({id,packet,choice:null,already:null}))
    const count=el('span','progress')
    count.setAttribute('role','status')
    function download(){
      const file=new Blob([JSON.stringify({registration,picks},null,2)+'\n'],{type:'application/json'})
      const link=el('a')
      link.href=URL.createObjectURL(file)
      link.download='astra-owner.json'
      document.body.append(link)
      link.click()
      link.remove()
      setTimeout(()=>URL.revokeObjectURL(link.href),30000)
    }
    bar.append(box('actions',count,button('下载 JSON',download,'primary')))
    const intro=box('intro',el('div','eyebrow','个人盲选  /  本机离线'),
      el('h1','','哪一份对你最有帮助？'),
      el('p','lead','按场次切换代号，读完这份里的所有判断，再选最有用的一份。每场代号重新分配，可以跳过。'),
      hint('选择只在当前页面保留，刷新或关闭会清空。下载仅含场次、校验摘要和你的选择，不上传，不写入数据库。'))
    const nav=group('选择场次','scenes')
    const task=el('section','owner-task')
    main.append(intro,nav,task)
    function update(){
      count.textContent='已选 '+picks.filter(p=>p.choice!==null).length+' / '+picks.length
      picks.forEach((p,i)=>{
        nav.children[i].textContent='第 '+(i+1)+' 场'+(p.choice===null?'':' ✓')
      })
    }
    function show(index){
      select(nav,nav.children[index])
      const w=windows[index],pick=picks[index]
      const title=el('h2','','第 '+(index+1)+' 场 · '+kinds[w.kind])
      const tabs=group('查看匿名终稿','options variants')
      const reader=box('reader')
      const choose=group('最有帮助的一份')
      const already=group('此前是否已想到这个方向')
      const follow=box('question',el('strong','','此前你已想到这个方向吗？（选填）'),already)
      const question=box('question',el('strong','','这一场，哪份最有帮助？'),choose)
      const controls=box('controls',question,follow)
      const next=button('下一场 →',()=>{
        show(index+1)
        nav.children[index+1].focus({preventScroll:true})
        nav.scrollIntoView({block:'start'})
      },'primary')
      const end=box('actions end',button('清空本场',()=>change(null),'link'))
      if(index+1<windows.length)end.append(next)
      else end.append(button('下载 JSON',download,'primary'))
      controls.append(end)
      function change(choice){
        if(pick.choice!==choice)pick.already=null
        pick.choice=choice
        select(choose,[...choose.children].find(b=>b.value===choice))
        follow.hidden=choice===null||choice==='none'
        select(already,pick.already===null?null:already.children[pick.already?0:1])
        update()
      }
      function view(i){
        select(tabs,tabs.children[i])
        const c=w.choices[i]
        reader.replaceChildren(el('h2','reader-label','代号 '+c.id+' · '+c.answers.length+' 份终稿'),papers(c.answers))
      }
      for(const [i,c] of w.choices.entries()){
        tabs.append(button('代号 '+c.id,()=>switchPaper(tabs,reader,()=>view(i))))
        const b=button(c.id,()=>change(c.id))
        b.value=c.id
        b.disabled=!c.answers.length
        choose.append(b)
      }
      const none=button('都没有',()=>change('none'))
      none.value='none'
      choose.append(none)
      for(const [value,text] of [[true,'想到了'],[false,'没想到']]){
        already.append(button(text,()=>{
          pick.already=pick.already===value?null:value
          change(pick.choice)
        }))
      }
      const jump=button('去选择 ↓',()=>{
        controls.scrollIntoView({block:'start'})
        choose.querySelector('button:enabled').focus({preventScroll:true})
      },'link')
      task.replaceChildren(box('line',title,hint('模拟时点 '+w.when+' · 北京时间')),
        tabs,box('line jump',hint('可切换代号阅读和比较。'),jump),reader,controls)
      change(pick.choice)
      view(Math.max(0,w.choices.findIndex(c=>c.id===pick.choice)))
    }
    windows.forEach((_,i)=>nav.append(button('',()=>show(i))))
    show(0)
  }

  const labels={A:'原版',B:'仅托付与角色',C:'完整改版',D:'贴近本人版'}
  const name=key=>key+' '+labels[key]
  const focus=report=>report.windows[0].entries.some(e=>e.label==='D')
  const latest=focus(data.groups[0])
  const owner=el('a','primary',latest?'盲选追加组 ↗':'自己盲选 ↗')
  owner.href='owner.html'
  owner.target='_blank'
  owner.rel='noopener noreferrer'
  bar.append(owner)
  const tabs=group('选择对照组','options groups')
  const body=box('report')
  const intro=box('intro',box('line',el('div','eyebrow','战略提示词对照  /  本机离线'),tabs),
    el('h1','','哪一版更懂你的取舍？'),
    el('p','lead','从你长期在意的事出发，看她能不能提出值得你重新考虑的新选择。'))
  main.append(intro,body)
  data.groups.forEach((report,i)=>{
    tabs.append(button(focus(report)?'追加验证':'初次对照',()=>showReport(report,i)))
  })
  tabs.hidden=data.groups.length===1
  showReport(data.groups[0],0)

  function showReport(report,index){
    select(tabs,tabs.children[index])
    const {summary,windows,model,effort,limit,archives}=report
    const cards=box('cards')
    const cases=el('section','cases')
    const topics=group('选择题型','options')
    const scenes=group('选择场次','scenes')
    const stage=box('stage')
    cases.append(box('line',el('h2','','逐场读终稿'),topics),scenes,stage)
    const types=Object.keys(kinds).filter(k=>summary[k])
    function changeKind(kind){
      select(topics,topics.children[types.indexOf(kind)])
      scenes.replaceChildren()
      const rows=windows.filter(w=>w.kind===kind)
      rows.forEach((w,i)=>{
        const b=button('',()=>{
          select(scenes,b)
          showCase(stage,w)
        })
        b.append(el('span','','模拟时点 '+w.when),el('strong','',verdict(w)))
        scenes.append(b)
      })
      scenes.firstChild.click()
    }
    for(const kind of types){
      topics.append(button(kinds[kind],()=>changeKind(kind)))
      cards.append(scorecard(kind,summary[kind],windows.filter(w=>w.kind===kind),()=>{
        changeKind(kind)
        topics.children[types.indexOf(kind)].focus({preventScroll:true})
        cases.scrollIntoView({block:'start'})
      }))
    }
    const context=focus(report)
      ?'追加验证只新跑 D。A、C 复用初次对照的原始结果，三版重新盲评。'
      :'初次对照中，B 仅改托付与角色，C 同时改了调度和研究阶段的提示词。'
    const note=box('context',hint(context),hint('同一模型在三个会话中轮换顺序盲评。至少两次单独选中才算多数首选，尚未经本人确认。'))
    const method=fold('怎么看这些数字',
      hint('同场三版使用同一份本地冻结快照，只能查已有记录与网页缓存，研究期间没有新联网检索。共 '+archives+' 份快照。模拟时点使用北京时间，资料可能提前冻结。'),
      hint('独立发现只相对给定历史而言，未必是本人没想过的方向。给定新题不代表模型会主动立项。'),
      hint('交付窗口是至少有一份终稿的场次。终稿包括正式和静默判断，静默判断没有通知本人。草稿、超时和等待均不计为交付。'),
      hint('新题立题时若决定暂缓，系统也会留下静默判断。表中单列这部分，便于区分主动收束与进一步查证。'),
      hint('评审只看已有课题标题、确认交付的判断以及终稿引文的部分节选。未提供共同原件的引用无法由评审独立确认。'),
      hint('新题栏只记从启动到交付的数量，不按开题次数排名。模型调用不计给定新题的固定分配步骤。课题超时与整场超时分开记录。'),
      hint('意见不一指三次所选集合不同，可能仍有多数首选。并列不拆票，三次都不选也计入无多数首选。'),
      hint('模型 '+model+' · '+effort+'。每场总预算 '+limit.calls+' 次，每个课题限时 '+limit.seconds+' 秒，整场 '+limit.window+' 秒。'),
      hint('登记摘要 '+report.registration),hint('报告摘要 '+report.digest))
    if(report.reference)method.append(hint('初次登记摘要 '+report.reference))
    const extra=[]
    if(index===0&&data.diagnostic){
      const detail=fold('交付时限复测 · 单独查看',
        hint('贴近本人版与时限修订版复用同一批材料及原时限。修订版提醒模型根据耗时估计能否按时完成，补全工具参数与个人材料的说明。新题交付含立题即暂缓。复测只看交付与中断，未加入上面的盲评。'))
      for(const [kind,title] of Object.entries(kinds)){
        const rows=data.diagnostic.filter(x=>x.kind===kind)
        if(!rows.length)continue
        const counts=k=>{
          const values=rows.map(x=>x[k])
          const sum=field=>values.reduce((total,r)=>total+r[field],0)
          return values.filter(r=>r.delivered).length+' / '+rows.length+' 场有终稿，新题交付 '+sum('newCompleted')+' / '+sum('newStarted')+' 项，其中立题即暂缓 '+sum('deferred')+' 项，课题超时 '+sum('timeout')+' 项'
        }
        detail.append(el('h3','',title),hint('贴近本人版　'+counts('before')),hint('时限修订版　'+counts('after')))
      }
      for(const row of data.diagnostic){
        const line=box('context',el('strong','','第 '+row.batch+' 批 · '+kinds[row.kind]+' · '+row.when))
        for(const k of ['before','after']){
          const r=row[k]
          line.append(hint((k==='before'?'贴近本人版':'时限修订版')+'　'+r.calls+' 次调用，'+r.delivered+' 份终稿，'+r.quiet+' 份静默，'+r.deferred+' 份立题即暂缓，'+r.timeout+' 项超时。'+(r.interrupted>r.timeout?'另有 '+(r.interrupted-r.timeout)+' 项中断。':'')+(r.windowTimeout?'整场超时。':'')))
        }
        if(row.after.answers.length)line.append(fold('阅读时限修订版终稿 · 未参加盲评',papers(row.after.answers)))
        detail.append(line)
      }
      extra.push(detail)
    }
    body.replaceChildren(note,cards,method,...extra,cases)
    changeKind(types[0])
  }
  function scorecard(kind,summary,rows,open){
    const {series,cases,mixed}=summary
    const count=rows.filter(w=>new Set(w.ballots.map(v=>v.preferred.slice().sort().join('|'))).size>1).length
    const card=el('section','card '+kind)
    const heading=el('h2','',kinds[kind])
    card.append(box('line',heading,button('查看 '+cases+' 场 ↓',open,'link')),
      hint(kind==='portfolio'?'模型自行决定研究什么、如何分配预算。':'统一给新题预算，结果不代表会主动立项。'))
    const table=el('table')
    table.setAttribute('aria-label',kinds[kind]+'交付与盲评')
    const head=table.createTHead().insertRow()
    head.append(el('th','','版本'))
    for(const s of series){
      const th=el('th','',s.label)
      th.scope='col'
      th.append(el('span','caption',labels[s.label]))
      head.append(th)
    }
    const body=table.createTBody()
    const row=(title,metric,cls='')=>{
      const tr=body.insertRow()
      tr.className=cls
      const th=el('th','',title)
      th.scope='row'
      tr.append(th)
      for(const s of series)tr.append(el('td','',metric(s)))
    }
    row('多数首选',s=>s.first,'first')
    row('交付窗口',s=>s.completed+' / '+cases)
    row('终稿总数',s=>s.delivered)
    row('其中静默',s=>s.quiet)
    if(series.some(s=>s.deferredAtChoice))row('立题即暂缓',s=>s.deferredAtChoice)
    row('课题超时',s=>s.timeout)
    if(series.some(s=>s.windowTimeout))row('整场超时',s=>s.windowTimeout)
    row('新题交付/启动',s=>s.newDelivery+' / '+s.started)
    row('模型调用',s=>s.calls)
    card.append(table,el('p','dissent','无多数首选 '+mixed+' 场　·　意见不一 '+count+' 场'))
    const concerns=series.filter(s=>s.concerns).map(s=>s.label+' '+s.concerns+' 场')
    if(concerns.length)card.append(el('p','warning','盲评风险标记 '+concerns.join('、')+'，尚未核实。'))
    return card
  }
  function verdict(w){
    const majority=w.majority
    const n=w.ballots.filter(v=>v.preferred.length===1&&v.preferred[0]===majority).length
    return n?majority+' · '+n+'/3':({tie:'均为并列',none:'均未选择',split:'无多数'})[majority]
  }
  function showCase(stage,w){
    const {entries,ballots}=w
    const variants=group('查看版本','options variants')
    const detail=box('detail')
    const meta='可见记录 '+w.visible+' 条，含缓存网页 '+w.web+' 条。'+
      (w.kind==='portfolio'?'总预算 ':'新题预算 ')+w.calls+' 次。'+
      (w.outside?'其中为外部材料预留 '+w.outside+' 次。':'')
    stage.replaceChildren(hint(meta),variants,detail)
    function view(i){
      select(variants,variants.children[i])
      const entry=entries[i],m=entry.metrics
      const info=el('aside')
      const run=box('run',el('h3','','分配与缺口'),
        hint(m.grants+' 项获配 · '+m.attempts+' 项启动 · '+m.delivered+' 份终稿 · '+m.calls+' 次调用'))
      if(entry.reason)run.append(fold('为什么这样分配',prose(entry.reason)))
      if(w.kind==='discovery')run.append(hint('统一给定新题，没有自主分配步骤。'))
      if(entry.error)run.append(el('p','warning',entry.error))
      if(m.windowTimeout)run.append(el('p','warning','整场超时'))
      if(m.grants>m.attempts)run.append(hint('另有 '+(m.grants-m.attempts)+' 项获配后未启动。'))
      if(!m.grants)run.append(hint(({idle:'本场未分配研究。',failed:'本场分配失败。',stale:'分配已失效。'})[m.status]))
      for(const study of entry.studies){
        const role=({lead:'已有线索',resume:'接续研究',new:'新题'})[study.role]
        const result=study.answer?(study.answer.source==='quiet'?'静默':'正式'):
          study.interruption==='timeout'?'超时':study.interruption?'中断':study.status==='waiting'?'等待':'未交付'
        const note=[role,result,study.calls+'/'+study.cap+' 次',Math.round(study.seconds)+' 秒']
        if(study.draft&&!study.answer)note.push('有草稿')
        if(study.review)note.push('有复核')
        if(study.invalid)note.push('有无效响应')
        run.append(el('p',study.answer?'trace':'trace warning',note.join(' · ')))
      }
      const votes=box('votes',el('h3','','三次盲评'),hint('评语保留当次代号。展开查看版本对应关系和对 '+entry.label+' 的评价。'))
      for(const [number,v] of ballots.entries()){
        const choice=v.preferred.length>1?'并列 '+v.preferred.join('、'):v.preferred.length?'首选 '+name(v.preferred[0]):'均不选'
        const note=v.notes.find(n=>n.label===entry.label)
        const reason=fold('第 '+(number+1)+' 次 · '+choice,
          el('p','mapping',v.map.map(([code,label])=>code+' → '+label).join('　')),
          prose(v.why),el('h4','',entry.label+' 的依据'),prose(note.basis),
          el('h4',note.critical?'warning':'',note.critical?'重大疑虑':'保留意见'),prose(note.caution))
        votes.append(reason)
      }
      const review=box('review',votes,run)
      if(m.delivered&&window.matchMedia('(max-width: 800px)').matches){
        const note=m.timeout?' · '+m.timeout+' 项超时':''
        info.append(fold('三次盲评与分配详情'+note,review))
      }else info.append(review)
      detail.replaceChildren(info,papers(entry.studies.filter(s=>s.answer).map(s=>s.answer)))
    }
    entries.forEach((entry,i)=>variants.append(button(name(entry.label),()=>switchPaper(variants,detail,()=>view(i)))))
    view(0)
  }
}
