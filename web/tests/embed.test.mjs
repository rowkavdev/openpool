import test from 'node:test'
import assert from 'node:assert/strict'
import { embed } from '../lib/embed.ts'

const listed = {ready:true,profiles:3,projects:[{repo:'Org/Example'},{repo:'Org/Other'}]}
const data = {asOf:'2026-12-30T12:00:00Z',projects:[
  {repo:'org/example',description:'<script>bad()</script>',stars:53,issues:1},
  {repo:'Org/Other',stars:9,issues:0},
  {repo:'unlisted/other',stars:1000,issues:500},
]}
const read = async()=>data
const url = query=>new URL('https://example.com/embed/card.svg?'+query)

for (const format of ['card','badge']) {
  test(format+' shows only verified totals and explicit opt-ins',async()=>{
    const response=await embed(format,url(''),listed,read)
    assert.equal(response.status,200)
    assert.equal(response.headers.get('content-type'),'image/svg+xml; charset=utf-8')
    assert.match(response.headers.get('content-security-policy'),/default-src 'none';.*sandbox/)
    assert.match(response.headers.get('cache-control'),/public, .*s-maxage=300/)
    assert.equal(response.headers.get('x-content-type-options'),'nosniff')
    const body=await response.text()
    assert.match(body,/<title id="title">OpenPool · 2 projects · 1 available issue[s]? · 3 contributor opt-ins · 30 Dec 2026 UTC<\/title>/)
    assert.match(body,/viewBox="0 0 \d+ \d+"/)
    assert.match(body,/fill="#0d1117"/)
    assert.doesNotMatch(body,/unlisted|script|href|<image|<style|url\(|foreignObject|<animate|onload=/i)
    if(format==='card')assert.match(body,/>View projects</)
  })

  test(format+' canonical project identity and light palette',async()=>{
    const body=await (await embed(format,url('repo=ORG%2Fexample&theme=light'),listed,read)).text()
    assert.match(body,/OpenPool · Org\/Example · 53 stars · 1 available issue/)
    assert.match(body,/fill="#ffffff"/)
    assert.doesNotMatch(body,/org\/example|Other|script|opt-ins|unlisted/)
    if(format==='card')assert.match(body,/>View issues</)
    const second=await (await embed(format,url('repo=Org/Other&theme=dark'),listed,read)).text()
    assert.match(second,/9 stars · 0 available issues/)
  })
}

test('Unknowns stay unknown, and duplicate entries count once',async()=>{
  const source=async()=>({...data,projects:[...data.projects,{repo:'org/other',issues:null,stars:-1}]})
  const global=await (await embed('card',url(''),{...listed,profiles:null},source)).text()
  assert.match(global,/2 projects · unknown available issues · unknown contributor opt-ins/)
  const single=await (await embed('badge',url('repo=org/other'),listed,source)).text()
  assert.match(single,/unknown stars · unknown available issues/)
  assert.match(single,/— issues/)
})

test('Reject query injection, repeated options and unknown projects before a read',async()=>{
  let calls=0
  for(const query of ['repo=','repo=org/..','repo=org/Example%0A','repo=https://github.com/Org/Example',
    'repo=org/Example&repo=Other/One','repo=Org/%3Cscript%3E','theme=light&theme=light','theme=red','href=attack']){
    const r=await embed('card',url(query),listed,async()=>{calls++;return data})
    assert.equal(r.status,400,query)
    assert.equal(r.headers.get('cache-control'),'no-store')
    assert.doesNotMatch(await r.text(),/script|href|attack|github|Example/)
  }
  const r=await embed('badge',url('repo=unlisted/other'),listed,async()=>{calls++;return data})
  assert.equal(r.status,404)
  assert.doesNotMatch(await r.text(),/unlisted|other/)
  assert.equal(calls,0)
})

test('A removed project, missing directory or failing refresh cannot claim availability',async()=>{
  const query=url('repo=org/example')
  const removed=await embed('card',query,listed,async()=>({...data,projects:[]}))
  assert.equal(removed.status,404)
  assert.equal((await embed('badge',query,{...listed,ready:false},read)).status,503)
  const error=await embed('card',query,listed,async()=>{throw Error('hidden failure text')})
  assert.equal(error.status,503)
  assert.doesNotMatch(await error.text(),/hidden failure text/)
})
