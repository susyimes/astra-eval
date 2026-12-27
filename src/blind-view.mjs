import { projectDecision } from './engine.mjs'
import { timestamp } from './core.mjs'

// Normalise presentation, preserving the instant. Never guess the timezone of
// a free-form reminder or silently fix an invalid calendar date.
export function blindDecision(value) {
  const answer=projectDecision(value)
  if(typeof answer.revisitAt==='string'){
    try {
      const iso=timestamp(answer.revisitAt)
      answer.revisitAt=new Date(Date.parse(iso)+8*3600_000).toISOString().replace('Z','+08:00')
    } catch { /* keep raw text visible */ }
  }
  return answer
}
