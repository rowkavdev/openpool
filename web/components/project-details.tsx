'use client'
import {useState} from 'react'
import { ArrowRight, ArrowUpRight, Check, Copy, Star } from 'lucide-react'
import type { ProjectData } from '@/lib/project-data'
import { publicOrigin } from '@/lib/routes'
import { Github } from './brand'
import { Button,Modal,Options } from './controls'
import { formatDate,formatNumber } from '@/lib/community'

export type Repo=ProjectData['projects'][number]
const summaries:Record<string,string>={
  'spec2mcp':'Turn an OpenAPI specification into an MCP server.',
  'nowplaying-youtube':'Show the YouTube video playing in your browser in NowPlaying.',
  'plasma-media-widgets':'Monitor downloads, storage and system resources from KDE Plasma.',
  'cs2-demo-skins':'Change weapon finishes and knives in Counter-Strike 2 demo files.',
  'pipewire-phone-mic':'Use your phone as a virtual microphone in Linux apps with PipeWire.',
  'navidrome-playlist-repair':'Update Navidrome playlists to point to matching FLAC tracks.',
  'studio-hub-flasher':'Install Studio Hub firmware from your browser.',
  'zsb-hub-source-mirror':'Browse versioned source snapshots of ZSB Hub Linux releases.',
  'lidarr-import-helper':'Preview and recover missing CUE albums and single-track releases in Lidarr.',
  '.github':'Shared GitHub profile and repository resources for rowkavdev.',
}

export function describe(repo:Repo){
  const [owner,name]=repo.repo.split('/')
  const blurb=owner==='rowkavdev' && summaries[name]
  return {owner,name,description:blurb||repo.description||'View the project on GitHub.',github:'https://github.com/'+repo.repo,queue:'/issues/#'+repo.repo}
}

export function RepoDetails({item,close}:{item:Repo;close:()=>void}){
  const {name,github,description,queue}=describe(item)
  const [style,setStyle]=useState<'badge'|'card'>('badge')
  const [theme,setTheme]=useState<'dark'|'light'>('dark')
  const [copied,setCopied]=useState('')
  const path='/embed/'+style+'.svg?repo='+item.repo+(theme==='light'?'&theme=light':'')
  const markdown='[![OpenPool for '+name+']('+publicOrigin+path+')]('+publicOrigin+queue+')'
  return <Modal open title={name} description={description} className="project-dialog" close={close}>
    <div className="project-stamp"><Star size={15}/> {formatNumber(item.stars)} {item.stars===1?'star':'stars'} <span>Last push {formatDate(item.pushedAt)}</span></div>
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
