import {test,expect} from '@playwright/test'
import snapshot from '../generated/work.json'
import roster from '../generated/projects.json'

test('The landing page only features enrolled projects and clearly identifies the demo',async({page,context})=>{
  await context.grantPermissions(['clipboard-read','clipboard-write'])
  const response=await page.goto('/')
  expect(await response!.text()).not.toContain('kubernetes/kubernetes')
  const main=page.getByRole('main')
  await expect(main.getByRole('heading',{level:1})).toContainText('Use spare Codex time')
  await expect(main.getByRole('link',{name:'Browse projects'})).toHaveAttribute('href','/browse/')
  await expect(main.getByRole('link',{name:'Add a project'})).toHaveAttribute('href','/join/')
  const featured=main.locator('li a')
  await expect(featured).toHaveCount(4)
  for(const url of await featured.evaluateAll(nodes=>nodes.map(n=>n.getAttribute('href')))){
    expect(url).toMatch(/^\/browse\/#projects\?q=/)
    const repo=decodeURIComponent(url!.split('q=')[1])
    expect(roster.projects.map(p=>p.repo)).toContain(repo)
  }
  const demo=main.getByRole('region',{name:/Fictional issue/})
  await expect(demo.getByText('Example')).toBeVisible()
  await demo.getByRole('button',{name:'Preview result'}).click()
  await expect(demo.locator('code')).toHaveCount(1)
  await demo.getByRole('button',{name:'Show changes'}).click()
  await demo.getByRole('button',{name:'Copy sample patch'}).click()
  await expect(demo.getByRole('status')).toHaveText('Sample patch copied')
  const patch=await page.evaluate(()=>navigator.clipboard.readText())
  // The Windows clipboard converts line breaks to CRLF.
  expect(patch.replaceAll('\r\n','\n')).toContain('-[Get started](docs/Guide.md)\n+[Get started](docs/guide.md)')
  await featured.first().click()
  await expect(page.locator('.repo-tile')).toHaveCount(1)
  await expect(page.locator('.wk-issue')).toHaveCount(0)
})

test('Legacy views open inside browse and keep their original filters',async({page})=>{
  await page.goto('/#issues?label=first')
  await expect(page).toHaveURL(/\/browse\/#issues\?label=first$/)
  await expect(page.locator('.wk-issue.first')).toHaveCount(snapshot.items.filter(i=>i.label==='Good first issue').length)
  await expect(page.locator('.wk-issue.help')).toHaveCount(0)
  await page.goto('/#projects')
  await expect(page.locator('.repo-tile')).toHaveCount(roster.projects.length)
  await expect(page.getByRole('heading',{level:1})).toHaveText('OpenPool projects')
  await page.goto('/#openpool')
  await expect(page.getByRole('heading',{level:1})).toHaveText('For Codex')
  await expect(page.locator('.wk-rules')).toHaveCount(0)
})

test('Every external issue has project guidance and a direct human link only',async({page})=>{
  await page.goto('/browse/#issues')
  await expect(page.locator('.wk-rules')).toHaveCount(snapshot.items.length)
  await expect(page.locator('.wk-issue a[href^="/issues"]')).toHaveCount(0)
  const dialog=page.getByRole('dialog')
  for(const repo of new Set(snapshot.items.map(i=>i.repo))){
    const row=page.locator('.wk-issue').filter({hasText:repo}).first()
    await row.getByRole('button',{name:/Rules for/}).click()
    await expect(dialog.getByText('Public GitHub listing · Outside OpenPool')).toBeVisible()
    await expect(dialog.getByRole('link').first()).toHaveAttribute('href',/^https:\/\//)
    await expect(dialog.getByRole('link',{name:'Issue thread'})).toHaveAttribute('href',new RegExp('^https://github.com/'+repo+'/issues/'))
    if(repo==='kubernetes/kubernetes'){
      await expect(dialog.getByText(/Disclose AI help/)).toBeVisible()
      await expect(dialog.getByText(/Leave the parent issue unassigned/)).toBeVisible()
    }
    if(repo==='nodejs/node')await expect(dialog.getByText(/Do not automate fixes/)).toBeVisible()
    await page.keyboard.press('Escape')
  }
})

test('Landing controls and the external rows stay within narrow screens',async({page})=>{
  for(const path of ['/','/browse/#issues']){
    await page.goto(path)
    if(path!=='/')await page.locator('.wk-rules').first().waitFor()
    await page.evaluate(()=>document.fonts.ready)
    for(const width of [320,360,375,390,428,590,620,741,860,871,924,1024,1200,1440,1920]){
      await page.setViewportSize({width,height:800})
      const checks=await page.evaluate(()=>[document.documentElement.scrollWidth,
        [...document.querySelectorAll('main :is(a,button,summary)')].filter(e=>{
          const b=e.getBoundingClientRect()
          return b.width>0&&(b.left<0||b.right>innerWidth+1)
        }).length])
      expect(checks,path+' width '+width).toEqual([width,0])
    }
  }
})
