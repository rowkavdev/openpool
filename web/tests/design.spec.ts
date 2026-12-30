import {test,expect} from '@playwright/test'

test('The example works with reduced motion enabled',async({page})=>{
  await page.goto('/')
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
