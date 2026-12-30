'use client'

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { ArrowDownUp, ArrowRight, ArrowUpRight, Bookmark, Check, CircleDot, CircleHelp, FolderGit2, Gauge,
  Link2, ListFilter, MessageSquare, Plus, Search, Star, X, type LucideIcon } from 'lucide-react'
import type { ProjectData } from '@/lib/project-data'
import type { WorkFeed } from '@/lib/work-feed'
import { formatDate, formatNumber } from '@/lib/community'
import { publicRepo } from '@/lib/maintainer'
import { checker, issueLink, issueOrder, keys, labelFor, listings, parseView, projectOrder, sortedIssues, viewPath,
  type Listing, type View } from '@/lib/workspace'
import { describe, RepoDetails, type Repo } from './project-details'
import { Button, Modal, Options, Tip } from './controls'
import { PoolMark } from './brand'
import { ContributionRules } from './contribution-rules'

const savedKey='openpool.saved.projects.v1'
const subscribe=(changed:()=>void)=>{
  window.addEventListener('storage',changed)
  window.addEventListener(savedKey,changed)
  return ()=>{window.removeEventListener('storage',changed);window.removeEventListener(savedKey,changed)}
}
function readSaves(){try{return localStorage.getItem(savedKey)||''}catch{return ''}}
const empty=()=>''
const colours:Record<string,string>={TypeScript:'#518de0',Python:'#69aade',JavaScript:'#efd562',Rust:'#e1a77f',Shell:'#81d47a',Go:'#44b5cc',Markdown:'#a49ded'}
function Language({name}:{name:string}){
  return <span className="wk-language"><i style={{background:colours[name]||'#98a3ad'}}/>{name}</span>
}
const day=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',timeZone:'UTC'})
function Updated({date,asOf}:{date:string;asOf:string}){
  const ago=Math.max(0,Date.parse(asOf)-Date.parse(date))
  const stamp=ago<3600000?Math.max(1,Math.floor(ago/60000))+'m':
    ago<86400000?Math.floor(ago/3600000)+'h':ago<86400000*7?Math.floor(ago/86400000)+'d':
    ago<86400000*320?day.format(new Date(date)):formatDate(date)
  return <time title={'Updated '+formatDate(date)+' · '+date.slice(11,16)+' UTC'} dateTime={date}>{stamp}</time>
}
const titles={issues:'Public GitHub issues',projects:'OpenPool projects',saved:'Saved',openpool:'For Codex'}
const descriptions={
  issues:'These external projects are outside OpenPool. Check the discussion and the project’s AI rules before contributing.',
  openpool:'Use spare Codex allowance on issues tagged by participating maintainers.',
  projects:'Only these projects are listed as enrolled. Check for an openpool label on the individual issue before using Codex.',
  saved:'Bookmarks on this device. Only issues marked OpenPool can be checked for agent work.'
}

function target(input:string){
  const ref=/^(.+?)(?:\/issues\/|#)([1-9]\d{0,9})\/?$/.exec(input.trim())
  const repo=publicRepo(ref?.[1]||input)
  if(repo)return '/issues/#'+repo+(ref?'/issues/'+ref[2]:'')
}

type BookmarkControl=(key:string,name:string)=>ReactNode
function IssueRow({item,asOf,save}:{item:Listing;asOf:string;save:BookmarkControl}){
  const pool=item.label==='OpenPool'
  return <li className={'wk-issue wk-grid '+labelFor(item)}>
    <a href={pool?checker(item):issueLink(item)} className="wk-main"
      {...(pool?{}:{target:'_blank',rel:'noreferrer'})}>
      {pool?<PoolMark size={18}/>:<CircleDot size={16} strokeWidth={2}/>}
      <span className="wk-body">
        <span className="wk-title" dir="auto">{item.title}</span>
        <span className="wk-meta"><span>{item.repo}</span><span className="wk-no">#{item.number}</span>
          {item.language&&<Language name={item.language}/>}
        </span>
      </span>
      <span className="wk-type">{item.label}</span>
      <span className="wk-count" aria-label={item.comments+' comments'}><MessageSquare size={13}/>{formatNumber(item.comments)}</span>
      <Updated date={item.updatedAt} asOf={asOf}/>
      <span className="wk-go">{pool?<ArrowRight size={15}/>:<ArrowUpRight size={15}/>}</span>
    </a>
    <div className="wk-row-actions">{!pool&&<ContributionRules repo={item.repo} number={item.number}/>}{save(keys(item),keys(item))}</div>
  </li>
}
function ProjectRow({repo,save,details}:{repo:Repo;save:BookmarkControl;details:()=>void}){
  const {owner,name,description,github,queue}=describe(repo)
  return <li className="repo-tile wk-grid">
    <button className="wk-project" onClick={details}>
      <FolderGit2 size={17}/><span className="wk-body">
        <span className="wk-title"><span>{owner} / </span>{name}</span>
        <span className="wk-meta">{description}</span>
      </span>
    </button>
    <span className="wk-stack">{repo.language&&<Language name={repo.language}/>}</span>
    <a className="repo-stars" href={github} target="_blank" rel="noreferrer" aria-label={name+' on GitHub, '+repo.stars+' stars'}><Star size={14}/>{formatNumber(repo.stars)}</a>
    <a className="wk-check" href={queue}>{repo.issues?repo.issues+' open':'Check'}<ArrowRight size={13}/></a>
    {save(repo.repo,name)}
  </li>
}

export function ProjectBoard({data,feed}:{data:ProjectData;feed:WorkFeed}){
  const [filters,set]=useState(()=>parseView(''))
  const {view,language,order,query,filter}=filters
  const [selected,select]=useState<Repo>()
  const [info,explain]=useState(false)
  const [warning,warn]=useState('')
  const [copied,copy]=useState('')
  const [manual,showLink]=useState('')
  const search=useRef<HTMLInputElement>(null)
  const saved=useSyncExternalStore(subscribe,readSaves,empty)
  const bookmarks=new Set(saved.split('|').filter(Boolean))
  const rows=listings(data,feed)
  const pool=rows.filter(i=>i.label==='OpenPool')
  const external=rows.filter(i=>i.label!=='OpenPool')
  const savedRows=rows.filter(i=>bookmarks.has(keys(i)))
  const older=Array.from(bookmarks).filter(key=>{
    const [repo,n,extra]=key.split('#')
    return extra===undefined && repo && publicRepo(repo)===repo.toLowerCase() && /^[1-9]\d{0,9}$/.test(n) && !savedRows.some(i=>keys(i)===key)
  })
  const savedProjects=data.projects.filter(p=>bookmarks.has(p.repo))
  const projectView=view==='projects'
  const mixed=view==='saved'
  const idle=view==='openpool'&&!pool.length
  const projects=projectView?data.projects:mixed?savedProjects:[]
  const issues=projectView?[]:mixed?savedRows:view==='openpool'?pool:external
  const languages=new Map<string,number>()
  for(const row of [...issues,...projects]){
    if(row.language)languages.set(row.language,(languages.get(row.language)||0)+1)
  }
  const langs=Array.from(languages).sort(([k,m],[l,n])=>n-m||k.localeCompare(l,'en'))
  const inLang=(item:{language:string|null})=>!language||language===item.language
  const listed=sortedIssues(issues.filter(inLang),order,filter,query)
  const q=query.toLowerCase().trim().replace(/^https:\/\/github\.com\//,'').replace(/\/$/,'')
  const repos=projects.filter(p=>inLang(p)&&[p.repo,p.language||'',describe(p).description].join(' ').toLowerCase().includes(q))
    .sort((a,b)=> (order==='name'?0:order==='stars'?b.stars-a.stars:Date.parse(b.pushedAt)-Date.parse(a.pushedAt))||a.repo.localeCompare(b.repo,'en'))
  const reference=target(query)
  const past=mixed&&!language?older.filter(key=>key.toLowerCase().includes(q)):[]
  const found=listed.length+repos.length+past.length
  const active=!!(query.trim()||language||filter!=='all')
  const path=viewPath(filters)
  const sourceDate=view==='openpool'||projectView?data.asOf:feed.asOf

  useEffect(()=>{
    function sync(){
      set(parseView(location.hash));select(undefined);showLink('');warn('');copy('')
    }
    function jump(event:KeyboardEvent){
      if(event.defaultPrevented||event.altKey||event.ctrlKey||event.metaKey||document.querySelector('[role=dialog],[role=menu]'))return
      if(event.key==='/'&&!(event.target as HTMLElement)?.closest('input,textarea,[contenteditable]')){
        event.preventDefault();search.current?.focus()
      }
    }
    const frame=requestAnimationFrame(sync)
    window.addEventListener('hashchange',sync)
    document.addEventListener('keydown',jump)
    return ()=>{cancelAnimationFrame(frame);window.removeEventListener('hashchange',sync);document.removeEventListener('keydown',jump)}
  },[])
  useEffect(()=>{
    if(!copied)return
    const timer=window.setTimeout(()=>copy(''),2100)
    return ()=>window.clearTimeout(timer)
  },[copied])

  function change(values:Partial<typeof filters>){
    set({...filters,...values});copy('');showLink('')
  }
  function reset(){
    set(parseView('#'+view));showLink('');copy('')
    search.current?.focus()
  }
  function toggle(key:string){
    const next=new Set(bookmarks)
    if(next.has(key))next.delete(key)
    else next.add(key)
    try{
      localStorage.setItem(savedKey,[...next].join('|'))
      window.dispatchEvent(new Event(savedKey));warn('')
    }catch{warn('Your browser blocked local storage. Allow site storage to save items here.')}
  }
  function save(key:string,name:string){
    const chosen=bookmarks.has(key)
    return <Tip label={chosen?'Remove from saved':'Save on this device'}>
      <button className="wk-save" aria-pressed={chosen} onClick={()=>toggle(key)} aria-label={(chosen?'Unsave ':'Save ')+name}>
        <Bookmark size={16} fill={chosen?'currentColor':'none'}/>
      </button>
    </Tip>
  }
  function nav(to:View,name:string,count:number,Icon:LucideIcon){
    return <a href={'#'+to} aria-current={view===to?'page':undefined}
      onClick={()=>{set(parseView('#'+to));showLink('');window.scrollTo({top:0,behavior:'instant'})}}>
      {to==='openpool'?<PoolMark size={17}/>:<Icon size={16}/>}<span>{name}</span>{' '}<small>{count}</small>
    </a>
  }
  async function share(){
    const url=location.origin+'/browse/'+path
    try{await navigator.clipboard.writeText(url);copy(path)}catch{showLink(url)}
  }

  return <main className="workspace">
    <aside aria-label="Browse and filter">
      <nav aria-label="Views" className="wk-views">
        {nav('projects','Projects',data.projects.length,FolderGit2)}
        {nav('openpool','For Codex',pool.length,CircleDot)}
        {nav('saved','Saved',savedRows.length+savedProjects.length+older.length,Bookmark)}
        {nav('issues','GitHub',external.length,ArrowUpRight)}
      </nav>
      {langs.length>0&&<section className="wk-langs">
        <h2>Language</h2>
        <button aria-pressed={!language} onClick={()=>change({language:''})}>All languages <small>{projects.length+issues.length}</small></button>
        {langs.map(([name,n])=><button key={name} aria-pressed={language===name}
          onClick={()=>change({language:language===name?'':name})}>
          <Language name={name}/><small>{n}</small>
        </button>)}
      </section>}
      <div className="wk-more">
        <button onClick={()=>explain(true)}><CircleHelp size={15}/>How it works</button>
        <a href="/demo/">Try the demo<ArrowUpRight size={13}/></a>
      </div>
    </aside>

    <section className="wk-pane" aria-label={titles[view]}>
      <header className="wk-heading">
        <h1>{titles[view]}</h1>
        <div className="wk-actions">
          {view==='openpool'&&<Button compact look="muted" href="/codex/"><Gauge size={15}/>Allowance</Button>}
          <Button compact look="white" href="/join/"><Plus size={15}/>Add project</Button>
        </div>
        <p>{descriptions[view]}</p>
      </header>
      {idle?<EmptyQueue data={data}/>:<>
      <div className="wk-tools">
        <form role="search" onSubmit={e=>{e.preventDefault();if(reference)location.assign(reference)}}>
          <Search size={16}/>
          <input ref={search} value={query} onChange={event=>change({query:event.currentTarget.value})} type="search" maxLength={160}
            autoComplete="off" spellCheck={false} onKeyDown={event=>{if(event.key==='Escape')change({query:''})}}
            aria-label={projectView?'Search projects or languages':'Search issues, repositories or languages'}
            placeholder={projectView?'Search projects or languages':'Search or paste a GitHub URL'}/>
          {query?<button type="button" onClick={()=>{change({query:''});search.current?.focus()}} aria-label="Clear search"><X size={16}/></button>:<kbd>/</kbd>}
        </form>
        <div className="wk-tool-actions">
          {!!langs.length&&<div className="wk-small-lang">
            <Options label="Language" value={language} onChange={value=>change({language:value})}
              options={{'':'Language',...Object.fromEntries(langs.map(([l])=>[l,l])),...(language?{[language]:language}:{})}}/>
          </div>}
          {view==='issues'&&<Options label="Filter issues" value={filter} onChange={value=>change({filter:value})}
            icon={<ListFilter size={15}/>} options={{all:'Filter',first:'Good first issue',help:'Help wanted',fresh:'No comments'}}/>}
          {!mixed&&(projectView?<Options label="Sort projects" value={order==='stars'||order==='name'?order:'updated'}
            onChange={value=>change({order:value})} icon={<ArrowDownUp size={14}/>} options={projectOrder}/>:
            <Options label="Sort issues" value={order==='discussion'||order==='quiet'?order:'updated'}
              onChange={value=>change({order:value})} icon={<ArrowDownUp size={14}/>} options={issueOrder}/>)}
          {!mixed&&<Tip label={copied===path?'Link copied':'Copy link to this view'}>
            <button onClick={share} className="wk-share" aria-label={copied===path?'View link copied':'Copy view link'}>
              {copied===path?<Check size={16}/>:<Link2 size={16}/>}
            </button>
          </Tip>}
        </div>
      </div>
      <div className="sr-only" role="status">{found} results. {copied===path?'View link copied':''}</div>
      {manual&&<input className="wk-manual" aria-label="Copy view link manually" readOnly value={manual} onFocus={e=>e.target.select()} ref={el=>el?.select()}/>}
      {warning&&<p role="alert" className="wk-alert">{warning}</p>}
      {reference&&<a className="wk-ref" href={reference}>Check this {reference.includes('/issues/',8)?'issue':'repository'} for OpenPool <ArrowRight size={15}/></a>}
      <div className="work-table" hidden={!!reference&&!found}>
        {listed.length>0&&<>
          <div className="wk-colhead wk-grid"><span>{listed.length} {listed.length===1?'issue':'issues'}</span><span>Label</span><span>Replies</span><span>Updated</span></div>
          <ul aria-label="Issues">
            {listed.map(issue=><IssueRow key={keys(issue)} item={issue} asOf={issue.label==='OpenPool'?data.asOf:feed.asOf} save={save}/>)}
          </ul>
        </>}
        {repos.length>0&&<>
          <div className="wk-colhead wk-grid repo-head"><span>{repos.length} {repos.length===1?'project':'projects'}</span><span>Language</span><span>Stars</span><span>Issues</span></div>
          <ul aria-label="Projects">{repos.map(repo=>
            <ProjectRow key={repo.repo} repo={repo} save={save} details={()=>select(repo)}/>
          )}</ul>
        </>}
        {past.length>0&&<section className="wk-older"><h2>Outside the current results</h2>
          <p>These bookmarks may have changed. Check their status on GitHub.</p>
          <ul>{past.map(key=><li key={key}>
            <a href={'https://github.com/'+key.replace('#','/issues/')} target="_blank" rel="noreferrer">{key} <ArrowUpRight size={14}/></a>
            {save(key,key)}
          </li>)}</ul>
        </section>}
        {!found&&<div className="wk-empty">
          {active?<><h2>No matches</h2><p>Try a different repository, language or label.</p>
            <Button compact look="muted" onClick={reset}>Clear filters</Button></>:
          mixed?<><h2>Your shortlist is empty</h2><p>Use the bookmark beside an issue or project to save it on this device.</p>
            <div className="op-row"><Button compact look="white" href="#issues">Browse issues</Button>
            <Button compact look="plain" href="#projects">Show all projects</Button></div></>:
          <><h2>Nothing available right now</h2><Button compact look="muted" href="/issues/">Check a GitHub URL</Button></>}
        </div>}
      </div>
      </>}
      <div className="wk-foot">
        <span>{(view==='issues'||mixed?feed.refreshed:data.refreshed)?'GitHub update':'Saved snapshot'} · {formatDate(sourceDate)} · {sourceDate.slice(11,16)} UTC</span>
        <button onClick={()=>explain(true)}>About these results</button>
      </div>
    </section>

    {selected&&<RepoDetails item={selected} close={()=>select(undefined)}/>}
    {info&&<Modal open className="wk-info" close={()=>explain(false)} title="How OpenPool works"
      description="Use spare Codex allowance before a reset, or contribute directly on GitHub.">
      <h3>For Codex</h3><p>Participating maintainers label the issues they want help with. Check the project and the issue again before copying a task to your agent. Review the patch yourself.</p>
      <h3>Public GitHub issues</h3><p>Public listings are separate from enrolled projects. Select Rules beside an issue for the contribution guide. A help wanted label alone does not authorize AI use.</p>
      <h3>Data and privacy</h3><p>GitHub results refresh hourly and may fall back to an earlier snapshot. Bookmarks stay in this browser. A copied view link includes its filters and search text.</p>
      <div className="op-row"><Button compact look="white" href="/issues/">Check an issue</Button><Button compact look="muted" href="/codex/">Codex allowance</Button></div>
    </Modal>}
  </main>
}

function EmptyQueue({data}:{data:ProjectData}){
  const [input,enter]=useState('')
  const [slug,pick]=useState('')
  const source=data.projects.find(row=>row.repo===slug)?.repo
  const direct=target(input)
  return <div className="wk-wait">
    <section>
      <h2>{data.refreshed?'No unassigned issues tagged right now':'No tagged issues in the saved list'}</h2>
      <p>New labels can take an hour to appear. Check a GitHub issue directly or <a href="/demo/">try the demo</a>.</p>
      <form onSubmit={event=>{event.preventDefault();if(direct)location.assign(direct)}}>
        <input spellCheck={false} autoComplete="off" maxLength={200} aria-label="GitHub issue or repository" placeholder="GitHub issue URL or owner/repo#123" value={input} onChange={e=>enter(e.target.value)}/>
        <Button compact type="submit" look="white" disabled={!direct}>Review issue <ArrowRight size={15}/></Button>
      </form>
    </section>
    {!!data.projects.length&&<section>
      <h2>Invite help on a project you maintain</h2>
      <p>Choose an issue on GitHub, then apply the <code>openpool</code> label. Remove it to withdraw the invitation.</p>
      <div className="wk-invite">
        <select aria-label="Participating repository" value={slug} onChange={e=>pick(e.target.value)}>
          <option value="">Select a project</option>
          {data.projects.map(({repo})=><option value={repo} key={repo}>{repo}</option>)}
        </select>
        <Button compact look="muted" disabled={!source} external href={source?'https://github.com/'+source+'/issues?q=is%3Aissue+is%3Aopen+no%3Aassignee+-label%3Aopenpool':undefined}>
          Choose issue <ArrowUpRight size={15}/>
        </Button>
      </div>
    </section>}
  </div>
}
