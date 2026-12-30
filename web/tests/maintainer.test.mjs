import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { agentTask, checkLabel, editorLink, labelDescription, publicRepo, rule, setupPatch } from '../lib/maintainer.ts'

const slug='example/project'
const missing={kind:'missing', slug, pin:'f'.repeat(40), branch:'trunk', issues:true}

test('The agent task and patch use the same one-line, label-only rule',()=>{
  assert.equal(rule,'{"openpool":1,"labels":["openpool"]}')
  assert.equal(agentTask.split('\n').at(-2),rule)
  assert.doesNotMatch(agentTask,/https:|readme/i)
  assert.match(agentTask,/Create the GitHub label "openpool" if missing \(color 87ABFF, description "Open to a reviewed contribution through OpenPool\."\)/)
  assert.match(agentTask,/Never change existing labels or tag issues/)
  assert.match(agentTask,/Verify the label and default-branch file on GitHub/)
  assert.equal(setupPatch.split('\n').at(-2),'+'+rule)
  assert.match(setupPatch,/new file mode 100644\n--- \/dev\/null\n\+\+\+ b\/.github\/openpool.json\n/)
})

test('Only GitHub repository roots can generate file links',()=>{
  for(const input of [slug,' https://github.com/Example/Project/ ','Example/Project'])assert.equal(publicRepo(input),slug)
  for(const input of ['https://github.com.evil.test/a/b','user@github.com/a/b','../issue','a/..','a/.','a/b.git',
    'https://github.com/a/b/tree/main','a/b#example','a/b?file=bad','org//repo','x--y/z','a/ghp_abc','x/github_pat_abc',
    'x/../y','a/b%2fd','example/'+ 'x'.repeat(101),'https://user:pass@github.com/a/b','a/b\nurl']){
    assert.equal(publicRepo(input),'')
    assert.equal(editorLink(input,{...missing,slug:input}),'')
  }
})

test('The create action needs a confirmed missing file on this exact project and branch',()=>{
  for(const change of [{pin:undefined},{pin:'f'},{issues:false},{slug:'example/unrelated'}, ...['active','disabled','unknown','invalid','advanced','limited','changed'].map(kind=>({kind})),
    ...['HEAD','.hidden','/main','..','dev?edit','new#name','release/../x','main.lock','v%2f','a//b',''].map(branch=>({branch}))]){
    assert.equal(editorLink(slug,{...missing,...change}),'')
  }
  for(const branch of ['main','trunk','stable/docs']){
    const url=new URL(editorLink(slug,{...missing,branch}))
    assert.equal(url.origin,'https://github.com')
    assert.equal(url.pathname,'/example/project/new/'+branch)
    assert.deepEqual([...url.searchParams],[['filename','.github/openpool.json'],['value',rule+'\n']])
  }
})

test('Check the GitHub label only for the same active project and exact policy', async t=>{
  const active={...missing,kind:'active',labels:['openpool']}
  const url='https://api.github.com/repos/'+slug+'/labels/openpool'
  const signal=new AbortController().signal
  let reply
  const read=t.mock.method(globalThis,'fetch',async (target,options)=>{
    assert.equal(target,url)
    assert.deepEqual(options,{signal,credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer'})
    return reply
  })
  for(const change of [missing,{slug:'other/project'},{issues:false},{kind:'disabled'},{pin:undefined},{labels:['other']}]) {
    const check={...active,...change}
    assert.equal(await checkLabel(slug,check,signal),check)
  }
  assert.equal(read.mock.callCount(),0)
  for(const [response,expected] of [
    [Response.json({url,name:'openpool',description:labelDescription}),'ready'],
    [Response.json({url,name:'openpool',description:'For releases'}),'review'],
    [Response.json({url,name:'OpenPool',description:labelDescription}),'unknown'],
    [Response.json({url:url+'-other',name:'openpool',description:labelDescription}),'unknown'],
    [new Response(null,{status:404}),'missing'],
    [new Response(null,{status:403}),'unknown']
  ]) {
    reply=response
    assert.equal((await checkLabel(slug,active,signal)).labelState,expected)
  }
})

test('The setup ZIP includes the same file and an unlabelled issue form. Invitations cover all tagged issues',()=>{
  const window={}
  for (const file of ['form','kit','share']) {
    const source=readFileSync(new URL('../public/logic/join/'+file+'.js',import.meta.url),'utf8')
    runInNewContext(source,{window,TextEncoder})
  }
  const form=window.PoolForm.template()
  assert.doesNotMatch(form,/^labels:|readme/im)
  const archive=Buffer.from(window.PoolKit.zip())
  const contents={}
  for(let offset=0;archive.readUInt32LE(offset)===0x04034b50;) {
    assert.equal(archive.readUInt16LE(offset+8),0)
    const nameEnd=offset+30+archive.readUInt16LE(offset+26)
    const name=archive.toString('utf8',offset+30,nameEnd)
    const start=nameEnd+archive.readUInt16LE(offset+28)
    offset=start+archive.readUInt32LE(offset+18)
    contents[name]=archive.toString('utf8',start,offset)
  }
  assert.equal(contents['.github/openpool.json'],rule+'\n')
  assert.equal(contents['.github/ISSUE_TEMPLATE/openpool-request.yml'],form)
  assert.match(contents['OPENPOOL.txt'],/create the GitHub label "openpool"/)
  const local=window.PoolShare.invitation(slug,'http://localhost/join/')
  assert.equal(new URL(local.url).searchParams.get('q'),'is:issue is:open label:"openpool"')
  const hosted=window.PoolShare.invitation(slug,'https://openpool-cyan.vercel.app/join/?test=private')
  assert.equal(hosted.url,'https://openpool-cyan.vercel.app/issues/#'+slug)
  assert.doesNotMatch(hosted.markdown+local.markdown,/private|readme/i)
})
