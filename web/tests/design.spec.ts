import {test,expect} from '@playwright/test'

test('The homepage fits, has two actions, and uses the local artwork',async({page})=>{
  await page.goto('/')
  const hero=page.locator('.op-hero')
  const art=hero.locator('img')
  await expect(hero.getByRole('link')).toHaveCount(2)
  await expect(hero.getByRole('link',{name:'Explore projects'})).toHaveAttribute('href','/explore/')
  await page.evaluate(()=>document.fonts.ready)
  for (const width of [320,360,390,430,640,768,900,1024,1280,1440,1920]){
    await page.setViewportSize({width,height:900})
    await art.evaluate(async (el:HTMLImageElement)=>{await el.decode()})
    const measurements=await hero.evaluate(node=>{
      const box=(q:string)=>node.querySelector(q)!.getBoundingClientRect()
      const a=box('a'),b=box('a:last-child')
      const title=box('h1')
      return {width:document.documentElement.scrollWidth,actions:Math.abs(a.top-b.top),gap:b.left-a.right,
        visible:title.bottom<a.top&&a.bottom<=node.getBoundingClientRect().bottom,
        local:new URL(node.querySelector('img')!.currentSrc).origin===location.origin}
    })
    expect(measurements.width).toBeLessThanOrEqual(width+1)
    expect(measurements.actions).toBeLessThan(1)
    expect(measurements.gap).toBeGreaterThan(5)
    expect(measurements.visible&&measurements.local).toBe(true)
  }
})

test('Reduced motion keeps the light fixed and the example works',async({page})=>{
  await page.goto('/')
  const glow=page.locator('.op-halo')
  const start=await glow.boundingBox()
  await page.mouse.move(50,260)
  await page.mouse.move(970,290,{steps:7})
  expect((await glow.boundingBox())?.x).toBe(start?.x)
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
