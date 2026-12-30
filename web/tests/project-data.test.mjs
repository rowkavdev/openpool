import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {compileFunction} from 'node:vm'
import ts from 'typescript'
import * as communityLib from '../lib/community.ts'

const require=createRequire(import.meta.url)
const bundled=require('../generated/projects.json')
const snapshot=require('../generated/community.json')
const verified=communityLib.participation(snapshot).projects.filter(p=>p.repo.toLowerCase()!=='rowkavdev/openpool')
const source=readFileSync(new URL('../lib/project-data.ts',import.meta.url),'utf8')
// Resolve the same JSON and TS modules as the Next bundler, isolating fetch,
// Vercel environment and the cache so these tests never contact GitHub.
const execute=compileFunction(ts.transpileModule(source,{
  compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}
}).outputText,['require','exports','fetch','process'])
function server({repos,issues,local=false,cacheDown=false}={}){
  const calls=[]
  const options=[]
  const exports={}
  function unstable_cache(load,keys,config){
    options.push(config)
    let result
    return ()=>{
      if(cacheDown)throw Error('cache unavailable')
      return result??=load()
    }
  }
  async function fetch(url,init){
    calls.push({url,init})
    const fixture=url.includes('/search/issues?')?issues:repos
    if(fixture===undefined)throw Error('offline')
    return fixture instanceof Response?fixture:Response.json(fixture)
  }
  execute(name=>{
    if(name==='next/cache')return {unstable_cache}
    if(name==='./community')return communityLib
    return require(name)
  },exports,fetch,{env:local?{}:{VERCEL:'1'}})
  return {get:exports.getProjectData,calls,options}
}
const project=bundled.projects[0]
const repo=(record,changes={})=>({
  full_name:record.repo,id:record.id,visibility:'public',private:false,has_issues:true,
  disabled:false,archived:false,fork:false,description:'Updated description',language:'Rust',
  stargazers_count:12,pushed_at:'2026-01-01T10:00:00Z',open_issues_count:999,...changes
})
const own=repo({...bundled.openpool,repo:'rowkavdev/openpool'},{description:'Never display this',stargazers_count:5})
const repos=[own,...bundled.projects.map(row=>repo(row)),repo({repo:'rowkavdev/unlisted',id:101})]
const issue=(number,changes={})=>({number,state:'open',locked:false,assignees:[],assignee:null,
  labels:[{name:'openpool'}],repository_url:'https://api.github.com/repos/'+project.repo,...changes})
const items=[issue(1),issue(2,{locked:true}),issue(3,{labels:[{name:'openpool:accepted'}]}),
  issue(4,{pull_request:{}}),issue(5,{assignee:{}}),issue(6,{repository_url:'https://api.github.com/repos/rowkavdev/unlisted'})]
const issues={items,total_count:items.length,incomplete_results:false}
const first=data=>data.projects.find(p=>p.repo===project.repo)

test('offline homepage projects match the verified opt-ins and public fields only',async()=>{
  const baseline=server({local:true})
  const data=await baseline.get()
  assert.equal(baseline.calls.length,0)
  assert.equal(data.asOf,snapshot.asOf)
  assert.equal(data.refreshed,false)
  assert.equal(data.openpoolStars,bundled.openpool.stars)
  assert.deepEqual(data.projects.map(p=>p.repo),verified.map(p=>p.repo))
  assert.deepEqual(data.projects.map(p=>p.issues),verified.map(p=>p.issues))
  assert.deepEqual(Object.keys(first(data)).sort(),['description','issues','language','pushedAt','repo','stars'])
  assert.deepEqual(Object.keys(bundled.openpool).sort(),['id','stars'])
  for(const fallback of [server(),server({cacheDown:true}),server({repos:[],issues:{}})]){
    assert.deepEqual(await fallback.get(),data)
  }
})

test('one cached pair of anonymous requests updates public metadata and exact issue counts',async()=>{
  const platform=server({repos,issues})
  const data=await platform.get()
  assert.deepEqual(await platform.get(),data)
  assert.deepEqual(platform.options,[{revalidate:3600}])
  assert.equal(platform.calls.length,2)
  assert.equal(platform.calls[0].url,'https://api.github.com/orgs/rowkavdev/repos?type=public&per_page=100')
  assert.equal(platform.calls[1].url,communityLib.issueSearchURL(verified))
  for(const {init} of platform.calls){
    assert.equal(init.credentials,'omit')
    assert.equal(init.redirect,'error')
    assert.ok(init.signal instanceof AbortSignal)
    assert.deepEqual(Object.keys(init.headers),['Accept'])
  }
  assert.equal(data.refreshed,true)
  assert.ok(Number.isFinite(Date.parse(data.asOf)))
  assert.equal(data.openpoolStars,5)
  assert.equal(data.projects.length,verified.length)
  assert.deepEqual(first(data),{repo:project.repo,stars:12,language:'Rust',description:'Updated description',
    pushedAt:'2026-01-01T10:00:00Z',issues:1})
  assert.equal(data.projects.reduce((n,p)=>n+p.issues,0),1)
  assert.doesNotMatch(JSON.stringify(data),/Never display this|unlisted|open_issues_count|repository_url/)
})

test('tagged rows require the full identity check and never include issue bodies or unapproved work',async()=>{
  const display={title:'Improve keyboard focus',updated_at:'2026-12-30T06:00:00Z',comments:3,body:'Do not forward the body'}
  const listing={...issues,items:items.map(i=>({...i,...display}))}
  const good=await server({repos,issues:listing}).get()
  assert.deepEqual(good.tagged,[{repo:project.repo.toLowerCase(),number:1,title:display.title,updatedAt:display.updated_at,comments:3}])
  assert.doesNotMatch(JSON.stringify(good),/Do not forward/)
  for(const fixture of [
    {issues:listing},
    {repos,issues:{...listing,incomplete_results:true}},
    {repos,issues:{...listing,items:[...listing.items.slice(0,-1),{}]}},
    {repos:repos.map(p=>p.id===project.id?{...p,id:0}:p),issues:listing}
  ])assert.deepEqual((await server(fixture).get()).tagged,[])
})

test('partial checks preserve independent updates without advancing the snapshot date',async()=>{
  for(const search of [undefined,new Response('',{status:429}),{...issues,incomplete_results:true},{...issues,total_count:101}]){
    const data=await server({repos,issues:search}).get()
    assert.equal(data.refreshed,false)
    assert.equal(data.asOf,snapshot.asOf)
    assert.equal(data.openpoolStars,5)
    assert.equal(first(data).stars,12)
    assert.equal(first(data).issues,verified.find(p=>p.repo===project.repo).issues)
  }
  const issueOnly=await server({issues}).get()
  assert.equal(first(issueOnly).stars,project.stars)
  assert.equal(first(issueOnly).issues,1)
  assert.equal(issueOnly.refreshed,false)
})

test('missing, inactive and replaced repositories are excluded from complete listings',async()=>{
  for(const changes of [{private:true},{visibility:'private'},{id:-1},{fork:true},{disabled:true},
    {has_issues:false},{archived:true},{full_name:'rowkavdev/renamed'}]){
    const data=await server({repos:[own,repo(project,changes)],issues}).get()
    assert.deepEqual(data.projects,[])
  }
})

test('reject truncated, oversized, ambiguous or malformed metadata and cache the fallback',async()=>{
  const saved=await server({local:true}).get()
  for(const rows of [Response.json(repos,{headers:{link:'<https://api.github.com/>; rel="next"'}}),
    Response.json(repos,{headers:{'Content-Length':String(8*1024*1024)}}),new Response('invalid'),
    [...repos,own],[own,repo(project,{stargazers_count:-3})],[own,repo(project,{pushed_at:'invalid'})]]){
    const platform=server({repos:rows})
    assert.deepEqual(await platform.get(),saved)
    assert.deepEqual(await platform.get(),saved)
    assert.equal(platform.calls.length,2)
  }
})
