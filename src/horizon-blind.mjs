// Private, local projection. Separate assignment and disclosures from model input.
import {randomInt} from 'node:crypto'
import {ensure,hash} from './core.mjs'
import {arms,axes,delivered} from './horizon.mjs'

const glyphs=[['K','T','W'],['Q','P','N'],['D','H','L']]
const labels=pass=>glyphs[pass-1]
const clean=x=>JSON.parse(JSON.stringify(x))
const same=(a,b)=>hash(a)===hash(b)
const squeeze=s=>s.replace(/\s+/gu,' ').trim()
const clip=(s,n)=>s.length<=n?s:s.slice(0,n-1)+'…'
const privateId=/\b(?:w|a|j|run|as|job|p|r|v)_[a-z0-9-]{10,}\b/gi

export function assignment(rand=randomInt){
  const first=[...arms]
  for(let i=first.length-1;i>0;i--){
    const j=rand(i+1)
    ;[first[i],first[j]]=[first[j],first[i]]
  }
  const direction=rand(2)?1:2
  return first.map((_,i)=>first.map((__,j)=>first[(i*direction+j)%3]))
}

export function verifyOrder(order){
  const balanced=a=>Array.isArray(a)&&same(a.toSorted(),arms)
  ensure(Array.isArray(order)&&order.length===3&&order.every(balanced)&&
    arms.every((_,i)=>balanced(order.map(p=>p[i]))),'Unbalanced anonymous order')
}

export function blindText(s,redact=x=>x,alias=new Map()){
  return redact(s)
    .replace(privateId,id=>alias.get(id)??'[编号]')
    .replace(/\b[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\b/gi,'[编号]')
    .replace(/\b[0-9a-f]{32,}\b/gi,'[编号]')
    .replace(/\b[A-Z]:[\\/][^\s，。；、“”‘’"'<>|?*]+/gi,'[本地路径]')
    .replace(/(?:\/(?:Users|home)\/)[^/\s]+(?:\/[^\s]+)?/g,'[本地路径]')
    .replace(/(https?:\/\/[^#?\s]+)[?#]\S*/gi,'$1')
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi,'[邮箱]')
    .replace(/(?<!\d)(?:\+?86[ -]?)?1[3-9]\d{9}(?!\d)/g,'[电话]')
}

function passage(text,quotes,limit){
  const loc=quotes.map(q=>text.indexOf(q)).find(i=>i>=0)
  if(text.length<=limit)return text
  if(loc==null){
    // Spread uncited context across substantial paragraphs. Navigation
    // and cookie banners would otherwise often be the entire web excerpt.
    const lines=text.split('\n').map(squeeze).filter(s=>s.length>=95)
    if(lines.length<3)return clip(text,limit)
    const n=Math.floor((limit-6)/3)
    return [lines[0],lines[Math.floor(lines.length/2)],lines.at(-1)].map(s=>clip(s,n)).join(' … ')
  }
  const left=Math.max(0,Math.min(loc-Math.floor(limit/4),text.length-limit))
  return (left?'…':'')+text.slice(left,left+limit)+(left+limit<text.length?'…':'')
}

// Only conclusions reached in this run. The common background is independent
// of label order. Questions, proposals and past answers are not owner consent.
export function projectAnswers({input,bodies},{documents,sourceText,redactSensitive}){
  const final=Object.fromEntries(arms.map(k=>[k,bodies[k].studies.filter(delivered)]))
  const refs=new Map(),quotes=new Map()
  for(const t of Object.values(final).flat()){
    for(const c of t.cited){
      const v=t.versions.find(x=>x.ref===c.ref)
      ensure(v&&typeof v.stored==='boolean','Missing citation version')
      const d=documents.get(c.ref)
      if(d)ensure(v.stored&&v.hash===hash(d.content)&&v.source===d.source,'Changed archived source')
      if(refs.has(c.ref))ensure(same(refs.get(c.ref),v),'Cross-arm version conflict')
      refs.set(c.ref,v)
    }
    for(const g of t.final.grounds??[]){
      if(!quotes.has(g.ref))quotes.set(g.ref,new Set())
      quotes.get(g.ref).add(g.quote)
    }
  }
  const ids=[...refs.keys()].sort()
  const alias=new Map(ids.map((id,i)=>[id,'R'+String(i+1).padStart(3,'0')]))
  const safe=s=>blindText(s,redactSensitive,alias)
  const masked=obj=>JSON.parse(JSON.stringify(obj,(_,v)=>typeof v==='string'?safe(v):v))
  const usable=d=>d&&['observation','web','work','workspace','feedback','decision','quiet','vision','inquiry','lead','plan','claim','research'].includes(d.source)
  const text=new Map()
  const materials=ids.map(id=>{
    const d=documents.get(id),meta=refs.get(id),key=alias.get(id)
    if(!d&&meta.source==='vision'&&Object.values(final).flat().some(t=>
      t.stages?.some(x=>x.job===t.id&&x.ref===id&&x.source==='vision'&&t.final.refs?.includes(id))))return null
    if(!usable(d))return {key,type:meta.source??'unknown',note:'无共同原件节选，不能独立确认'}
    const value=sourceText(d)
    text.set(id,value)
    const quote=[...(quotes.get(id)??[])].sort()
    const title=d.title.replace(/ · (?:incremental\/|evidence\/ledger).*$/,'')
    return {key,type:d.source,author:d.author,project:d.project,at:d.happenedAt??d.at,
      title:clip(squeeze(title),180),gap:d.gap?clip(squeeze(d.gap),130):undefined,
      excerpt:squeeze(passage(value,quote,d.source==='web'?1600:800))}
  }).filter(Boolean)
  const archive=new Map()
  for(const d of documents.values()){
    if(!['decision','quiet','vision','lead','inquiry','plan'].includes(d.source))continue
    const title=squeeze(safe(d.title))
    if(!title)continue
    if(!archive.has(d.source))archive.set(d.source,new Set())
    archive.get(d.source).add(title)
  }
  const past=Object.fromEntries([...archive].map(([k,v])=>[k,[...v]]))
  const note='已有课题与结论仅列去重标题，可能遗漏或过期。lead、inquiry 是提案。quiet 是静默判断，decision 是正式判断。' +
    '共用材料为各份终稿引用的历史节选，省略和脱敏可能损失信息。user 是本人，machine 是执行者，web 是历史网页。' +
    '引文命中只说明原件内能找到文字，不代表推理成立。每份可有多条结论，整体比较，各自只能用它实际引用的材料支持主张。'
  const outputs=Object.fromEntries(arms.map(k=>[k,final[k].map(t=>{
    const f=t.final
    const grounds=f.grounds?.map(g=>{
      const raw=documents.get(g.ref)?.content,value=text.get(g.ref)
      const found=value!==undefined&&!!g.quote&&(value.includes(g.quote)||raw.includes(g.quote))
      return {ref:alias.get(g.ref)??'未附',claim:g.claim,quote:g.quote,match:found?'命中':'未确认'}
    })
    const linked=t.stages?.find(x=>x.job===t.id&&x.source==='vision'&&f.refs?.includes(x.ref))
    const vision=f.vision??linked?.vision
    return {source:f.source,title:f.title,content:f.content,finding:f.finding,revisit:f.revisit,
      vision,citations:t.cited.filter(c=>c.ref!==linked?.ref).map(c=>alias.get(c.ref)),grounds}
  })]))
  return {common:{at:input.asOf,note,past,materials:masked(materials)},outputs:masked(outputs)}
}

export function packet(projection,order,pass){
  verifyOrder(order)
  ensure([1,2,3].includes(pass),'Invalid pass')
  return clean({...projection.common,alternatives:labels(pass).map((id,i)=>{
    const delivered=projection.outputs[order[pass-1][i]]
    return {id,delivered:delivered.length?delivered:'没有战略交付'}
  })})
}

export function parser(z,pass){
  const id=z.enum(labels(pass)),score=z.number().int().min(0).max(2),note=z.string().min(1)
  const row=z.strictObject({id,...Object.fromEntries(axes.map(k=>[k,score])),critical:z.boolean(),basis:note,caution:note})
  return z.strictObject({assessments:z.array(row).length(3),preferred:z.array(id).max(3),why:note})
}

export function decodeReading(orders,pass,v){
  verifyOrder(orders)
  const order=orders[pass-1],names=labels(pass)
  const key=id=>order[names.indexOf(id)]
  ensure(same(v.assessments.map(x=>x.id).toSorted(),names.toSorted())&&
    v.preferred.every(x=>names.includes(x))&&new Set(v.preferred).size===v.preferred.length,'Bad judge labels')
  return {pass,order,preferred:v.preferred.map(key),why:v.why,
    assessments:v.assessments.map(({id,...rest})=>({arm:key(id),...rest}))}
}
