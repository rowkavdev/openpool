import {test,expect} from '@playwright/test'

test('The directory fits, has direct actions and loads a local interactive map',async({page})=>{
  await page.goto('/')
  const hero=page.locator('.board-hero')
  await expect(hero.getByRole('link',{name:'Explore projects'})).toHaveAttribute('href','#projects')
  await expect(hero.getByRole('link',{name:'Add a project'})).toHaveAttribute('href','/join/')
  await page.evaluate(()=>document.fonts.ready)
  await expect(page.locator('.water-pin')).toHaveCount(3)
  for(const width of [320,360,390,430,640,700,701,720,768,895,896,900,1024,1280,1440,1920]){
    await page.setViewportSize({width,height:900})
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+1)
    const hit=await page.locator('.water-pin').evaluateAll(nodes=>nodes.every(n=>{
      const r=n.getBoundingClientRect()
      return r.left>=0&&r.right<=innerWidth&&n.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
    }))
    expect(hit,'Map at '+width).toBeTruthy()
  }
})

test('Reduced motion keeps the water fixed and the example works',async({page})=>{
  await page.goto('/')
  const water=page.locator('.pool-water canvas')
  await expect.poll(()=>water.evaluate((el:HTMLCanvasElement)=>el.width)).toBeGreaterThan(500)
  const first=await water.evaluate((el:HTMLCanvasElement)=>el.toDataURL())
  await page.mouse.move(750,290,{steps:7})
  expect(await water.evaluate((el:HTMLCanvasElement)=>el.toDataURL())===first).toBe(true)
  await page.getByRole('link',{name:'Try the demo'}).click()
  await page.getByRole('button',{name:/Choose an issue by/}).click()
  await page.getByRole('menuitemradio',{name:'Oldest issue'}).click()
  await expect(page.getByText('daybook',{exact:true})).toBeVisible()
  await page.getByRole('button',{name:'Review fix'}).click()
  await expect(page.getByRole('dialog').getByRole('checkbox')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await page.getByRole('button',{name:/Choose an issue by/}).click()
  await page.getByRole('menuitemradio',{name:'Most links'}).click()
  await expect(page.getByText('lantern',{exact:true})).toBeVisible()
  await page.getByRole('button',{name:'Review fix'}).click()
  await expect(page.getByRole('dialog').getByRole('checkbox')).toHaveCount(3)
})

test('The project finder exposes its maintainer guide when requested',async({page})=>{
  await page.goto('/explore/')
  await expect(page.locator('html')).toHaveAttribute('data-tool-ready','explore')
  await expect(page.getByRole('heading',{level:1})).toHaveCount(1)
  await expect(page.locator('#pack')).toBeHidden()
  await page.getByText('How do I list my project?').click()
  await expect(page.locator('#pack')).toBeEnabled()
  await expect(page.locator('#pack')).toBeVisible()
})
