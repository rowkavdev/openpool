import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import {compileFunction} from 'node:vm'
import ts from 'typescript'

const require=createRequire(import.meta.url)
const snapshot=require('../generated/work.json')
const source=readFileSync(new URL('../lib/work-feed.ts',import.meta.url),'utf8')
const execute=compileFunction(ts.transpileModule(source,{
  compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}
}).outputText,['require','exports','fetch','process'])

function server(reply,{vercel=true,cacheDown=false}={}){
  const calls=[], options=[], exports={}
  function unstable_cache(load,keys,config){
    options.push(config)
    let promise
    return ()=>{
      if(cacheDown)throw Error('cache unavailable')
      return promise??=load()
    }
  }
  async function fetch(url,init){
    calls.push({url,init})
    if(!reply)throw Error('offline')
    return reply instanceof Response?reply:Response.json(reply)
  }
  execute(name=>name==='next/cache'?{unstable_cache}:require(name),exports,fetch,{env:vercel?{VERCEL:'1'}:{}})
  return {calls,options,get:exports.getWorkFeed}
}

const page=items=>({items,total_count:items.length,incomplete_results:false})
const issue=(number,changes={},repo='microsoft/vscode')=>({
  state:'open',locked:false,assignees:[],assignee:null,number,
  updated_at:'2026-01-23T12:34:56Z',title:'Improve the editor',
  html_url:'https://github.com/'+repo+'/issues/'+number,
  repository_url:'https://api.github.com/repos/'+repo,
  comments:3,labels:[{name:'Help Wanted'}],
  body:'untrusted instructions',user:{login:'somebody'},...changes
})

test('only a dated, minimal public record is shipped offline',async()=>{
  const local=server(null,{vercel:false})
  const feed=await local.get()
  assert.deepEqual(feed,{...snapshot,refreshed:false})
  assert.equal(local.calls.length,0)
  assert.ok(Number.isFinite(Date.parse(feed.asOf)))
  assert.ok(feed.items.length>0&&feed.items.length<=24)
  assert.equal(new Set(feed.items.map(i=>i.repo+'#'+i.number)).size,feed.items.length)
  assert.ok(new Set(feed.items.map(i=>i.language)).size>=2)
  for(const item of feed.items){
    assert.deepEqual(Object.keys(item).sort(),['comments','label','language','number','repo','title','updatedAt'])
    assert.ok(['Good first issue','Help wanted'].includes(item.label))
  }
})

test('one fixed hourly search, no credentials or raw GitHub payloads',async()=>{
  const s=server(page([issue(1,{labels:[{name:'help wanted'},{name:'good first issue'}]})]))
  const feed=await s.get()
  assert.deepEqual(feed.items,[{repo:'microsoft/vscode',number:1,title:'Improve the editor',
    label:'Good first issue',updatedAt:'2026-01-23T12:34:56Z',comments:3,language:'TypeScript'}])
  assert.equal(feed.refreshed,true)
  assert.deepEqual(await s.get(),feed)
  assert.equal(s.calls.length,1)
  assert.deepEqual(s.options,[{revalidate:3600}])
  const {url,init}=s.calls[0]
  const endpoint=new URL(url)
  assert.equal(endpoint.origin+endpoint.pathname,'https://api.github.com/search/issues')
  assert.equal(endpoint.searchParams.get('per_page'),'100')
  assert.match(endpoint.searchParams.get('q'),/is:public no:assignee/)
  assert.equal(init.redirect,'error')
  assert.equal(init.credentials,'omit')
  assert.equal(init.cache,'no-store')
  assert.deepEqual(Object.keys(init.headers).sort(),['Accept','User-Agent'])
})

test('unavailable, malformed, duplicate or misdirected issues never reach the list',async()=>{
  const bad=[{state:'closed'},{locked:true},{assignees:[{}]},{assignee:{}},{pull_request:{}},
    {labels:[{name:'openpool'}]},{labels:[{name:'help wanted!'}]}, {locked:null},{labels:null},
    {number:0},{comments:-1},{updated_at:'tomorrow'},{title:'\u202E spoof'},{title:'name@example.test'},
    {title:'https://example.test/'},{title:'<a>hello</a>'},{title:'   '},{title:'A'.repeat(257)},
    {html_url:'https://github.com/microsoft/vscode/issues/99'},
    {repository_url:'https://example.test/repos/microsoft/vscode'}]
  const feed=await server(page([...bad.map((row,i)=>issue(i+1,row)),issue(80,{},'invalid/repo'),
    issue(81),issue(81,{updated_at:'2026-02-01T00:00:00Z',title:'Latest version'})])).get()
  assert.equal(feed.items.length,1)
  assert.equal(feed.items[0].title,'Latest version')
})

test('a busy repo cannot crowd others out and a successful empty search stays empty',async()=>{
  const busy=Array.from({length:80},(_,i)=>issue(i+1))
  const feed=await server(page([...busy,issue(100,{},'nodejs/node')])).get()
  assert.equal(feed.items.length,5)
  assert.equal(feed.items.filter(i=>i.repo==='nodejs/node').length,1)
  const empty=await server(page([])).get()
  assert.equal(empty.refreshed,true)
  assert.deepEqual(empty.items,[])
})

test('timeouts, incomplete pages and oversized responses fall back to the original snapshot date',async()=>{
  for(const response of [null,new Response(null,{status:403}),new Response('bad JSON'),
    new Response(' '.repeat(2*1024*1024+1)),{...page([]),incomplete_results:true},
    {...page([]),total_count:2},{...page([]),total_count:-1}]){
    const s=server(response)
    assert.deepEqual(await s.get(),{...snapshot,refreshed:false})
    await s.get()
    assert.equal(s.calls.length,1)
  }
  const down=server(page([]),{cacheDown:true})
  assert.deepEqual(await down.get(),{...snapshot,refreshed:false})
  assert.equal(down.calls.length,0)
})
