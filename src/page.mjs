import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT } from './core.mjs'
export const esc = value => String(value ?? '').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
export const embedded = value=>JSON.stringify(value).replace(/[<>&\u2028\u2029]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'))
export const fmt = (x,n=1)=> x==null || !Number.isFinite(x)?'—':x.toFixed(n)
export const clockCN = text=>new Date(Date.parse(text)+8*3600e3).toISOString().slice(0,16).replace('T',' ')
export function page(title,body,script='',kind='report') {
  const css=readFileSync(join(ROOT,'src','style.css'),'utf8')
  const checksum=createHash('sha256').update(script).digest('base64')
  const csp="default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-"+checksum+"'; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'"
  return '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<meta http-equiv="Content-Security-Policy" content="'+csp+'"><meta name="referrer" content="no-referrer"><title>'+
    esc(title)+' · Astra Eval</title><style>'+css+'</style></head><body class="'+esc(kind)+'">'+body+
    (script?'<script>'+script+'</script>':'')+'</body></html>'
}
export function topbar(links,button,url) {
  return '<header><div class="bar"><a class="brand" href="#top" aria-label="回到顶部">'+
    '<svg aria-hidden="true" width="30" height="30" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14.5" stroke="currentColor" fill="none" stroke-width="1.2"/><path fill="currentColor" d="M16 3 Q17 15 29 16 Q17 17 16 29 Q15 17 3 16 Q15 15 16 3"/><circle cx="23" cy="9" r="1.7" fill="var(--orange)"/></svg>Astra <span>Eval</span></a>'+
    '<nav>'+links.map(([s,l])=>'<a href="#'+s+'">'+esc(l)+'</a>').join('')+'</nav>'+
    '<a class="btn top-action" href="'+esc(url)+'">'+esc(button)+' <span aria-hidden="true">↗</span></a></div></header>'
}
