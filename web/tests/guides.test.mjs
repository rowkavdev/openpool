import test from 'node:test'
import assert from 'node:assert/strict'
import { paths } from '../lib/routes.ts'
import { searchGuides } from '../components/guides.ts'

const entries=({groups,notes})=>[...groups.flatMap(group=>group.entries),...notes]

test('Every former tool is one click away and deep links remain unique',()=>{
  const result=searchGuides('')
  const all=entries(result)
  const ids=[...all,...result.groups].map(entry=>entry.id)
  assert.equal(new Set(ids).size,ids.length)
  assert.equal(result.total,all.length)
  for(const anchor of ['privacy','limits','discover','issues','usage','maintain','studio','patch']){
    assert.ok(ids.includes(anchor),anchor)
  }
  const links=all.map(entry=>entry.href)
  for(const href of [...paths.map(path=>'/'+path+'/'),'/#projects','/projects','/issues/','/community/','/demo/']){
    assert.equal(links.filter(link=>link===href).length,1,href)
  }
})

test('Guide search accepts partial words, aliases, mixed case, punctuation and multi-word queries',()=>{
  for(const [query,id] of [
    ['#limits','limits'],['Codex reset','limits'],['weekly allowance','limits'],
    ['README fixes','patch'],['  OPENPOOL: readme ','patch'],['Issue labels','rules'],
    ['installation GitHub label','maintain'],['set-up','maintain'],['owner','owners'],
    ['sign-in','privacy'],['privacy','privacy'],['profile counts','community'],
    ['zip','studio'],['python -I quick.py','studio'],['local folder','local'],
  ])assert.ok(entries(searchGuides(query)).some(item=>item.id===id),query)
  assert.deepEqual(searchGuides('privacy').groups,[])
  assert.equal(searchGuides('unknownzz').total,0)
  assert.equal(searchGuides('ひらがな').total,0)
  assert.deepEqual(searchGuides('   '),searchGuides(''))
})
