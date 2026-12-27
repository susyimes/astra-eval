import { chromium } from 'playwright-core'
import { existsSync, mkdirSync } from 'node:fs'
import { join,resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { strict as assert } from 'node:assert'
import { read,runPath } from '../src/core.mjs'
import { decodeFeedback } from '../src/owner.mjs'

const dir=runPath(process.argv[2]||'winter')
const output=resolve(dir,'checks')
mkdirSync(output,{recursive:true})
const executablePath=process.env.CHROME_PATH || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium','/usr/bin/google-chrome'
].find(existsSync)
assert(executablePath,'Set CHROME_PATH to a local Chromium browser')
const browser=await chromium.launch({executablePath,headless:true,args:['--disable-background-networking','--disable-sync','--disable-component-update']})
const errors=[]
try {
  for(const [width,height] of [[1440,960],[390,844],[320,700]]) {
    const context=await browser.newContext({viewport:{width,height},acceptDownloads:true,offline:true})
    const page=await context.newPage()
    page.on('pageerror',err=>errors.push(err.message))
    page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text())})
    page.on('request',req=>{if(/^https?:/.test(req.url())) errors.push('network request')})
    const goto=file=>page.goto(pathToFileURL(join(dir,file)).href)
    const checkWidth=async()=>assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'overflow '+width)
    const shot=async key=>page.screenshot({path:join(output,key+'-'+width+'.png')})
    await goto('report.html')
    await checkWidth()
    const segments=page.locator('.segments i')
    if(await segments.count()) {
      const sizes=await segments.evaluateAll(items=>items.map(el=>el.getBoundingClientRect().width))
      assert(Math.max(...sizes)-Math.min(...sizes)<1 && Math.min(...sizes)>0,'Distorted chart widths')
    }
    assert(await page.locator('.dot').evaluateAll(ds=>ds.every(d=>d.offsetHeight===d.offsetWidth)),'Dot size')
    await shot('home')
    for(const selector of ['#versions','#strategy','#field','#all-trials','.study-paths','#diagnosis','.duel']) {
      const el=page.locator(selector).first()
      if(!(await el.count()))continue
      await el.evaluate(n=>n.scrollIntoView({block:'start',behavior:'instant'}))
      await checkWidth()
      if(width!==320)await shot(selector.slice(1))
      const detail=el.locator('details').first()
      if(await detail.count()){
        await detail.evaluate(n=>{n.open=true})
        await checkWidth()
        await detail.evaluate(n=>{n.open=false})
      }
    }
    const lab=page.locator('.lab').first()
    if(await lab.count()) {
      await lab.scrollIntoViewIfNeeded()
      await page.evaluate(()=>document.querySelector('.lab').scrollIntoView({block:'start',behavior:'instant'}))
      await shot('lab')
      for (const box of await page.locator('.wait-box').all()) {
        const slider=box.locator('input')
        const initial=await slider.inputValue()
        for (const value of ['0',await slider.getAttribute('max'),initial]) {
          await slider.fill(value)
          const valid=await box.evaluate(el=>{
            const cutoff=Number(el.querySelector('input').value)
            return [...el.querySelectorAll('.wait-track')].every(row=>
              parseInt(row.querySelector('span').textContent,10)===JSON.parse(row.dataset.times).filter(n=>n<=cutoff).length)
          })
          assert(valid,'Elapsed delivery totals')
        }
      }
      await lab.evaluate(n=>n.scrollIntoView({block:'start',behavior:'instant'}))
      await lab.locator('button.toggle').click()
      assert.equal(await lab.locator('.case[data-alert="0"]:visible').count(),0)
      await lab.locator('button.toggle').click()
      await lab.locator('.case > summary').first().click()
      await lab.locator('.case[open] .evidence > summary').first().click()
      await checkWidth()
    }
    if(existsSync(join(dir,'owner.html'))) {
      const jump=page.locator('.feedback-entry a')
      if(await jump.count()){
        await jump.click()
        assert.equal(await page.locator('.actual').count(),1)
        await checkWidth()
        await goto('report.html')
      }
      await goto('owner.html')
      await checkWidth()
      await shot('owner')
      const per=page.locator('#task .choice')
      if(await per.count()) {
        const actual=page.locator('button.tab').filter({hasText:'真实建议'})
        if(await actual.count()){
          await actual.click()
          await per.nth(2).click()
          await page.locator('.pick-area .choices').nth(1).locator('button').nth(1).click()
          await page.reload()
          await actual.click()
          assert.equal(await page.locator('#task .choice[aria-pressed=true]').count(),2)
        }
        const blind=page.locator('button.tab').filter({hasText:'匿名对照'})
        if(await blind.count()) {
          await blind.click()
          assert.equal(await page.locator('.answer').count(),2)
          await checkWidth()
          await shot('blind')
          await per.first().click()
          if(await page.getByText('看下一条 →').count())await page.getByText('看下一条 →').click()
        }
        const promise=page.waitForEvent('download')
        await page.locator('#save').click()
        const download=await promise
        const payload=read(await download.path())
        const map=read(join(dir,'owner',payload.packetId+'.json'))
        assert(decodeFeedback(map,payload).length>0)
        // Exercise export in an ephemeral profile. Do not import smoke-test votes.
        page.once('dialog',d=>d.accept())
        await page.locator('#clear').click()
        assert(await page.locator('#save').isDisabled())
        await checkWidth()
      }
    }
    console.log(width,'ok')
    await context.close()
  }
  assert.deepEqual(errors,[])
} finally { await browser.close() }
