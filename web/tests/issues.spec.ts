import {test,expect,type Page} from '@playwright/test'
import {createHash} from 'node:crypto'
import {rule} from '../lib/maintainer'

const slug='example/project', base='https://api.github.com/repos/'+slug
const pin='1'.repeat(40), root='2'.repeat(40), folder='3'.repeat(40)
const bytes=Buffer.from(rule+'\n')
const blob=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')

async function setup(page:Page,hash=slug) {
  const calls:string[]=[]
  const issue={number:42,id:999,title:'Add a streaming codec',state:'open',locked:false,body:'HOSTILE BODY',
    repository_url:base,labels:[{id:7,name:'openpool'}],assignees:[],updated_at:'2026-01-01T00:00:00Z'}
  const list=[issue,{...issue,id:1000,number:43,title:'Fix a crash'},{...issue,id:1001,number:44,locked:true}]
  const responses:Record<string,unknown>={
    '': {id:123,name:'project',full_name:slug,owner:{login:'example',id:11,type:'User'},default_branch:'main',has_issues:true,visibility:'public',private:false,fork:false,archived:false,disabled:false,mirror_url:null},
    '/git/ref/heads/main':{ref:'refs/heads/main',object:{type:'commit',sha:pin}},
    ['/git/commits/'+pin]:{sha:pin,tree:{sha:root}},
    ['/git/trees/'+root]:{sha:root,truncated:false,tree:[{mode:'040000',type:'tree',sha:folder,path:'.github'}]},
    ['/git/trees/'+folder]:{sha:folder,truncated:false,tree:[{mode:'100644',type:'blob',size:bytes.length,sha:blob,path:'openpool.json'}]},
    ['/git/blobs/'+blob]:{sha:blob,size:bytes.length,encoding:'base64',content:bytes.toString('base64')},
    '/issues?state=open&labels=openpool&sort=created&direction=desc&per_page=100':list,
    '/issues/42':issue
  }
  await page.route('https://api.github.com/**',async route=>{
    const request=route.request()
    expect(request.method()).toBe('GET')
    const headers=await request.allHeaders()
    expect(['cookie','authorization','referer'].some(name=>name in headers)).toBeFalsy()
    expect(request.url().startsWith(base)).toBeTruthy()
    const suffix=request.url().slice(base.length)
    expect(Object.hasOwn(responses,suffix)).toBeTruthy()
    calls.push(suffix)
    return route.fulfill({json:responses[suffix],headers:{
      'access-control-allow-origin':'*','access-control-expose-headers':'x-ratelimit-remaining,x-ratelimit-reset',
      'x-ratelimit-remaining':'40','x-ratelimit-reset':String(Math.floor(Date.now()/1000)+3000)}})
  })
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async (text:string)=>{document.documentElement.dataset.copied=text}}})
  })
  await page.goto('/issues/#'+hash)
  await expect(page.locator('html')).toHaveAttribute('data-tool-ready','issues')
  await expect(page.locator('#issue-source')).toHaveValue(hash)
  expect(calls).toHaveLength(0)
  return {calls,issue}
}

test('Browse tagged features, review a specific issue and copy only pinned instructions',async({page})=>{
  const {calls}=await setup(page)
  await page.getByRole('button',{name:'Find issues'}).click()
  const rows=page.getByRole('main').getByRole('article')
  await expect(rows).toHaveCount(2)
  expect(calls).toHaveLength(12)
  await expect(rows.first()).toContainText('Fix a crash')
  await page.getByRole('searchbox').fill('codec')
  await expect(rows).toHaveCount(1)
  await expect(rows.getByRole('link',{name:'GitHub'})).toHaveAttribute('href','https://github.com/'+slug+'/issues/42')
  await rows.getByRole('button',{name:'Review task'}).click()
  await expect(page.locator('#issue-task')).toBeVisible()
  expect(calls).toHaveLength(16)
  expect(calls[12]).toBe('/issues/42')
  const task=await page.locator('#issue-task').inputValue()
  expect(task).toContain(pin)
  expect(task).toContain(rule)
  expect(task).toContain('https://github.com/'+slug+'/issues/42')
  expect(task).not.toMatch(/codec|HOSTILE BODY/)
  await rows.getByRole('button',{name:'Copy agent task'}).click()
  await expect(page.locator('html')).toHaveAttribute('data-copied',task)
  await page.setViewportSize({width:360,height:800})
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(361)
  await page.locator('#issue-source').fill('other/project')
  await expect(page.locator('#issue-task')).toHaveCount(0)
  await expect(rows).toHaveCount(0)
})

test('A direct issue link loses its handoff when a maintainer withdraws the label',async({page})=>{
  const {calls,issue}=await setup(page,slug+'/42')
  await page.locator('#issue-source').fill('https://github.com/'+slug+'/issues/42')
  await page.locator('#issue-source').press('Enter')
  await expect(page.getByRole('button',{name:'Review task'})).toBeVisible()
  expect(calls[8]).toBe('/issues/42')
  issue.labels=[]
  await page.getByRole('button',{name:'Review task'}).click()
  await expect(page.getByText(/Issue unavailable/)).toBeVisible()
  await expect(page.locator('#issue-task')).toHaveCount(0)
  expect(calls).toHaveLength(16)
})

test('Issue shorthand and incoming links only prefill the check until submitted',async({page})=>{
  const {calls}=await setup(page,slug+'/issues/42')
  const source=page.locator('#issue-source')
  await source.fill(slug+'#42')
  await expect(page.getByRole('button',{name:'Check issue',exact:true})).toBeEnabled()
  expect(calls).toHaveLength(0)
  await source.press('Enter')
  await expect(page.getByRole('article')).toHaveCount(1)
  expect(calls[8]).toBe('/issues/42')
  await page.getByRole('button',{name:'Clear project'}).click()
  await expect(source).toHaveValue('')
  await expect(page.getByRole('article')).toHaveCount(0)
  await expect(page).toHaveURL(/\/issues\/$/)
  await source.fill('https://example.org/'+slug+'#42')
  await source.press('Enter')
  await expect(page.getByText(/Enter owner\/repo/)).toBeVisible()
  expect(calls).toHaveLength(12)
})

test('Searching the cached directory is local and selecting a row checks that exact repository',async({page})=>{
  const calls:string[]=[]
  await page.route('https://api.github.com/**', route=>{
    calls.push(route.request().url())
    return route.fulfill({status:404,json:{},headers:{'access-control-allow-origin':'*'}})
  })
  await page.goto('/issues/')
  await expect(page.locator('html')).toHaveAttribute('data-tool-ready','issues')
  await expect(page.getByRole('heading',{level:1})).toHaveText('Check an issue')
  await page.locator('#issue-source').fill('spec2mcp')
  const project=page.getByRole('button',{name:'Find issues for rowkavdev/spec2mcp'})
  await expect(project).toBeVisible()
  expect(calls).toHaveLength(0)
  await page.setViewportSize({width:320,height:720})
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(321)
  await project.click()
  await expect(page.locator('#issue-source')).toHaveValue('rowkavdev/spec2mcp')
  await expect(page.locator('.iq-message')).toBeVisible()
  await expect.poll(()=>calls.length).toBe(1)
  expect(calls[0]).toBe('https://api.github.com/repos/rowkavdev/spec2mcp')
  await expect(page.locator('#issue-task')).toHaveCount(0)
})
