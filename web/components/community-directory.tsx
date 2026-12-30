'use client'

import { useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { ArrowUpRight, ArrowRight, BookMarked, Building2, Check, ChevronDown, CircleDot, Copy, Folders, RefreshCw, Search, Users, X } from 'lucide-react'
import { Button } from './controls'
import { filterProjects,formatDate,formatNumber,issueSearchURL,profileJSON,profileTask,readIssueCounts,type participation,type CommunityProject } from '@/lib/community'
import s from '@/app/community/community.module.css'

type Summary=Omit<ReturnType<typeof participation>,'history'|'scope'>
type Refreshed=NonNullable<ReturnType<typeof readIssueCounts>>&{at:string}

export function CommunityActivity({snapshot,children}:{snapshot:Summary;children:ReactNode}){
  const {total,owners,organisations,profiles,known,ready}=snapshot
  const url=issueSearchURL(snapshot.projects)
  const [current,setCurrent]=useState<Refreshed|null>(null)
  const [pending,setPending]=useState(false)
  const [error,setError]=useState('')
  const busy=useRef(false)
  async function refresh(event:MouseEvent<HTMLButtonElement>){
    if(!event.nativeEvent.isTrusted||!url||busy.current)return
    busy.current=true
    setPending(true)
    setError('')
    try {
      const response=await fetch(url,{credentials:'omit',cache:'no-store',redirect:'error',
        referrerPolicy:'no-referrer',signal:AbortSignal.timeout(12000)})
      if(response.status===403||response.status===429){
        setError('GitHub limited requests. Try again later.')
        return
      }
      if(response.status!==200)throw new Error()
      const result=readIssueCounts(snapshot.projects,await response.json())
      if(!result){
        setError('GitHub returned incomplete results.')
        return
      }
      setCurrent({...result,at:new Date().toISOString()})
    } catch {
      setError('Could not refresh from GitHub.')
    } finally {
      busy.current=false
      setPending(false)
    }
  }
  const {projects,issues}=current??snapshot
  const measures=[
    {name:'Projects',count:total,icon:Folders,help:'Verified public opt-ins'},
    {name:'Eligible issues',count:issues,icon:CircleDot,help:current?'Snapshot · '+formatNumber(snapshot.issues):
      issues===null&&ready?(known?'At least '+formatNumber(known)+' verified':'Partial coverage'):'Tagged and available'},
    {name:'Contributor profiles',count:profiles,icon:Users,help:profiles===null?'Count unavailable':'Public opt-ins'},
    {name:'Project owners',count:owners,icon:Building2,help:owners===null?'Awaiting verification':
      formatNumber(organisations)+' '+(organisations===1?'organisation':'organisations')+' · '+
      formatNumber(owners-organisations)+' '+(owners-organisations===1?'user':'users')}
  ]
  return <>
    <dl className={s.stats}>
      {measures.map(({name,count,icon:Icon,help})=><div key={name}>
        <dt><Icon size={16} aria-hidden/>{name}</dt>
        <dd><strong>{formatNumber(count)}</strong><span>{help}</span></dd>
      </div>)}
    </dl>
    {url&&<div className={s.refresh}>
      <div role="status" aria-atomic="true">
        {pending?'Checking GitHub…':current?<>{formatNumber(current.issues)} eligible {current.issues===1?'issue':'issues'} · Refreshed <time dateTime={current.at}>
          {new Date(current.at).toLocaleString('en-GB',{dateStyle:'medium',timeStyle:'medium'})}</time> local time</>:
          'Check GitHub for new issues across these projects.'}
        {error&&<span>{error} Previous counts kept.</span>}
      </div>
      <Button compact look="muted" disabled={pending} onClick={refresh}><RefreshCw size={15} aria-hidden/>Refresh issues</Button>
    </div>}
    {children}
    <ProjectDirectory projects={projects} ready={ready}/>
  </>
}

export function ProjectDirectory({projects,ready}:{projects:CommunityProject[]; ready:boolean}){
  const [query,setQuery]=useState('')
  const [available,setAvailable]=useState(false)
  const [limit,setLimit]=useState(10)
  const matches=filterProjects(projects,query,available)
  return <section aria-labelledby="community-projects" className={s.directory}>
    <h2 id="community-projects">Participating projects</h2>
    <div className={s.filters}>
      <label><Search size={17} aria-hidden/>
        <input value={query} type="text" aria-label="Filter projects by owner or name" placeholder="Filter by owner or project"
          maxLength={140} spellCheck={false} autoComplete="off"
          onChange={e=>{setLimit(10);setQuery(e.target.value)}}/>
        {query&&<button aria-label="Clear search" type="button" onClick={()=>setQuery('')}><X size={16}/></button>}
      </label>
      <button type="button" className={s.toggle} aria-pressed={available} onClick={()=>{setLimit(10);setAvailable(!available)}}>
        {available?<Check size={16}/>:<CircleDot size={16}/>}With eligible issues
      </button>
    </div>
    <p className={s.caption} role="status">{ready?formatNumber(matches.length)+' of '+formatNumber(projects.length)+' projects. Open a project to check its current issues.':'Project counts are pending.'}</p>
    <ul>
      {matches.slice(0,limit).map(project=>{
        const [owner,name]=project.repo.split('/')
        const count=project.issues
        return <li key={project.repo}>
          <a className={s.project} href={'/issues/#'+project.repo.toLowerCase()}>
            <BookMarked size={18} aria-hidden/>
            <span><span className={s.owner}>{owner}/<wbr/></span>{name}</span>
            <span className={s.issueCount} data-active={(count??0)>0}>
              {count===null?'Unknown':formatNumber(count)+' '+(count===1?'issue':'issues')}
              <ArrowRight size={15} aria-hidden/>
            </span>
          </a>
          <a href={'https://github.com/'+project.repo} target="_blank" rel="noreferrer"
            aria-label={'Open '+project.repo+' on GitHub'} title={'Verified '+formatDate(project.verifiedAt)+' · Open on GitHub'}>
            <ArrowUpRight size={17} aria-hidden/>
          </a>
        </li>
      })}
    </ul>
    {!matches.length&&ready&&<div className={s.empty}>
      <p>{!projects.length?'No verified projects in this snapshot.':available?'No matching project has a confirmed available issue.':'No projects match this search.'}</p>
      {(query||available)&&<Button compact look="muted" onClick={()=>{setAvailable(false);setQuery('');setLimit(10)}}>Reset filters</Button>}
    </div>}
    {matches.length>limit&&<Button compact look="muted" onClick={()=>setLimit(limit+10)}>Show {Math.min(10,matches.length-limit)} more</Button>}
  </section>
}

export function ContributorSetup(){
  const [state,setState]=useState<'ready'|'done'|'manual'>('ready')
  async function copy(){
    try {await navigator.clipboard.writeText(profileTask);setState('done')}
    catch {setState('manual')}
  }
  return <section id="profile" aria-labelledby="profile-title" className={s.profile}>
    <h2 id="profile-title">Join as a contributor</h2>
    <p>Contribute as a guest or opt into public credit with your GitHub profile repository. Open your <code>username/username</code> repo in your coding agent and paste the task.</p>
    <Button compact look="white" onClick={copy}>
      {state==='done'?<Check size={16}/>:<Copy size={15}/>}{state==='done'?'Profile task copied':'Copy profile task'}
    </Button>
    <details>
      <summary>Review task and file <ChevronDown size={15} aria-hidden/></summary>
      <pre>{profileTask}</pre>
    </details>
    {state==='manual'&&<label>Select and copy the profile task<textarea rows={7} readOnly ref={el=>{if(el)el.select()}} value={profileTask}/></label>}
    <p className={s.caption}>Publish <code>.github/openpool.json</code> with <code>{profileJSON}</code> on your default branch. This permits public credit. Remove the file to withdraw. Counts change when the profile is checked again.</p>
  </section>
}
