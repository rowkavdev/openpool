// Own server, ephemeral profile, synthetic OAuth responses. No contact with GitHub.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {setTimeout as pause} from 'node:timers/promises'
import {chromium} from '@playwright/test'
const base='http://127.0.0.1:48761'
const fresh=()=>randomBytes(40).toString('base64url')
const server=spawn(process.execPath,['--import','./tests/provider-fixture.mjs','node_modules/next/dist/bin/next','start','-p','48761','-H','127.0.0.1'],{
  env:{...process.env,NODE_ENV:'production',NEXT_TELEMETRY_DISABLED:'1',OPENPOOL_FIXTURE:'local-only',
    AUTH_URL:base,AUTH_GITHUB_ID:'test-openpool',AUTH_GITHUB_SECRET:fresh(),AUTH_SECRET:fresh()},
  stdio:['ignore','pipe','pipe'],windowsHide:true
})
let browser,started=false,stage='start'
server.stdout.on('data',chunk=>{if(chunk.toString().includes('Ready in'))started=true})
server.stderr.on('data',chunk=>{
  const problem=chunk.toString().match(/OpenPool sign-in did not complete\. ([A-Za-z]+)/)
  if(problem)console.log('Fixture auth response',problem[1])
  if(chunk.toString().includes('EADDRINUSE'))console.log('Fixture port is in use')
})
try{
  for(let i=0;i<150&&server.exitCode===null&&!started;i++)await pause(100)
  assert(started&&server.exitCode===null)
  browser=await chromium.launch({channel:process.env.OP_BROWSER||'chrome',headless:true})
  const page=await browser.newPage({reducedMotion:'reduce',serviceWorkers:'block'})
  page.setDefaultTimeout(10500)
  let approved=0
  const extra=[]
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url())
    if(url.origin===base)return route.continue()
    if(url.origin==='https://github.com'&&url.pathname==='/login/oauth/authorize'){
      const q=url.searchParams
      const callback=base+'/api/auth/callback/github'
      if(q.get('client_id')!=='test-openpool'||q.get('redirect_uri')!==callback||!q.get('state')||!q.get('code_challenge'))return route.abort()
      approved++
      return route.fulfill({status:302,headers:{Location:callback+'?'+new URLSearchParams({state:q.get('state'),code:'fixture-code'})}})
    }
    if(url.origin==='https://api.github.com'&&url.pathname==='/users/sample-maintainer/repos'&&route.request().method()==='GET'){
      const headers=await route.request().allHeaders()
      assert(!headers.cookie&&!headers.authorization&&!headers.referer)
      return route.fulfill({headers:{'Access-Control-Allow-Origin':'*'},json:[{name:'cactus',private:false,owner:{login:'sample-maintainer'}}]})
    }
    extra.push(url.origin)
    return route.abort()
  })
  stage='start sign-in'
  await page.goto(base+'/signin')
  await page.getByRole('button',{name:'Continue with GitHub'}).click()
  stage='return to account'
  await page.waitForURL(base+'/account')
  assert.equal(approved,1)
  stage='check session'
  const session=await page.evaluate(async()=>await (await fetch('/api/auth/session')).json())
  assert.deepEqual(session.user,{name:'sample-maintainer',email:null,image:null})
  assert.deepEqual(Object.keys(session).sort(),['expires','user'])
  const authenticated=(await page.context().cookies(base)).find(c=>c.name.endsWith('.session-token'))
  assert(authenticated?.httpOnly)
  stage='load public projects'
  await page.getByRole('button',{name:'Load public repositories'}).click()
  await page.getByText('sample-maintainer/cactus').waitFor()
  stage='sign out'
  await page.getByRole('button',{name:'@sample-maintainer'}).click()
  await page.getByRole('menuitem',{name:'Sign out'}).click()
  await page.waitForURL(base+'/')
  assert.equal(await page.evaluate(async()=>await (await fetch('/api/auth/session')).json()),null)
  assert.deepEqual(extra,[])
  console.log('Local fixture passed: OAuth callback, minimal session, public lookup and sign-out')
}catch{
  console.error('Local fixture failed at',stage)
  process.exitCode=1
}finally{
  if(browser)await browser.close()
  if(server.exitCode===null)server.kill()
}
