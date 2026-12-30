'use client'
import {useState,useSyncExternalStore} from 'react'
import { ArrowDown, ArrowRight, ArrowUpRight, Bookmark, Check, CircleDot, Copy, FileCode2, FolderGit2,
  Gamepad2, HardDrive, ListFilter, Mic2, Music2, PanelsTopLeft, Play, Plus, Radio, Search, Star, Terminal, X, type LucideIcon } from 'lucide-react'
import type { ProjectData } from '@/lib/project-data'
import { publicOrigin } from '@/lib/routes'
import { Github } from './brand'
import { Button,Modal,Options,Tip } from './controls'
import { Ripples } from './ripples'
import { formatDate,formatNumber } from '@/lib/community'

type Repo=ProjectData['projects'][number]
const library:Record<string,[LucideIcon,string,string?]>={
  'spec2mcp':[Terminal,'#8bafff','Turn an OpenAPI specification into an MCP server.'],
  'nowplaying-youtube':[Play,'#ff8a8f','Show the YouTube video playing in your browser in NowPlaying.'],
  'plasma-media-widgets':[PanelsTopLeft,'#62d6ba','Monitor downloads, storage and system resources from KDE Plasma.'],
  'cs2-demo-skins':[Gamepad2,'#e7be75','Change weapon finishes and knives in Counter-Strike 2 demo files.'],
  'pipewire-phone-mic':[Mic2,'#beabff','Use your phone as a virtual microphone in Linux apps with PipeWire.'],
  'navidrome-playlist-repair':[Music2,'#f497cd','Update Navidrome playlists to point to matching FLAC tracks.'],
  'arr-settings-exporter':[FileCode2,'#9ac4ff'],
  'studio-hub-flasher':[Radio,'#7ad8eb','Install Studio Hub firmware from your browser.'],
  'zsb-hub-source-mirror':[HardDrive,'#b5bfda','Browse versioned source snapshots of ZSB Hub Linux releases.'],
  'lidarr-import-helper':[Music2,'#a1d988','Preview and recover missing CUE albums and single-track releases in Lidarr.'],
  '.github':[FolderGit2,'#bbc5d9','Shared GitHub profile and repository resources for rowkavdev.']
}
const dot:Record<string,string>={TypeScript:'#529bff',Python:'#e8c367',JavaScript:'#f3dc67',Shell:'#88d889',Rust:'#e69a74'}
function project(repo:Repo){
  const [owner,name]=repo.repo.split('/')
  const [Icon,color,blurb]=(owner==='rowkavdev'&&library[name])||[FolderGit2,'#b0baf7']
  return {owner,name,Icon,color,description:blurb||repo.description||'View the project on GitHub.',github:'https://github.com/'+repo.repo,queue:'/issues/#'+repo.repo}
}
const savedKey='openpool.saved.projects.v1'
function subscribe(cb:()=>void){window.addEventListener('storage',cb);window.addEventListener(savedKey,cb)
  return ()=>{window.removeEventListener('storage',cb);window.removeEventListener(savedKey,cb)}}
function readSaves(){try{return localStorage.getItem(savedKey)||''}catch{return ''}}
function noSaves(){return ''}
function RepoDetails({item,close}:{item:Repo;close:()=>void}){
  const {name,github,description,queue}=project(item)
  const [style,setStyle]=useState<'badge'|'card'>('badge')
  const [theme,setTheme]=useState<'dark'|'light'>('dark')
  const [copied,setCopied]=useState('')
  const path='/embed/'+style+'.svg?repo='+item.repo+(theme==='light'?'&theme=light':'')
  const markdown='[![OpenPool for '+name+']('+publicOrigin+path+')]('+publicOrigin+queue+')'
  return <Modal open title={name} description={description} className="project-dialog" close={close}>
    <div className="project-stamp"><Star size={15}/> {formatNumber(item.stars)} stars <span>Last push {formatDate(item.pushedAt)}</span></div>
    <div className="op-row">
      <Button compact look="white" href={queue}>Check issues <ArrowRight size={15}/></Button>
      <Button compact look="muted" href={github} external><Github size={16}/>GitHub <ArrowUpRight size={14}/></Button>
    </div>
    <div className="project-embed">
      <h3>Add to a README</h3>
      <div className="op-row">
        <Options label="Embed format" value={style} onChange={setStyle} options={{badge:'Badge',card:'Project card'}}/>
        <Options label="Embed colour" value={theme} onChange={setTheme} options={{dark:'Dark',light:'Light'}}/>
      </div>
      <div className={'project-sample '+theme}>
        {/* The SVG is a public, same-origin image that can be embedded directly on GitHub. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={path} alt={name+' OpenPool '+style}/>
      </div>
      <Button compact look="muted" onClick={async()=>{
        try{await navigator.clipboard.writeText(markdown);setCopied(markdown)}catch{setCopied('manual')}
      }}>{copied===markdown?<Check size={15}/>:<Copy size={15}/>}{copied===markdown?'Markdown copied':'Copy Markdown'}</Button>
      {copied==='manual'&&<textarea ref={el=>el?.select()} readOnly value={markdown} aria-label="Select Markdown to copy"/>}
    </div>
  </Modal>
}

const tabs=['All projects','Open for help','Saved'] as const
const priorities=['spec2mcp','nowplaying-youtube','plasma-media-widgets','cs2-demo-skins','pipewire-phone-mic','navidrome-playlist-repair']
function rank(row:Repo){const index=priorities.indexOf(row.repo.split('/')[1]);return index<0?100:index}

export function ProjectBoard({data}:{data:ProjectData}){
  const [query,setQuery]=useState('')
  const [sort,setSort]=useState<'featured'|'stars'|'new'|'a'>('featured')
  const [tab,setTab]=useState<typeof tabs[number]>('All projects')
  const [selected,select]=useState<Repo>()
  const [warning,warn]=useState('')
  const raw=useSyncExternalStore(subscribe,readSaves,noSaves)
  const saved=new Set(raw.split('|').filter(x=>data.projects.some(p=>p.repo===x)))
  function toggle(key:string){
    const next=new Set(saved)
    if(next.has(key))next.delete(key)
    else next.add(key)
    try{localStorage.setItem(savedKey,[...next].join('|'));window.dispatchEvent(new Event(savedKey));warn('')}
    catch{warn('This browser blocked saving. Allow site storage to keep a shortlist.')}
  }
  const term=query.trim().toLowerCase().replace(/^https?:\/\/github\.com\//,'').replace(/\/$/,'')
  const byName=(a:Repo,b:Repo)=>a.repo.localeCompare(b.repo,'en')
  const rows=data.projects.filter(p=>(tab==='Saved'?saved.has(p.repo):tab==='Open for help'?(p.issues??0)>0:true)&&
    [p.repo,p.language||'',project(p).description].join(' ').toLowerCase().includes(term))
    .sort((a,b)=>sort==='stars'?b.stars-a.stars||byName(a,b):sort==='new'?Date.parse(b.pushedAt)-Date.parse(a.pushedAt)||byName(a,b):
      sort==='a'?byName(a,b):(b.issues??0)-(a.issues??0)||rank(a)-rank(b)||b.stars-a.stars||byName(a,b))
  const active=data.projects.filter(p=>(p.issues??0)>0).length
  const counts=[data.projects.length,active,saved.size]
  const highlights=[0,2,3].map(i=>data.projects.find(p=>rank(p)===i))
  return <main className="board">
    <header className="board-hero frame">
      <div className="board-intro">
        <h1>Ship a fix before<br/><span>your next reset.</span></h1>
        <p>Use your spare Codex allowance to tackle an open source issue chosen by its maintainer.</p>
        <div className="op-row">
          <Button href="#projects" look="white">Explore projects <ArrowDown size={16}/></Button>
          <Button href="/join/" look="muted"><Plus size={17}/>Add a project</Button>
        </div>
      </div>
      <div className="project-water">
        <Ripples/>
        {highlights.map((p,i)=>{
          if(!p)return null
          const {Icon,name,color}=project(p)
          return <button className={'water-pin pin-'+i} onClick={()=>select(p)} key={p.repo} aria-label={'Preview '+name}>
            <Icon color={color} size={15}/>{name}<ArrowUpRight size={12}/>
          </button>
        })}
      </div>
    </header>
    <section className="directory frame" aria-labelledby="projects">
      <div className="directory-top">
        <h2 id="projects">Projects</h2>
        <label className="directory-query">
          <Search size={17}/><input type="search" placeholder="Search projects or languages" aria-label="Search projects or languages" autoComplete="off" spellCheck="false" maxLength={150} value={query} onChange={e=>setQuery(e.currentTarget.value)}/>
          {query&&<button type="button" aria-label="Clear search" onClick={()=>setQuery('')}><X size={16}/></button>}
        </label>
        <Options label="Sort projects" value={sort} onChange={setSort} icon={<ListFilter size={16}/>} options={{featured:'Featured',stars:'Most stars',new:'Last push',a:'Name'}}/>
      </div>
      <div className="directory-tabs" role="group" aria-label="Project filters">
        {tabs.map((s,i)=><button key={s} type="button" aria-pressed={tab===s} onClick={()=>setTab(s)}>
          {s==='Saved'&&<Bookmark size={13}/>}{s}<span>{counts[i]}</span>
        </button>)}
        <a href="/community/">Community <ArrowUpRight size={14}/></a>
      </div>
      <p className="sr-only" role="status">{rows.length} matching projects.</p>
      {warning&&<p role="alert">{warning}</p>}
      {!rows.length&&<div className="directory-empty">
        <h3>{term?'No matching projects':tab==='Saved'?'Your shortlist is empty':'No tagged issues available right now'}</h3>
        <p>{term?'Try a language, a shorter name or a different filter.':tab==='Saved'?'Use the bookmark on a project to keep it in this browser.':'Maintainers can add the openpool label to an issue whenever they want help.'}</p>
        <div className="op-row"><Button compact look="muted" onClick={()=>{setTab('All projects');setQuery('')}}>Show all projects</Button>
          <Button compact look="plain" href={term?'/issues/':'/join/'}>{term?'Check a GitHub URL':'Invite contributors'} <ArrowRight size={14}/></Button>
        </div>
      </div>}
      <div className="repo-grid">
        {rows.map(p=>{
          const {name,owner,Icon,color,description,queue,github}=project(p)
          const chosen=saved.has(p.repo)
          return <article className="repo-tile" key={p.repo}>
            <div className="repo-name">
              <div style={{color}} className="repo-symbol"><Icon size={21}/></div>
              <h3><small>{owner}</small><button onClick={()=>select(p)} aria-label={'View '+name}>{name}</button></h3>
              <Tip label={chosen?'Remove from saved':'Save on this device'}><button type="button" aria-pressed={chosen}
                onClick={()=>toggle(p.repo)} className="save-project" aria-label={(chosen?'Unsave ':'Save ')+name}>
                <Bookmark size={17} fill={chosen?'currentColor':'none'}/></button></Tip>
            </div>
            <p>{description}</p>
            <div className="repo-meta">
              {p.language&&<span><i style={{background:dot[p.language]||'#bbbacd'}}/>{p.language}</span>}
              <a href={github} target="_blank" rel="noreferrer" aria-label={name+' on GitHub, '+p.stars+' stars'}><Star size={15}/>{formatNumber(p.stars)}</a>
              <a className="repo-issues" data-open={!!p.issues} href={queue} aria-label={'Check issues for '+name}>
                {p.issues?<><CircleDot size={13}/>{formatNumber(p.issues)} open</>:'Check issues'}<ArrowUpRight size={14}/></a>
            </div>
          </article>
        })}
      </div>
      <div className="board-foot">
        <span>{data.refreshed?'GitHub data':'Saved GitHub data'} · {formatDate(data.asOf)}</span>
        <a href="/issues/">Check an issue URL <ArrowRight size={14}/></a>
        <a href="/demo/">Try the demo <ArrowRight size={14}/></a>
      </div>
    </section>
    {selected&&<RepoDetails item={selected} close={()=>select(undefined)}/>}
  </main>
}
