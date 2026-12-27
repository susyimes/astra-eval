import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { ensure,read,runPath } from './core.mjs'

// A private recipe lets a plain report refresh retain its supporting studies.
// Only run names and local JSON file names are accepted from this optional file.
export function reportOptions(dir,values={}) {
  const file=join(dir,'report-config.json')
  const cfg=existsSync(file)?read(file):{}
  const lists=['also','probes','duels','references']
  const names=['field','editor']
  ensure(Object.keys(cfg).every(k=>lists.includes(k)||names.includes(k)),'Unknown report setting')
  const result={}
  for(const k of lists) {
    const examples=values[k]?.split(',')??cfg[k]??[]
    ensure(Array.isArray(examples)&&new Set(examples).size===examples.length,'Bad report list')
    result[k]=examples.map(runPath)
  }
  for(const k of names) {
    if(values[k]!==undefined) result[k]=values[k]
    else if(cfg[k]!==undefined){
      ensure(typeof cfg[k]==='string' && /^[a-z0-9][a-z0-9_-]{0,80}\.json$/.test(cfg[k]),'Bad report data file')
      result[k]=join(dir,cfg[k])
    }
    if(result[k]!==undefined) ensure(existsSync(result[k]),'Report data file missing')
  }
  return result
}
