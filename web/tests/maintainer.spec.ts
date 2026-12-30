import {test, expect, type Page} from '@playwright/test'
import {agentTask, labelDescription, rule, setupPatch} from '../lib/maintainer'
import {createHash} from 'node:crypto'

async function asset(page:Page,button:string){
  const pending=page.waitForEvent('download')
  await page.getByRole('button',{name:button}).click()
  const file=await pending
  const reader=await file.createReadStream()
  const chunks:Buffer[]=[]
  for await(const chunk of reader)chunks.push(Buffer.from(chunk))
  return {name:file.suggestedFilename(),contents:Buffer.concat(chunks).toString()}
}
async function open(page:Page,hash=''){
  await page.goto('/join/'+hash)
  await expect(page.locator('html')).toHaveAttribute('data-tool-ready','join')
}
const mode=(page:Page,name:string)=>page.getByRole('group',{name:'Setup method'}).getByRole('button',{name})
const edit=(page:Page)=>page.getByRole('link',{name:'Review file on GitHub'})

test('One task with no repo field, login, public requests or executable download',async({page})=>{
  const calls:string[]=[]
  await page.route('https://**/*',r=>{calls.push(r.request().url());return r.abort()})
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async (s:string)=>{document.documentElement.dataset.copied=s}}})
  })
  await open(page,'#example/test-repo')
  await expect(page.getByText('example/test-repo',{exact:true})).toBeVisible()
  await expect(page.getByRole('textbox')).toHaveCount(0)
  await page.getByText('View task',{exact:true}).click()
  expect(await page.locator('.setup-task pre').textContent()).toBe(agentTask)
  await page.getByRole('button',{name:'Copy setup task'}).click()
  expect(await page.locator('html').getAttribute('data-copied')).toBe(agentTask)
  await page.getByRole('button',{name:'Copy label',exact:true}).click()
  expect(await page.locator('html').getAttribute('data-copied')).toBe('openpool')
  await mode(page,'Manual').click()
  expect(await asset(page,'Download patch')).toEqual({name:'openpool.patch',contents:setupPatch})
  expect(await asset(page,'Save JSON')).toEqual({name:'openpool.json',contents:rule+'\n'})
  await page.getByText('Labels, downloads & sharing').click()
  await page.getByRole('button',{name:'Prepare invitation'}).click()
  await page.getByRole('button',{name:'Show QR code'}).click()
  await expect(page.locator('canvas')).toBeVisible()
  await expect(page.getByRole('link',{name:'Open contributor view'})).toHaveAttribute('href','/issues/#example/test-repo')
  await expect(page.getByRole('link',{name:'Browse issues'})).toHaveAttribute('href','https://github.com/example/test-repo/issues')
  expect(calls).toEqual([])
})

test('Clipboard denial exposes the same selectable task and all three choices fit phones',async({page})=>{
  await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:undefined}))
  await open(page)
  await page.getByRole('button',{name:'Copy setup task'}).click()
  await expect(page.getByRole('textbox',{name:'Select and copy this text'})).toHaveValue(agentTask)
  for (const name of ['Agent','GitHub','Manual']){
    await mode(page,name).click()
    for (const width of [320,360,390,820,1440]){
      await page.setViewportSize({width,height:840})
      await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+1)
    }
  }
})

type State='missing'|'existing'|'no-label'|'off'|'changed'|'moved'|'limited'|'private'|'symlink'|'issues-off'|'no-folder'|'delayed'
async function track(page:Page){
  let state:State='missing', hits=0
  const calls:string[]=[]
  const slug='example/test-repo'
  const pin='a'.repeat(40), root='b'.repeat(40), folder='c'.repeat(40)
  await page.route('https://api.github.com/**',async route=>{
    const request=route.request()
    expect(request.method()).toBe('GET')
    const headers=await request.allHeaders()
    expect(['authorization','cookie','referer'].some(k=>k in headers)).toBeFalsy()
    const suffix=new URL(request.url()).pathname.replace('/repos/'+slug,'')
    calls.push(suffix)
    const send=async(json:unknown,status=200)=>route.fulfill({status,json,headers:{
      'access-control-allow-origin':'*','access-control-expose-headers':'x-ratelimit-remaining,x-ratelimit-reset',
      'x-ratelimit-remaining':'48','x-ratelimit-reset':String(Math.floor(Date.now()/1000)+3000)}})
    if(state==='limited')return send({},429)
    if(state==='private')return send({},404)
    if(state==='delayed')return route.abort()
    const bytes=Buffer.from(state==='off'?'{"openpool":1,"enabled":false}':rule)
    const blob=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')
    if(suffix==='')return send({id:33,name:'test-repo',owner:{login:'example',id:12,type:'Organization'},
      full_name:state==='moved'?'example/other':slug, default_branch:'trunk',has_issues:state!=='issues-off',
      visibility:'public',private:false,archived:false,fork:false,disabled:false,mirror_url:null})
    if(suffix==='/git/ref/heads/trunk')return send({ref:'refs/heads/trunk',object:{type:'commit',sha:state==='changed'&&++hits>1?root:pin}})
    if(suffix==='/git/commits/'+pin)return send({sha:pin,tree:{sha:root}})
    if(suffix==='/git/trees/'+root)return send({sha:root,truncated:false,tree:state==='no-folder'?[]:[
      {path:'.github',type:state==='symlink'?'blob':'tree',mode:state==='symlink'?'120000':'040000',sha:folder}]})
    if(suffix==='/git/trees/'+folder)return send({sha:folder,truncated:false,tree:['off','existing','no-label'].includes(state)?
      [{path:'openpool.json',type:'blob',mode:'100644',sha:blob,size:bytes.length}]:[]})
    if(suffix==='/git/blobs/'+blob)return send({sha:blob,size:bytes.length,encoding:'base64',content:bytes.toString('base64')})
    if(suffix==='/labels/openpool')return state==='no-label'?send({},404):send({url:request.url(),name:'openpool',description:labelDescription})
    throw Error('Unexpected public read: '+suffix)
  })
  return {calls,set:(s:State)=>{state=s;hits=0}}
}

test('Default branch comes from GitHub and every edit discards the draft',async({page})=>{
  const mock=await track(page)
  await open(page,'#example/test-repo')
  await mode(page,'GitHub').click()
  const input=page.getByRole('textbox',{name:'Public GitHub repository'})
  await expect(input).toHaveValue('example/test-repo')
  await input.fill('https://github.com/Example/test-repo/')
  expect(mock.calls).toHaveLength(0)
  await input.press('Enter')
  await expect(edit(page)).toBeVisible()
  const url=new URL((await edit(page).getAttribute('href'))!)
  expect(url.pathname).toBe('/example/test-repo/new/trunk')
  expect(url.searchParams.get('filename')).toBe('.github/openpool.json')
  expect(url.searchParams.get('value')).toBe(rule+'\n')
  expect(mock.calls).toHaveLength(7)
  await page.setViewportSize({width:360,height:840})
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(361)
  await input.fill('oops/../bad')
  await expect(edit(page)).toHaveCount(0)
  await input.press('Enter')
  await expect(page.getByRole('main').getByRole('alert')).toBeVisible()
  expect(mock.calls).toHaveLength(7)
  mock.set('no-folder')
  await input.fill('example/test-repo')
  await input.press('Enter')
  await expect(edit(page)).toBeVisible()
  await page.evaluate(()=>{location.hash='example/different'})
  await expect(input).toHaveValue('example/different')
  await expect(edit(page)).toHaveCount(0)
})

test('Quick jump finds agent setup and a late public response cannot overwrite a new repo',async({page})=>{
  await page.goto('/')
  await page.getByRole('button',{name:/Quick jump/}).click()
  await page.getByRole('combobox').fill('setup')
  await page.getByRole('option',{name:/For maintainers/}).click()
  await expect(page.getByRole('button',{name:'Copy setup task'})).toBeVisible()
  await mode(page,'GitHub').click()
  let release!:()=>void
  const delayed=new Promise<void>(resolve=>{release=resolve})
  await page.route('https://api.github.com/**',async route=>{
    await delayed
    await route.fulfill({status:429,headers:{'access-control-allow-origin':'*'},json:{}}).catch(()=>{})
  })
  const input=page.getByRole('textbox')
  await input.fill('example/original')
  const sent=page.waitForRequest('https://api.github.com/repos/example/original')
  await input.press('Enter')
  await sent
  await input.fill('example/new')
  release()
  await expect(page.getByRole('button',{name:'Check repository'})).toBeVisible()
  await expect(page.locator('.setup-result')).toHaveCount(0)
  await expect(edit(page)).toHaveCount(0)
})

test('An existing policy, ambiguity or a refused request never produces an editor link',async({page})=>{
  const mock=await track(page)
  await open(page,'#example/test-repo')
  await mode(page,'GitHub').click()
  await expect(page.getByRole('textbox')).toHaveValue('example/test-repo')
  for(const state of ['off','existing','no-label','changed','moved','limited','private','symlink','issues-off','delayed'] as const){
    mock.set(state)
    await page.getByRole('button',{name:/^Check (repository|again)$/}).click()
    await expect(page.locator('.setup-result')).toBeVisible()
    await expect(edit(page)).toHaveCount(0)
    if(state==='off'||state==='existing'){
      await expect(page.getByRole('link',{name:'View existing file'})).toBeVisible()
      await expect(page.locator('.setup-result')).toContainText(state==='off'?'opted out':'OpenPool is ready')
    }
    if(state==='no-label')await expect(page.locator('.setup-result')).toContainText('missing openpool label')
    if(state==='limited')await expect(page.locator('.setup-result')).toContainText('limited')
  }
})
