import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../public/logic/check/check.js', import.meta.url), 'utf8')
const slug = 'example/project'
const base = 'https://api.github.com/repos/'+slug
const defaultRule = {openpool:1,labels:['openpool']}
function fixture(rule = defaultRule) {
  const bytes = Buffer.from(JSON.stringify(rule)+'\n')
  const blob = createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')
  const pin = '1'.repeat(40), root = '2'.repeat(40), folder = '3'.repeat(40)
  const issue = {number:42,id:999,title:'Support a new codec',body:'DO NOT COPY',state:'open',locked:false,
    repository_url:base, labels:[{id:5,name:'openpool'},{id:6,name:'feature'}], assignees:[], updated_at:'2026-01-01T00:00:00Z'}
  const rows = [issue,{...issue,number:44,id:103,locked:true},{...issue,number:45,id:104,assignees:[{}]},
    {...issue,number:47,id:105,pull_request:{}},{...issue,number:48,id:106,labels:[{id:8,name:'other'}]}]
  const data = {
    '': {id:123,name:'project',full_name:slug,owner:{login:'example',id:11,type:'User'},default_branch:'main',has_issues:true,visibility:'public',private:false,fork:false,archived:false,disabled:false,mirror_url:null},
    '/git/ref/heads/main':{ref:'refs/heads/main',object:{type:'commit',sha:pin}},
    ['/git/commits/'+pin]:{sha:pin,tree:{sha:root}},
    ['/git/trees/'+root]:{sha:root,truncated:false,tree:[{mode:'040000',type:'tree',sha:folder,path:'.github'}]},
    ['/git/trees/'+folder]:{sha:folder,truncated:false,tree:[{mode:'100644',type:'blob',size:bytes.length,sha:blob,path:'openpool.json'}]},
    ['/git/blobs/'+blob]:{sha:blob,size:bytes.length,encoding:'base64',content:bytes.toString('base64')},
    '/issues?state=open&labels=openpool&sort=created&direction=desc&per_page=100': rows,
    '/issues/42': issue
  }
  const calls = []
  const fetch = async (url,opts)=>{
    assert.equal(opts.method,'GET')
    assert.equal(opts.credentials,'omit')
    assert.equal(opts.redirect,'error')
    assert.equal(opts.cache,'no-store')
    assert.ok(url.startsWith(base))
    const path = url.slice(base.length)
    assert.ok(Object.hasOwn(data,path),path)
    calls.push(path)
    const response = Response.json(data[path],{headers:{
      'x-ratelimit-remaining':'50','x-ratelimit-reset':String(Math.floor(Date.now()/1000)+300)
    }})
    return Object.defineProperty(response,'url',{value:url})
  }
  const window = {}
  runInNewContext(source,{document:{getElementById:id=>id==='op-issues'?{}:null},window,performance,crypto:globalThis.crypto,TextEncoder,TextDecoder,atob,btoa,fetch})
  const api = window.PoolIssues, signal = new AbortController().signal
  const read = (number=0)=>api.read(slug,number,signal)
  const recheck = (list)=>api.recheck(list,42,signal)
  return {read,recheck,issue,data,calls}
}

test('Any kind of tagged issue qualifies. Ineligible rows and body text stay out.',async()=>{
  const f = fixture()
  const result = await f.read()
  assert.equal(result.kind,'ready')
  assert.equal(result.total,5)
  assert.equal(result.rows.length,1)
  assert.equal(result.rows[0].title,'Support a new codec')
  assert.equal(result.rows[0].tag,5)
  assert.ok(!JSON.stringify(result).includes('DO NOT COPY'))
  assert.equal(f.calls.length,12)
  assert.equal((await f.recheck(result)).kind,'verified')
  assert.equal(f.calls.length,16)
  assert.equal((await f.recheck({...result})).kind,'error')
})

test('Direct link checks a specific issue outside the first page',async()=>{
  const f = fixture()
  assert.equal((await f.read(42)).kind,'ready')
  assert.ok(f.calls.includes('/issues/42'))
  assert.ok(!f.calls.some(p=>p.includes('?')))
})

test('Policy must opt in explicitly before any issue reads', async()=>{
  for(const rule of [{openpool:1},{...defaultRule,enabled:false},{...defaultRule,enabled:true},{openpool:1,labels:['openpool: readme']},{openpool:1,labels:['openpool','bug']}]){
    const f = fixture(rule)
    assert.equal((await f.read()).kind,'error')
    assert.ok(!f.calls.some(p=>p.startsWith('/issues')))
  }
})

test('Withdrawn consent, changed work and moved upstream all block handoff',async()=>{
  for(const edit of [
    f=>{f.issue.labels=[]},f=>{f.issue.labels[0].id++},f=>{f.issue.state='closed'},
    f=>{f.issue.assignees=[{}]},f=>{f.issue.title='Changed'},f=>{f.issue.locked=true},
    f=>{f.issue.updated_at='2026-02-01T00:00:00Z'},f=>{f.issue.id++},f=>{f.issue.pull_request={}},
    f=>{f.data[''].owner.id++},f=>{f.data[''].has_issues=false},
    f=>{f.data['/git/ref/heads/main'].object.sha='8'.repeat(40)}
  ]) {
    const f = fixture()
    const snapshot = await f.read()
    assert.equal(snapshot.kind,'ready')
    edit(f)
    assert.equal((await f.recheck(snapshot)).kind,'error',String(edit))
  }
})
