'use client'

import { useEffect, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import { Check, Copy, FileCode2, FileDiff, ArrowUpRight, ChevronDown, Download,
  GitBranch, LoaderCircle, Tag, Terminal, FolderGit2, ShieldCheck } from 'lucide-react'
import { Button } from './controls'
import { Github } from './brand'
import { agentTask, checkLabel, editorLink, label, labelColor, labelDescription, path,
  publicRepo, rule, setupPatch, usesDefaultLabel, type Check as Inspection } from '@/lib/maintainer'

declare global {
  interface Window {
    PoolSetupCheck?: {read:(slug:string, signal:AbortSignal)=>Promise<Inspection>}
    PoolKit?: {zip:()=>Uint8Array}
    PoolForm?: {template:()=>string}
    PoolShare?: {invitation:(slug:string, url:string)=>{markdown:string,url:string}}
    PoolQR?: {draw:(canvas:HTMLCanvasElement,url:string)=>void}
  }
}

type Mode = 'Agent'|'GitHub'|'Manual'
const modes = {Agent:Terminal, GitHub:Github, Manual:FileDiff}
const ttl = 120_000

function CopyButton({value,name,primary=false,success='Copied',iconOnly=false}:{
  value:string; name:string; primary?:boolean; success?:string; iconOnly?:boolean
}){
  const [result,setResult]=useState<'copied'|'manual'|null>(null)
  const feedback=useRef(0)
  useEffect(()=>()=>{clearTimeout(feedback.current)},[])
  async function copy(){
    clearTimeout(feedback.current)
    try {
      await navigator.clipboard.writeText(value)
      setResult('copied')
      feedback.current=window.setTimeout(()=>setResult(null),3500)
    } catch {setResult('manual')}
  }
  const copied=result==='copied'
  return <>
    <Button className={iconOnly?'setup-icon':''} compact={!primary} look={primary?'white':iconOnly?'plain':'muted'}
      aria-label={copied?success:name} title={name} onClick={copy}>
      {copied?<Check size={17}/>:<Copy size={16}/>}
      {!iconOnly&&(copied?success:name)}
    </Button>
    <span className="setup-sr" role="status">{copied?success:''}</span>
    {result==='manual'&&<label className="setup-fallback">Select and copy this text
      <textarea ref={el=>{if(el){el.focus();el.select()}}} readOnly value={value} rows={value.length>90?6:2} />
    </label>}
  </>
}

function save(name:string,content:string|Uint8Array,type:string){
  const bytes=typeof content==='string'?content:new Uint8Array(content)
  const href=URL.createObjectURL(new Blob([bytes],{type}))
  const link=document.createElement('a')
  link.href=href
  link.download=name
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(()=>URL.revokeObjectURL(href),30000)
}

function FilePreview({manual=false}:{manual?:boolean}){
  return <div className="setup-code">
    <div><FileCode2 size={16}/><code>{path}</code>
      {manual?<CopyButton iconOnly name="Copy JSON" value={rule+'\n'}/>:<span>+1</span>}
    </div>
    <pre><span aria-hidden>+</span><code>{rule}</code></pre>
    <div className="setup-label"><Tag size={16}/><code>{label}</code><span>GitHub label</span></div>
  </div>
}

function Agent({repo}:{repo:string}){
  return <>
    <h2>Let your agent set it up.</h2>
    <p>Paste this task into Codex with {repo?<strong>{repo}</strong>:'your repo'} open.
      Your agent creates the label, adds the file and checks both on GitHub. If your branch requires review, it opens a pull request.</p>
    <FilePreview/>
    <div className="setup-actions">
      <CopyButton primary value={agentTask} name="Copy setup task" success="Copied to clipboard"/>
      <details className="setup-task">
        <summary>View task <ChevronDown size={15}/></summary>
        <pre>{agentTask}</pre>
      </details>
    </div>
  </>
}

function Manual(){
  return <>
    <h2>Add the file and label.</h2>
    <p>Apply the patch in your checkout or copy the JSON into the path below. If the file exists, keep it and review its rules first.</p>
    <FilePreview manual/>
    <div className="setup-actions">
      <Button look="white" onClick={()=>save('openpool.patch',setupPatch,'text/x-patch')}><Download size={16}/>Download patch</Button>
      <Button look="muted" onClick={()=>save('openpool.json',rule+'\n','application/json')}><FileCode2 size={16}/>Save JSON</Button>
    </div>
    <p className="setup-help">With the patch in your repo, run <code>git apply openpool.patch</code>. Merge the file into the default branch and create the <code>{label}</code> label in GitHub Issues if missing.</p>
  </>
}

function checkedMessage(result:Inspection){
  if(result.kind==='missing' && result.issues===false) return 'Issues are off for this project. Turn them on before inviting contributions.'
  if(result.kind==='missing') return 'Ready to add the file on '+result.branch+'.'
  if(result.kind==='disabled')return 'This project has opted out. Its file will stay disabled.'
  if(usesDefaultLabel(result)){
    if(!result.issues)return 'The rule is present, but GitHub Issues is off.'
    if(result.labelState==='ready')return 'OpenPool is ready. Tag any issue with openpool.'
    if(result.labelState==='missing')return 'The file is active. Have your agent create the missing openpool label or add it on GitHub.'
    if(result.labelState==='review')return 'The file is active. Check what the existing openpool label means before using it.'
    return 'The file is active. We couldn’t verify the openpool label. Check it on GitHub.'
  }
  if(result.kind==='active')return 'The project already has different rules. Review them before making changes.'
  if(result.pin)return 'A file is already present. Review the existing policy before making changes.'
  if(result.kind==='limited')return 'GitHub has limited public checks. Try again later or use the local agent setup.'
  return result.reason||'Couldn’t confirm the branch and file. Use the local agent setup or try again.'
}

function CheckedProject({result,slug}:{result:Inspection;slug:string}){
  const editor=editorLink(slug,result)
  const repo='https://github.com/'+slug
  const existing=result.pin && result.kind!=='missing'
  return <div className="setup-result">
    <p role="status"><GitBranch size={16}/>{checkedMessage(result)}</p>
    {editor?<><div className="setup-actions">
      <Button external href={editor} look="white">Review file on GitHub <ArrowUpRight size={16}/></Button>
      <CopyButton value={editor} name="Copy editor link"/>
    </div>
    <p className="setup-help">Check <code>{path}</code> and the branch before saving. If GitHub asks for a fork, sign in as a maintainer. Create the <a target="_blank" rel="noreferrer" href={repo+'/labels'}>openpool label ↗</a> if missing.</p></>:
    existing?<div className="setup-actions">
      {result.labelState==='ready'?<Button external compact href={repo+'/issues'} look="white">Choose issues <ArrowUpRight size={15}/></Button>:
        result.labelState&&<Button external compact href={repo+'/labels'} look="white">Manage labels <ArrowUpRight size={15}/></Button>}
      <Button external compact href={repo+'/blob/'+result.pin+'/'+path} look="muted">View existing file <ArrowUpRight size={15}/></Button>
      <Button href={'/check/#'+slug} compact look="plain">Check project</Button>
    </div>:<p className="setup-help">You can also review the project <a target="_blank" rel="noreferrer" href={repo}>on GitHub ↗</a>.</p>}
  </div>
}

function GitHubSetup({value,change}:{value:string;change:(s:string)=>void}){
  const [result,setResult]=useState<Inspection|null>(null)
  const [busy,setBusy]=useState(false)
  const [invalid,setInvalid]=useState(false)
  const run=useRef<AbortController|null>(null)
  const until=useRef(0)
  const timer=useRef(0)
  const slug=publicRepo(value)
  function invalidate(){
    run.current?.abort()
    run.current=null
    clearTimeout(timer.current)
    until.current=0
    setResult(null)
    setBusy(false)
    setInvalid(false)
  }
  useEffect(()=>{
    function release(){
      run.current?.abort()
      run.current=null
      clearTimeout(timer.current)
    }
    function checkAge(){if((document.hidden&&run.current)||(until.current&&Date.now()>=until.current))invalidate()}
    document.addEventListener('visibilitychange',checkAge)
    window.addEventListener('pagehide',invalidate)
    return ()=>{
      release()
      document.removeEventListener('visibilitychange',checkAge)
      window.removeEventListener('pagehide',invalidate)
    }
  },[])
  async function inspect(){
    invalidate()
    if(busy)return
    if(!slug){setInvalid(true);return}
    const controller=new AbortController()
    run.current=controller
    setBusy(true)
    const deadline=window.setTimeout(()=>controller.abort(),20000)
    const start=performance.now()
    let data:Inspection
    try {
      if(!window.PoolSetupCheck)throw Error()
      data=await window.PoolSetupCheck.read(slug,controller.signal)
      if(run.current===controller&&!controller.signal.aborted)data=await checkLabel(slug,data,controller.signal)
    }catch {data={kind:'failed'}}
    finally {clearTimeout(deadline)}
    if(run.current!==controller)return
    run.current=null
    setBusy(false)
    if(document.hidden)return
    if(controller.signal.aborted||performance.now()-start>=20000)data={kind:'timeout'}
    setResult(data)
    if(data.pin){
      until.current=Date.now()+ttl
      timer.current=window.setTimeout(()=>setResult({kind:'expired',reason:'This check expired. Check the repository again.'}),ttl)
    }
  }
  return <>
    <h2>Use the GitHub editor.</h2>
    <p>Check for the setup file and label. OpenPool only reads public data when you ask.</p>
    <form className="setup-form" onSubmit={e=>{e.preventDefault();if(e.nativeEvent.isTrusted)void inspect()}}>
      <label><FolderGit2 size={18}/>
        <input aria-label="Public GitHub repository" aria-invalid={invalid} type="text"
          spellCheck={false} autoCorrect="off" autoCapitalize="none" autoComplete="off"
          placeholder="GitHub URL or owner/repo" value={value} maxLength={180}
          onChange={e=>{invalidate();change(e.target.value)}}/>
      </label>
      <Button type="submit" look={result?'muted':'white'}>{busy?<><LoaderCircle size={17} className="spin"/>Cancel</>:result?'Check again':'Check repository'}</Button>
    </form>
    {invalid&&<p role="alert">Enter owner/repo or https://github.com/owner/repo.</p>}
    {busy&&<p className="setup-help" role="status">Checking {slug} on GitHub…</p>}
    {result&&<CheckedProject slug={slug} result={result}/>}
    {!busy&&!result&&!invalid&&<a className="setup-search" href="/projects">Find a project by owner <ArrowUpRight size={14}/></a>}
  </>
}

function Invitation({slug}:{slug:string}){
  const [share,setShare]=useState<{url:string;markdown:string}|null>(null)
  const [qr,setQR]=useState(false)
  const canvas=useRef<HTMLCanvasElement>(null)
  useEffect(()=>{
    if(canvas.current&&qr&&share&&window.PoolQR)window.PoolQR.draw(canvas.current,share.url)
  },[qr,share])
  return <div className="setup-share">
    {share?<><p>Share this after you’ve merged the file and approved an issue.</p>
      <div className="setup-actions">
        <CopyButton value={share.markdown} name="Copy Markdown"/>
        <Button compact look="muted" aria-expanded={qr} onClick={()=>setQR(!qr)}>{qr?'Hide':'Show'} QR code</Button>
      </div>
      {qr&&<div><canvas ref={canvas} role="img" aria-label="QR code for the invitation"/>
        <a href={share.url} target="_blank" rel="noreferrer">{share.url}</a></div>}</>:
      <Button compact look="muted" onClick={()=>setShare(window.PoolShare?.invitation(slug,location.href)??null)}>Prepare invitation</Button>}
  </div>
}

function Extras({slug}:{slug:string}){
  const [error,setError]=useState(false)
  const repo='https://github.com/'+slug
  return <details className="setup-more">
    <summary>Labels, downloads &amp; sharing <ChevronDown size={16}/></summary>
    <p>Setting up by hand? Create <code>{label}</code> if missing. Use color <code>#{labelColor}</code> and the description “{labelDescription}”</p>
    <p>Tag an open, unlocked, unassigned issue after review. Remove the label to withdraw it. Keep it off automatic rules and public forms.</p>
    {slug&&<div className="setup-actions">
        <Button compact look="muted" href={repo+'/labels'} external>GitHub labels <ArrowUpRight size={14}/></Button>
        <Button compact look="muted" href={repo+'/issues'} external>Browse issues <ArrowUpRight size={14}/></Button>
        <Button compact look="muted" href={'/issues/#'+slug}>Open contributor view</Button>
    </div>}
    {slug?<Invitation key={slug} slug={slug}/>:<p>Use the GitHub option above to enter a repository for issue and invitation links.</p>}
    <p>The optional kit includes the rule and a visitor form. Extract to an empty folder. The form leaves requests unlabelled and can replace inherited templates.</p>
    <div className="setup-actions">
      <Button id="kit" compact look="muted" onClick={()=>{
        if(!window.PoolKit||!window.PoolForm){setError(true);return}
        save('openpool-setup.zip',window.PoolKit.zip(),'application/zip')
      }}><Download size={15}/>Download setup ZIP</Button>
      <Button compact look="muted" onClick={()=>{
        if(!window.PoolForm){setError(true);return}
        save('openpool-request.yml',window.PoolForm.template(),'text/yaml')
      }}>Download issue form</Button>
      <Button compact look="plain" href="/cards/invite/">Make a badge</Button>
    </div>
    {error&&<p role="alert">The download tools haven’t loaded. Reload the page and try again.</p>}
  </details>
}

export function MaintainerSetup(){
  const reduce=useReducedMotion()
  const [mode,setMode]=useState<Mode>('Agent')
  const [repo,setRepo]=useState('')
  const [revision,setRevision]=useState(0)
  useEffect(()=>{
    function prefill(){
      setRepo(publicRepo(location.hash.slice(1)))
      setRevision(n=>n+1)
    }
    const frame=requestAnimationFrame(prefill)
    window.addEventListener('hashchange',prefill)
    return ()=>{cancelAnimationFrame(frame);window.removeEventListener('hashchange',prefill)}
  },[])
  const slug=publicRepo(repo)
  return <main id="op-setup">
    <header>
      <h1>Set up OpenPool</h1>
      <p>Invite help on any GitHub issue, from a bug fix to a new feature.</p>
    </header>
    <div className="setup-panel">
      <div className="setup-modes" role="group" aria-label="Setup method">
        {(Object.keys(modes) as Mode[]).map(name=>{
          const Icon=modes[name]
          return <button key={name} type="button" aria-pressed={mode===name} onClick={()=>setMode(name)}>
            <Icon size={17}/>{name}
          </button>
        })}
      </div>
      <motion.div className="setup-body" key={mode+revision} initial={reduce||!revision?false:{opacity:0.65,y:3}} animate={{opacity:1,y:0}} transition={{duration:.16}}>
        {mode==='Agent'?<Agent repo={slug}/>:mode==='Manual'?<Manual/>:<GitHubSetup value={repo} change={setRepo}/>}
      </motion.div>
      <div className="setup-trust"><ShieldCheck size={16}/>{mode==='Agent'?'Your agent uses your GitHub permissions. This site has no write access.':'This site has no write access to your repository.'}</div>
    </div>
    <div className="setup-next">
      <Tag size={17}/><p>Once setup is live, tag any issue with <code>{label}</code> to invite help.</p>
      <CopyButton value={label} name="Copy label" iconOnly/>
    </div>
    <Extras slug={slug}/>
  </main>
}
