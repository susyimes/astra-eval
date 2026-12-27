import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { ROOT, ensure, hash, read, save, loadRun, resultFor, arms, name } from './core.mjs'
import { blindDecision } from './blind-view.mjs'
import { embedded, page, topbar } from './page.mjs'

export const realChoices = {unseen:'当时没看到',familiar:'知道了，没改变决定',changed:'让我改变了决定',saved:'帮我少做了事',cost:'反而多花了精力',unknown:'记不清'}
export const blindChoices = {A:'甲更有用',B:'乙更有用',tie:'都可以',neither:'都不想听',skip:'暂时跳过'}
export const outcomeChoices = {unknown:'还不知道',better:'结果更好',same:'没有差别',worse:'结果更差'}

export function ownerSet(manifest,rows,real=[],seed=randomBytes(24).toString('hex')) {
  const cases=new Map(manifest.cases.map(c=>[c.id,c]))
  // No arm IDs, case labels, grading guidelines, judges or operational traces in the page.
  const eligible=rows.filter(r=>r.astra?.ok && r.direct?.ok).sort((a,b)=>hash([seed,a.id]).localeCompare(hash([seed,b.id])))
  const mapping=[]
  const first=parseInt(hash(seed).slice(0,4),16)%2
  const order=eligible.map((_,i)=>({rank:hash([seed,'position',i]),offset:(i+first)%2}))
    .sort((x,y)=>x.rank.localeCompare(y.rank))
  const blind=eligible.map((r,i)=>{
    const [A,B]=order[i].offset?[...arms].reverse():arms
    const {question,now,records}=cases.get(r.id)
    const key='Q'+(i+1)
    mapping.push({key,id:r.id,A,B,digests:arms.map(a=>hash(r[a]))})
    return {key,now,question,records,A:blindDecision(r[A].decision),B:blindDecision(r[B].decision)}
  })
  const actual=real.map((r,i)=>{
    ensure(typeof r.when==='string' && typeof r.text==='string' && r.text.trim().length>0,'Invalid field decision')
    return {key:'F'+(i+1),when:r.when,text:r.text}
  })
  const data={version:2,blind,actual,realChoices,blindChoices,outcomeChoices}
  const packetId=hash(data).slice(0,24)
  const map={packetId,manifest:hash(manifest),mapping,actual:actual.map(x=>({key:x.key,digest:hash([x.when,x.text])}))}
  return {data:{packetId,...data},map}
}
export function ownerPage(data) {
  const shell=topbar([],'查看来源与结果','report.html')+
    '<main id="top" class="reader"><div class="reader-intro"><div class="eyebrow">本机记录 · 仅供本人</div>'+
    '<h1>哪一条帮到了你？</h1><p class="lead">先选一条，再看来源。真实经历与模拟偏好分开记录。</p></div>'+
    '<div class="tabs" id="tabs"></div><section id="task" aria-live="polite"></section>'+
    '<div class="export"><div><strong id="count"></strong><p id="saved"></p></div>'+
    '<button class="btn" id="save" type="button">导出反馈</button></div>'+
    '<p class="muted footnote">本页离线运行。选择只在本机浏览器保存，不会通知主脑。导出的文件可用项目的 feedback 命令导入。<button type="button" id="clear" class="link">清除本页选择</button></p>'+
    '<noscript>请在本机浏览器中启用 JavaScript 以进行盲选。</noscript></main>'
  const script='const study='+embedded(data)+';\n'+readFileSync(join(ROOT,'src','owner-ui.js'),'utf8')
  return page('本人反馈',shell,script,'owner')
}
export function provisionOwner(dir,m,rows,real,readOnly=false) {
  const folder=join(dir,'owner')
  const identity=hash([hash(m),rows.map(r=>[r.id,r.astra?.ok?hash(r.astra):null,r.direct?.ok?hash(r.direct):null]),real]).slice(0,32)
  const file=join(folder,identity+'.seed.json')
  if(readOnly) ensure(existsSync(file),'Owner seed missing')
  if (!existsSync(file)) save(file,{seed:randomBytes(24).toString('hex')})
  const {map,data}=ownerSet(m,rows,real,read(file).seed)
  const mapFile=join(folder,data.packetId+'.json')
  if(readOnly) ensure(existsSync(mapFile),'Owner map missing')
  if (!existsSync(mapFile)) save(mapFile,map)
  else ensure(hash(read(mapFile))===hash(map),'Owner packet mismatch')
  return ownerPage(data)
}
export function decodeFeedback(map,value) {
  ensure(value?.packetId===map.packetId && Array.isArray(value.picks) && value.picks.length>0,'Invalid feedback packet')
  const seen=new Set()
  return value.picks.map(r=>{
    ensure(r && typeof r.key==='string' && !seen.has(r.key) && typeof r.choice==='string','Invalid or duplicate feedback')
    seen.add(r.key)
    const real=map.actual.find(x=>x.key===r.key)
    if (real) {
      ensure(Object.hasOwn(realChoices,r.choice) && Object.hasOwn(outcomeChoices,r.outcome),'Bad outcome')
      ensure(['changed','saved','cost'].includes(r.choice) || r.outcome==='unknown','Outcome not applicable')
      return {type:'actual',id:real.digest,choice:r.choice,outcome:r.outcome}
    }
    const item=map.mapping.find(x=>x.key===r.key)
    ensure(item && Object.hasOwn(blindChoices,r.choice) && r.outcome==null,'Bad blind preference')
    return {type:'blind',id:item.id,choice:r.choice==='A'||r.choice==='B'?item[r.choice]:r.choice}
  })
}
export function importFeedback(dir,value) {
  const m=loadRun(dir)
  const map=read(join(dir,'owner',name(value.packetId)+'.json'))
  ensure(map.manifest===hash(m),'Wrong run')
  for (const e of map.mapping) {
    const c=m.cases.find(x=>x.id===e.id)
    ensure(c && arms.every((a,i)=>hash(resultFor(dir,m,c,a))===e.digests[i]),'Answer changed')
  }
  const rows=decodeFeedback(map,value)
  rows.sort((a,b)=>a.id.localeCompare(b.id))
  const digest=hash([value.packetId,rows])
  const folder=join(dir,'feedback')
  // Consecutive imports of the same export are idempotent. A -> B -> A is
  // a genuine new decision and must stay in the local history.
  while(true) {
    const reports=history(folder)
    if (reports.at(-1)?.digest===digest) break
    const seq=(reports.at(-1)?.seq??0)+1
    try {
      save(join(folder,String(seq).padStart(10,'0')+'.json'),{
        packetId:value.packetId,rows,digest,seq,importedAt:new Date().toISOString()})
      break
    } catch(e) { if(e.code!=='EEXIST') throw e }
  }
  return {actual:rows.filter(r=>r.type==='actual').length,blind:rows.filter(r=>r.type==='blind').length,digest}
}
function history(folder) {
  if (!existsSync(folder)) return []
  return readdirSync(folder).filter(f=>f.endsWith('.json')).map(f=>read(join(folder,f)))
    .sort((a,b)=>(a.seq??0)-(b.seq??0)||a.importedAt.localeCompare(b.importedAt))
}
export function ownerSummary(dir) {
  const folder=join(dir,'feedback')
  if (!existsSync(folder)) return null
  const latest=new Map()
  for(const r of history(folder)) {
    ensure(hash([r.packetId,r.rows])===r.digest,'Feedback digest mismatch')
    for(const x of r.rows) latest.set(x.type+'-'+x.id,x)
  }
  const byType=type=>[...latest.values()].filter(r=>r.type===type)
  const actual=byType('actual'),blind=byType('blind')
  const tally=(rs,key)=>Object.fromEntries([...Map.groupBy(rs,r=>r[key])].map(([k,v])=>[k,v.length]))
  return {actual:tally(actual,'choice'),outcomes:tally(actual,'outcome'),blind:tally(blind,'choice')}
}
