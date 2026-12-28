// One additional treatment. Keep both prior arms bound to their original
// inputs, receipts and timestamps. Never put a previous response in a model input.
import {strict as a} from 'node:assert'
import {join,resolve} from 'node:path'
import {ROOT,hash,read,freeze,name} from '../src/core.mjs'
import {criteria,fingerprint,register} from './horizon-protocol.mjs'

export const focusCriteria=criteria+`
本次本人补充说明，现阶段更希望聚焦于离自己近、和自己有直接关系的事情，过于发散会有代价。首选时优先看建议是否能改变本人面临的具体取舍，其次考察长远价值、注意力成本和证据。所谓近，是本人有真实的利害、可用的积累、受限的愿望或承担的代价。最近做过、套上项目名、泛泛说能迁移都不足以证明。旧经历或远处的变化也可能与本人切身相关。只要有根据，主动收窄、保留原路或放弃都可以很有价值。novel 仍按原定义独立评估。basis 请点出它能或不能改变本人哪项决定，caution 写出最薄弱的一环。不得假定当事人已经认可这个判断。`

export const rubricFor=cfg=>cfg.regime==='focus'?focusCriteria:criteria
export function registerExperiment(path){
  const cfg=read(path)
  if(!cfg.regime)return register(path)
  a.equal(cfg.regime,'focus')
  a.notEqual(resolve(cfg.output),resolve(cfg.reference))
  const original=read(join(cfg.reference,'registered.json'))
  a.ok(!original.reuse&&Object.keys(original.trials).length)
  const protocol=fingerprint(path),code=fingerprint(join(ROOT,'scripts/horizon-replay.mjs'))
  const {A,C}=original.versions
  a.equal(A.code,code)
  a.equal(C.code,code)
  const trials={}
  let candidate
  for(const c of cfg.cases){
    const id=name(c.id)
    a.equal(c.order,'C')
    a.ok(!Object.hasOwn(trials,id))
    const matched=read(join(cfg.output,'matched',id+'.json'))
    a.deepEqual(matched,read(join(cfg.reference,'matched',id+'.json')))
    a.equal(matched.archive,fingerprint(c.snapshot))
    a.deepEqual(matched.limit,cfg.limit)
    const row=read(join(cfg.output,'C',id+'.input.json'))
    const {case:scenario,input,...version}=row
    a.deepEqual([scenario,input,row.arm,row.protocol,row.code],[id,matched,'C',protocol,code])
    candidate??=version
    a.deepEqual(candidate,version)
    trials[id]={C:hash(row)}
  }
  a.deepEqual(Object.keys(trials).sort(),Object.keys(original.trials).sort())
  for(const key of ['goal','stageCode','heartbeat','personality','build']){
    a.equal(new Set([A[key],C[key],candidate[key]]).size,3)
  }
  a.equal(candidate.profile,C.profile)
  const receipt={protocol,criteria:hash(focusCriteria),trials,versions:{C:candidate},
    reuse:{root:resolve(cfg.reference),registration:hash(original),labels:['A','C','D']}}
  freeze(join(cfg.output,'registered.json'),receipt)
  return receipt
}
