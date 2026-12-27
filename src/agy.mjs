import { execFile } from 'node:child_process'
import { mkdtempSync, rmdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { promisify } from 'node:util'
import { ensure, hash, read, save } from './core.mjs'
import { accept, checkedKey, validateVerdict } from './blind.mjs'

const run=promisify(execFile)
export function asJSON(raw) {
  const s=raw.trim().replace(/^\x60\x60\x60(?:json)?\s*/i,'').replace(/\s*\x60\x60\x60$/,'')
  return JSON.parse(s)
}
export function judgePrompt(packet,key) {
  const {packetId,...body}=packet
  ensure(packetId===key.packetId && hash(body).slice(0,20)===packetId,'Unmatched judge packet')
  const prompt='独立完成下面的中文盲评。仅依据本次消息，不调用工具，不访问文件、网络或任何外部资源，不使用先前记忆。不要推测来源。'+
    '只返回符合 policy.format 的一个 JSON 对象。评分项 a 和 b 均为按顺序填的五个整数，contrasts 里的 a 和 b 则各是一个整数。'+
    '每处 why 给出两份答案具体的决策差异或共同点。正文只写结论依据，不要写思维过程。\n'+JSON.stringify(packet)
  ensure(JSON.stringify(prompt).length<30000,'Use smaller groups for this CLI platform')
  return prompt
}
export async function judgeAgy(dir,tag,packetFile,output,{reviewer='agy',binary='agy',effort='medium'}={}) {
  const key=checkedKey(dir,tag)
  const packet=read(packetFile)
  const prompt=judgePrompt(packet,key)
  const cwd=mkdtempSync(join(tmpdir(),'astra-eval-judge-'))
  let result
  try {
    const args=['--no-server','--disable-slash-commands','--effort',effort,'--print-timeout','600s','--output-format','json','-p',prompt]
    const response=await run(binary,args,{cwd,windowsHide:true,encoding:'utf8',timeout:630000,maxBuffer:4*1024*1024})
    result=JSON.parse(response.stdout.trim())
  } catch {
    throw new Error('agy call failed. Check CLI availability and quota.')
  } finally {
    try { rmdirSync(cwd) } catch { /* Never remove files produced by another program. */ }
  }
  ensure(result.status==='SUCCESS' && result.num_turns===1,'agy did not return a single independent answer')
  const verdict=asJSON(result.response)
  save(output,verdict)
  validateVerdict(verdict,key)
  return {...accept(dir,tag,reviewer,verdict),effort,seconds:result.duration_seconds}
}
