import {test,expect} from '@playwright/test'
import work from '../generated/work.json'

test('Public issues go to GitHub. Filters, saved links and share URLs survive refresh',async({page,context})=>{
  await context.grantPermissions(['clipboard-read','clipboard-write'])
  const first=work.items[0]
  const id=first.repo+'#'+first.number
  await page.goto('/browse/#issues')
  await expect(page.getByRole('heading',{level:1})).toHaveText('Public GitHub issues')
  await expect(page.locator('.wk-issue')).toHaveCount(work.items.length)
  await expect(page.locator('.wk-issue .wk-main').first()).toHaveAttribute('href','https://github.com/'+first.repo+'/issues/'+first.number)
  await expect(page.locator('.wk-issue a[href^="/issues"]')).toHaveCount(0)
  await page.getByRole('button',{name:'Save '+id}).click()
  await page.locator('.wk-langs button').filter({hasText:first.language}).first().click()
  await page.keyboard.press('/')
  const search=page.getByRole('searchbox')
  await expect(search).toBeFocused()
  await search.fill(id)
  await expect(page.locator('.wk-issue')).toHaveCount(1)
  await page.getByRole('button',{name:'Copy view link'}).click()
  await expect(page.getByRole('button',{name:'View link copied'})).toBeVisible()
  const link=await page.evaluate(()=>navigator.clipboard.readText())
  expect(link).toContain('#issues?language='+first.language)
  await page.goto(link)
  await page.reload()
  await expect(search).toHaveValue(id)
  await expect(page.locator('.wk-issue')).toHaveCount(1)
  await page.locator('.wk-views [href="#saved"]').click()
  await expect(page.locator('.wk-issue')).toHaveCount(1)
  await page.getByRole('button',{name:'Unsave '+id}).click()
  await expect(page.getByText('Your shortlist is empty')).toBeVisible()
})

test('Filters, keyboard, shortcuts and public URL prefill are usable without network checks',async({page})=>{
  const calls:string[]=[]
  await page.route('https://api.github.com/**',r=>{calls.push(r.request().url());return r.abort()})
  await page.goto('/browse/#issues')
  await page.getByRole('button',{name:/Filter issues/}).click()
  await page.getByRole('menuitemradio',{name:'Good first issue'}).click()
  await expect(page.locator('.wk-issue')).toHaveCount(work.items.filter(i=>i.label==='Good first issue').length)
  await page.getByRole('button',{name:/Sort issues/}).click()
  await page.getByRole('menuitemradio',{name:'Fewest comments'}).click()
  const counts=(await page.locator('.wk-count').allTextContents()).map(Number)
  expect(counts).toEqual([...counts].sort((a,b)=>a-b))
  await page.getByRole('searchbox').fill('https://example.net/org/repo/issues/23')
  await expect(page.locator('.wk-ref')).toHaveCount(0)
  await page.getByRole('searchbox').fill('https://github.com/rowkavdev/spec2mcp/issues/23')
  await expect(page.locator('.wk-ref')).toHaveAttribute('href','/issues/#rowkavdev/spec2mcp/issues/23')
  await page.getByRole('searchbox').press('Enter')
  await expect(page.locator('#issue-source')).toHaveValue('rowkavdev/spec2mcp/issues/23')
  expect(calls).toEqual([])
})

test('The Codex view offers real next actions without assuming permission',async({page})=>{
  await page.goto('/browse/#openpool')
  await expect(page.getByRole('heading',{level:1})).toHaveText('For Codex')
  const list=page.getByRole('combobox',{name:'Participating repository'})
  await list.selectOption('rowkavdev/spec2mcp')
  const url=await page.getByRole('link',{name:'Choose issue'}).getAttribute('href')
  expect(url).toContain('https://github.com/rowkavdev/spec2mcp/issues?')
  expect(new URL(url!).searchParams.get('q')).toBe('is:issue is:open no:assignee -label:openpool')
  await page.getByRole('textbox',{name:'GitHub issue or repository'}).fill('rowkavdev/spec2mcp#5')
  await page.getByRole('button',{name:'Review issue'}).click()
  await expect(page.locator('#issue-source')).toHaveValue('rowkavdev/spec2mcp/issues/5')
  await expect(page.getByText('Copy task',{exact:true})).toHaveCount(0)
})

test('An old bookmark stays reachable after leaving the discovery results',async({page})=>{
  await page.goto('/browse/#issues')
  await page.evaluate(()=>localStorage.setItem('openpool.saved.projects.v1','owner/example#43|../broken#1|https://other.invalid#2'))
  await page.goto('/browse/#saved')
  await page.reload()
  await expect(page.locator('.wk-older li')).toHaveCount(1)
  await expect(page.locator('.wk-older a')).toHaveAttribute('href','https://github.com/owner/example/issues/43')
  await page.locator('.wk-older button').click()
  await expect(page.getByText('Your shortlist is empty')).toBeVisible()
})

test('The main controls fit phones, tablets and desktops with reachable bookmarks',async({page})=>{
  await page.goto('/browse/#issues')
  await page.evaluate(()=>document.fonts.ready)
  for(const view of ['issues','projects','saved','openpool']){
    await page.locator('.wk-views a[href="#'+view+'"]').click()
    for(const width of [320,360,375,390,428,590,591,620,741,768,900,930,931,990,1024,1200,1440,1920]){
      await page.setViewportSize({width,height:850})
      const layout=await page.evaluate(()=>{
        const visible=[...document.querySelectorAll('.wk-views a,.wk-tools button,.wk-tools input,.wk-save,.wk-wait select')].filter(e=>e.getBoundingClientRect().width)
        const clipped=visible.filter(e=>{const b=e.getBoundingClientRect();return b.left<0||b.right>innerWidth+1})
        return [document.documentElement.scrollWidth,clipped.length]
      })
      expect(layout,view+' at '+width).toEqual([width,0])
    }
  }
})
