// Decode a voluntarily supplied local selection. Never post results or
// change either the model scores or the user's Astra state.
import {parseArgs} from 'node:util'
import {read,ensure} from '../src/core.mjs'
import {interpretChoices} from '../src/horizon-view.mjs'
const {values:{root,report,file}}=parseArgs({options:{
  root:{type:'string'},report:{type:'string'},file:{type:'string'}
}})
ensure(root&&report&&file,'Use --root TRIAL_DIR --report HORIZON_JSON --file EXPORTED_CHOICES_JSON')
console.log(JSON.stringify(interpretChoices(root,read(report),read(file)),null,2))
