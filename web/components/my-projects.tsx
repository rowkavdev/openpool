'use client'
import { useState } from 'react'
import { ArrowRight,LoaderCircle,BookOpen,ShieldCheck,Search,ArrowUpRight } from 'lucide-react'
import { Button } from './controls'
import { Github } from './brand'

function ownerName(value:string){
  const name=value.trim().replace(/^https:\/\/github\.com\//i,'').replace(/^@/,'').replace(/\/$/,'')
  return /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i.test(name)&&!name.includes('--') ? name : ''
}

export function MyProjects({login}:{login?:string}){
  const [input,setInput]=useState(login||'')
  const [status,setStatus]=useState<'ready'|'checking'|'loaded'|'error'|'invalid'|'limited'|'missing'>('ready')
  const [projects,setProjects]=useState<string[]>([])
  const [filter,setFilter]=useState('')
  const [owner,setOwner]=useState('')
  const busy=status==='checking'
  async function load(){
    if(busy)return
    const handle=ownerName(input)
    if(!handle){setStatus('invalid');return}
    setStatus('checking')
    setFilter('')
    setOwner(handle)
    try{
      const res=await fetch('https://api.github.com/users/'+encodeURIComponent(handle)+'/repos?type=owner&sort=updated&per_page=100',{credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store',signal:AbortSignal.timeout(12000)})
      if(res.status===404){setStatus('missing');return}
      if([403,429].includes(res.status)){setStatus('limited');return}
      if(!res.ok)throw Error()
      const rows=await res.json()
      if(!Array.isArray(rows))throw Error()
      const names=rows.filter(r=>typeof r?.owner?.login==='string'&&r.owner.login.toLowerCase()===handle.toLowerCase()&&r.private===false&&!r.archived&&!r.disabled&&!r.fork&&!r.mirror_url&&typeof r.name==='string'&&/^[a-z0-9._-]{1,100}$/i.test(r.name)&&!/^\.{1,2}$|\.git$|(?:gh[pousr]_|github_pat_)/i.test(r.name)).map(r=>r.owner.login+'/'+r.name)
      setProjects([...new Set<string>(names)])
      setStatus('loaded')
    }catch{setStatus('error')}
  }
  const filtered=projects.filter(x=>x.toLowerCase().includes(filter.trim().toLowerCase()))
  return <main className="op-page frame">
    <div className="op-kicker"><Github/> {login?'@'+login:'Public GitHub projects'}</div>
    <h1>{login?'My projects':'Find projects by owner'}</h1>
    <p>{login?'Find your public repositories, check their rules or prepare an invitation.':'Enter a GitHub username or organisation to find its public repositories. Check a project’s rules before contributing.'}</p>
    <form className="op-row op-owner" onSubmit={e=>{e.preventDefault();void load()}}>
      {!login&&<label><Search size={18}/><input aria-label="GitHub username or organisation" placeholder="Username or organisation" autoComplete="off" autoCorrect="off" spellCheck={false} maxLength={80} disabled={busy} value={input} onChange={e=>{setInput(e.target.value);setStatus('ready')}} aria-invalid={status==='invalid'}/></label>}
      <Button type="submit" disabled={busy}>{busy?<LoaderCircle className="spin" size={18}/>:<Github/>}
        {busy?'Checking GitHub…':status==='loaded'?'Refresh repositories':login?'Load public repositories':'Find projects'}</Button>
      {login&&<Button href="/projects" look="muted">Find another owner</Button>}
    </form>
    <small><ShieldCheck size={16}/>One anonymous GitHub request. Up to 100 recent public repositories, excluding forks, archives and mirrors.</small>
    {status==='invalid'&&<p role="alert">Enter a username, organisation or GitHub profile URL.</p>}
    {status==='missing'&&<p role="alert">GitHub couldn’t find that public account. Check the spelling and try again.</p>}
    {status==='limited'&&<p role="alert">GitHub has limited public requests. Please try again later.</p>}
    {status==='error'&&<p role="alert">GitHub couldn’t return projects. Please try again later.</p>}
    {status==='loaded'&&<section className="op-repos">
      <h2 aria-live="polite">{filtered.length} {filtered.length===1?'project':'projects'} · @{owner}</h2>
      {projects.length>0&&<input placeholder="Filter public repositories" aria-label="Filter public repositories" value={filter} onChange={e=>setFilter(e.target.value)}/>}
      {!filtered.length&&<p>{projects.length?'No matching projects.':'No eligible public repositories in the latest results.'}</p>}
      {filtered.map(name=><article key={name}><b><BookOpen size={18}/>{name}</b>
        <Button href={'/issues/#'+name.toLowerCase()} look="plain" compact>Tagged issues</Button>
        <Button href={'/check/#'+name.toLowerCase()} look="muted" compact>Check opt-in <ArrowRight size={15}/></Button>
        {!login&&<Button href={'https://github.com/'+name} external compact look="plain">GitHub <ArrowUpRight size={15}/></Button>}
        <Button href={'/join/#'+name.toLowerCase()} compact>Set up</Button></article>)}
    </section>}
    <div className="op-row"><Button href="/explore/" look="muted" compact>Enter a repository <ArrowRight size={15}/></Button>
      <Button href="/join/" look="plain" compact>Invite contributions</Button></div>
  </main>
}
