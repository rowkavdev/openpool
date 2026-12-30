import {test,expect} from '@playwright/test'
import {projectUrl} from '../lib/routes'

test('Search tools, clear the results and follow existing guide links', async({page})=>{
  await page.goto('/docs#limits')
  const main=page.getByRole('main')
  await expect(main.locator('#limits:target')).toBeVisible()
  await expect(main.getByRole('link',{name:'Full manual'})).toHaveAttribute('href',projectUrl+'/blob/main/docs/README.md')
  const search=main.getByRole('searchbox')
  await page.keyboard.press('/')
  await expect(search).toBeFocused()
  await search.fill('tagged issues')
  await expect(main.locator('#guide-results a')).toHaveCount(1)
  await search.press('ArrowDown')
  await expect(main.getByRole('link',{name:'Tagged issues'})).toBeFocused()
  await search.focus()
  await search.press('Escape')
  await expect(main.getByRole('link',{name:'Set up a project'})).toBeVisible()
  await search.fill('nonexistenttool')
  await expect(main.getByText('No matching guides')).toBeVisible()
  await main.getByRole('button',{name:'Show all guides'}).click()
  await expect(search).toBeFocused()
  await search.fill('demo')
  await page.goto('/docs#privacy')
  await expect(main.locator('#privacy:target')).toBeVisible()
  await expect(search).toHaveValue('')
  for(const width of [320,390,768,1280]){
    await page.setViewportSize({width,height:800})
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+1)
  }
})
