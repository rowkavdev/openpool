import {test,expect} from '@playwright/test'

const base='http://127.0.0.1:48760'
test('GitHub sign-in prepares a private round trip or a clear guest fallback',async({page,request})=>{
  const response=await request.get('/api/auth/session')
  await page.goto('/signin')
  if(response.status()===503){
    await expect(page.getByText(/unavailable on this host/)).toBeVisible()
    return
  }
  expect(response.status()).toBe(200)
  expect(await response.json()).toBeNull()
  const remote:string[]=[]
  await page.route('**/*',route=>{
    if(route.request().url().startsWith(base+'/'))return route.continue()
    remote.push(new URL(route.request().url()).origin)
    return route.fulfill({status:200,contentType:'text/plain',body:'Intercepted'})
  })
  const outgoing=page.waitForRequest(req=>req.url().startsWith('https://github.com/login/oauth/authorize'))
  await page.getByRole('button',{name:'Continue with GitHub'}).click()
  const {searchParams:q}=new URL((await outgoing).url())
  expect(q.get('redirect_uri')).toBe(base+'/api/auth/callback/github')
  expect(q.get('scope')||'').toBe('')
  expect(!!q.get('client_id')).toBe(true)
  expect(!!q.get('state')).toBe(true)
  expect(!!q.get('code_challenge')).toBe(true)
  expect(q.get('code_challenge_method')).toBe('S256')
  expect(remote.every(x=>x==='https://github.com')).toBeTruthy()
  const cookies=await page.context().cookies(base)
  for(const name of ['state','pkce.code_verifier']){
    const c=cookies.find(x=>x.name.endsWith('.'+name))
    expect(c?.httpOnly).toBeTruthy()
    expect(c?.sameSite).toBe('Lax')
  }
})
test('Sign-in rejects a mismatched origin before contacting the provider',async({request})=>{
  const status=(await request.post('/api/auth/signin/github',{headers:{Origin:'https://example.org'},maxRedirects:0})).status()
  expect([403,503]).toContain(status)
})
test('The guest account view cannot show private data',async({page})=>{
  await page.goto('/account')
  await expect(page.getByRole('link',{name:/Explore as a guest/})).toBeVisible()
})
