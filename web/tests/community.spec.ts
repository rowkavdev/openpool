import {test,expect} from '@playwright/test'
import {participation,formatNumber,profileTask,issueSearchURL} from '../lib/community'
import snapshot from '../generated/community.json'

test('community directory reflects the verified snapshot and filters eligible projects',async({page})=>{
  const {ready,total,projects,issues,profiles,owners,history}=participation(snapshot)
  await page.goto('/community/')
  await expect(page.getByRole('heading',{name:'Community',exact:true})).toBeVisible()
  await expect(page.locator('main dl dd strong')).toHaveText([total,issues,profiles,owners].map(formatNumber))
  await page.getByText('History and coverage',{exact:true}).click()
  await expect(page.locator('main tbody tr')).toHaveCount(history.length)
  const list=page.getByRole('region',{name:'Participating projects'})
  const input=list.getByRole('textbox')
  await expect(list.getByRole('listitem')).toHaveCount(Math.min(10,projects.length))
  if(projects.length){
    await expect(list.getByRole('listitem').first().getByRole('link').first()).toHaveAttribute('href','/issues/#'+projects[0].repo.toLowerCase())
  }
  const toggle=list.getByRole('button',{name:'With eligible issues'})
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed','true')
  await expect(list.getByRole('listitem')).toHaveCount(Math.min(10,projects.filter(row=>(row.issues??0)>0).length))
  await input.fill('no projects have spaces in their name')
  await expect(list.getByRole('listitem')).toHaveCount(0)
  if(ready){
    await list.getByRole('button',{name:'Reset filters'}).click()
    await expect(input).toHaveValue('')
    await expect(toggle).toHaveAttribute('aria-pressed','false')
  }
})

test('profile task remains reviewable on mobile without clipboard access',async({page})=>{
  await page.setViewportSize({width:360,height:780})
  await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:undefined}))
  await page.goto('/community/#profile')
  await page.getByText('History and coverage',{exact:true}).click()
  await page.getByText('Review task and file',{exact:true}).click()
  await expect(page.locator('main pre')).toHaveText(profileTask)
  await page.getByRole('button',{name:'Copy profile task'}).click()
  await expect(page.getByRole('textbox',{name:'Select and copy the profile task'})).toHaveValue(profileTask)
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(361)
})

test('issue refresh needs a click, preserves history and retains prior counts on failure',async({page})=>{
  const {projects,issues}=participation(snapshot)
  const url=issueSearchURL(projects)
  test.skip(!url,'Requires a verified snapshot with one-page search coverage')
  const repo=projects[projects.length-1].repo
  const item={repository_url:'https://api.github.com/repos/'+repo,number:17,state:'open',
    locked:false,assignee:null,assignees:[],labels:[{name:'openpool'}]}
  const requests:string[]=[]
  await page.route('https://api.github.com/**',async route=>{
    const request=route.request()
    requests.push(request.url())
    expect(request.method()).toBe('GET')
    expect(request.headers().authorization).toBeUndefined()
    const headers={'access-control-allow-origin':'*'}
    if(requests.length===3)return route.fulfill({status:429,headers,json:{}})
    await route.fulfill({headers,json:{total_count:2,incomplete_results:requests.length===2,
      items:[item,{...item,number:18,locked:true}]}})
  })
  await page.setViewportSize({width:360,height:760})
  await page.goto('/community/')
  const refresh=page.getByRole('button',{name:'Refresh issues'})
  const list=page.getByRole('region',{name:'Participating projects'})
  const eligible=page.locator('main dl dd').nth(1)
  await page.getByText('History and coverage',{exact:true}).click()
  const history=await page.locator('main tbody tr').allTextContents()
  await list.getByRole('button',{name:'With eligible issues'}).click()
  await expect(list.getByRole('button',{name:'With eligible issues'})).toHaveAttribute('aria-pressed','true')
  await refresh.evaluate(button=>(button as HTMLButtonElement).click())
  expect(requests).toHaveLength(0)
  await refresh.click()
  await expect(page.getByText(/1 eligible issue · Refreshed/)).toBeVisible()
  expect(requests).toEqual([url])
  await expect(eligible.locator('strong')).toHaveText('1')
  await expect(eligible.locator('span')).toHaveText('Snapshot · '+formatNumber(issues))
  await expect(list.getByRole('listitem')).toHaveCount(1)
  await expect(list.getByRole('listitem').getByRole('link').first()).toHaveAttribute('href','/issues/#'+repo.toLowerCase())
  for(const message of [/incomplete results/,/limited requests/]){
    await refresh.click()
    await expect(page.getByText(message)).toBeVisible()
    await expect(eligible.locator('strong')).toHaveText('1')
    await expect(list.getByRole('listitem')).toHaveCount(1)
    await expect(page.getByText(/1 eligible issue · Refreshed/)).toBeVisible()
  }
  expect(requests).toHaveLength(3)
  expect(await page.locator('main tbody tr').allTextContents()).toEqual(history)
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(361)
})
