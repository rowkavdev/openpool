import {chromium} from '@playwright/test'
import {AxeBuilder} from '@axe-core/playwright'
const base='http://127.0.0.1:48760'
const browser=await chromium.launch({channel:process.env.OP_BROWSER||'chrome',headless:true})
try{
  const ctx=await browser.newContext({reducedMotion:'reduce',serviceWorkers:'block'})
  await ctx.route('**/*',route=>route.request().url().startsWith(base+'/')?route.continue():route.abort())
  const page=await ctx.newPage()
  const cases=process.argv.length>2?process.argv.slice(2):['/','/signin','/docs','/projects','/explore/','/check/','/join/','/cards/','/cards/invite/','/history/','/find/','/local/','/plan/','/setup/','/try/','/run/','/run/#example','/codex/','/codex/#sample=14']
  if(process.argv.length<=2)cases.push('/community','/issues/','/demo','/browse/','/browse/#saved','/browse/#openpool','/browse/#issues')
  for(const path of cases){
    await page.goto(base+path)
    if(!path.startsWith('/browse/')&&path.split('/').length>2)await page.waitForSelector('html[data-tool-ready]')
    if(path.startsWith('/browse/'))await page.locator('.wk-views a[aria-current=page]').filter({hasText:({'/browse/#openpool':'For Codex','/browse/#issues':'GitHub','/browse/#saved':'Saved'})[path]||'Projects'}).waitFor()
    await page.evaluate(()=>document.fonts.ready)
    const issues=(await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze()).violations
    if(issues.length)process.exitCode=1
    console.log(path,issues.length?'issues '+JSON.stringify(issues.map(v=>[v.id,v.nodes.length,v.nodes.slice(0,4).map(n=>n.target.join(' ')),v.nodes[0].failureSummary?.slice(0,140)])):'pass')
  }
}finally{await browser.close()}
