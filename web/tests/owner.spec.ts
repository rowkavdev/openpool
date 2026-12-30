import {test,expect} from '@playwright/test'
test('Public project lookup makes one explicit anonymous read and filters results',async({page})=>{
  const requests:string[]=[]
  await page.route('https://api.github.com/**',async route=>{
    const request=route.request()
    const headers=await request.allHeaders()
    expect(['authorization','cookie','referer'].some(key=>key in headers)).toBeFalsy()
    requests.push(request.url())
    const profile={owner:{login:'Example'},private:false,disabled:false,archived:false,fork:false}
    await route.fulfill({headers:{'Access-Control-Allow-Origin':'*'},json:[
      {...profile,name:'notes'},{...profile,name:'story'},{...profile,name:'fork',fork:true},
      {...profile,name:'private',private:true},{...profile,name:'disabled',disabled:true},
      {...profile,name:'old',archived:true},{...profile,name:'../x'},
      {...profile,name:'other',owner:{login:'elsewhere'}},{...profile,name:'notes'},
    ]})
  })
  await page.setViewportSize({width:375,height:812})
  await page.goto('/signin')
  await page.getByRole('link',{name:'Find public projects by owner'}).click()
  const input=page.getByRole('textbox',{name:'GitHub username or organisation'})
  await input.fill('https://github.com/a/repo')
  await input.press('Enter')
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(/Enter a username/)
  await input.fill('https://github.com/example')
  expect(requests).toEqual([])
  await page.getByRole('button',{name:'Find projects'}).click()
  await expect(page.getByRole('article')).toHaveCount(2)
  expect(requests).toEqual(['https://api.github.com/users/example/repos?type=owner&sort=updated&per_page=100'])
  await page.getByRole('textbox',{name:'Filter public repositories'}).fill('notes')
  await expect(page.getByRole('article')).toHaveCount(1)
  await page.getByRole('link',{name:'Check opt-in'}).click()
  await expect(page.locator('#url')).toHaveValue('https://github.com/example/notes')
  expect(requests).toHaveLength(1)
})
test('GitHub rate limits surface without retries or stale results',async({page})=>{
  let n=0
  await page.route('https://api.github.com/**',r=>{n++;return r.fulfill({status:429,headers:{'Access-Control-Allow-Origin':'*'},json:{}})})
  await page.goto('/projects')
  await page.getByRole('textbox',{name:'GitHub username or organisation'}).fill('example')
  await page.getByRole('button',{name:'Find projects'}).click()
  await expect(page.getByRole('main').getByRole('alert')).toContainText('limited')
  expect(n).toBe(1)
})
