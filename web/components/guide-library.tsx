'use client'

import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { ArrowRight, ArrowUpRight, BookOpen, Download, Search, ShieldCheck, Terminal, X } from 'lucide-react'
import { Button } from './controls'
import { projectUrl } from '@/lib/routes'
import { searchGuides } from './guides'
import s from '@/app/docs/guides.module.css'
const catalog=searchGuides('')

export function GuideLibrary() {
  const [query,setQuery]=useState('')
  const input=useRef<HTMLInputElement>(null)
  const results=useRef<HTMLDivElement>(null)
  const {groups,notes,total}=searchGuides(query)
  const visible=new Set([...groups.flatMap(group=>[group.id,...group.entries.map(row=>row.id)]),...notes.map(note=>note.id)])
  const searching=!!query.trim()

  function clear() {
    setQuery('')
    input.current?.focus()
  }

  useEffect(()=>{
    function shortcut(event:KeyboardEvent) {
      if(event.key!=='/'||event.ctrlKey||event.metaKey||event.altKey||event.isComposing||event.defaultPrevented)return
      if(event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable],[role="dialog"]'))return
      event.preventDefault()
      input.current?.focus()
    }
    function showAnchor() {
      // A footer or sign-in link can target a guide hidden by the last search.
      if(!location.hash)return
      flushSync(()=>setQuery(''))
      document.getElementById(location.hash.slice(1))?.scrollIntoView()
    }
    window.addEventListener('keydown',shortcut)
    window.addEventListener('hashchange',showAnchor)
    return ()=>{
      window.removeEventListener('keydown',shortcut)
      window.removeEventListener('hashchange',showAnchor)
    }
  },[])

  return <main className={`frame ${s.library}`}>
    <header className={s.header}>
      <h1>Guides &amp; tools</h1>
      <div className={s.search} role="search">
        <Search aria-hidden size={18}/>
        <input type="search" ref={input} value={query} placeholder="Search guides and tools"
          aria-label="Search guides and tools" aria-controls="guide-results" aria-keyshortcuts="/"
          autoComplete="off" spellCheck={false} maxLength={96} onChange={event=>setQuery(event.target.value)}
          onKeyDown={event=>{
            if(event.nativeEvent.isComposing)return
            if(event.key==='Escape'&&query){event.preventDefault();clear()}
            if(event.key==='ArrowDown'&&total){
              event.preventDefault()
              results.current?.querySelector<HTMLElement>('a')?.focus()
            }
          }}/>
        {query?<button type="button" onClick={clear} aria-label="Clear search"><X size={17}/></button>:<kbd aria-hidden>/</kbd>}
      </div>
      <Button compact look="muted" external href={projectUrl+'/blob/main/docs/README.md'}>
        <BookOpen size={16} aria-hidden/>Full manual<ArrowUpRight size={15} aria-hidden/>
      </Button>
    </header>
    <p className={s.status} role="status">{searching?`${total} ${total===1?'result':'results'}`:''}</p>
    <nav className={s.jump} aria-label="Guide sections">
      {groups.map(group=><a key={group.id} href={'#'+group.id}>{group.title.replace(/^For /,'')}</a>)}
      {notes.map(note=><a key={note.id} href={'#'+note.id}>{note.id==='privacy'?'Privacy':'Studio'}</a>)}
    </nav>
    <div id="guide-results" ref={results}>
      <div className={s.groups} hidden={!groups.length}>
        {catalog.groups.map(group=><section key={group.id} id={group.id} hidden={!visible.has(group.id)} aria-labelledby={group.id+'-title'}>
          <h2 id={group.id+'-title'}>{group.title}</h2>
          <ul>
            {group.entries.map(({id,title,description,href,icon:Icon})=><li key={id} id={id} hidden={!visible.has(id)}>
              {visible.has(id)&&<a className={s.entry} href={href}>
                <Icon size={18} strokeWidth={1.7} aria-hidden/>
                <span><strong id={id+'-name'}>{title}</strong><span id={id+'-text'}>{description}</span></span>
                <ArrowRight className={s.arrow} size={15} aria-hidden/>
              </a>}
            </li>)}
          </ul>
        </section>)}
      </div>
      <div className={s.notes} hidden={!notes.length}>
        {catalog.notes.map(note=><section key={note.id} id={note.id} hidden={!visible.has(note.id)} aria-labelledby={note.id+'-title'}>
          <h2 id={note.id+'-title'}>{note.id==='privacy'?<ShieldCheck aria-hidden size={18}/>:<Terminal aria-hidden size={18}/>}{note.title}</h2>
          <p>{note.description}</p>
          {visible.has(note.id)&&<div className={s.links}>
            {note.id==='privacy'?
              <a href={projectUrl+'/blob/main/SECURITY.md'} rel="noreferrer" target="_blank">Security policy <ArrowUpRight aria-hidden size={14}/></a>:
              <><code>python -I quick.py</code>
                <a href={projectUrl+'/archive/refs/heads/main.zip'} rel="noreferrer">Source ZIP <Download aria-hidden size={14}/></a>
                <a href={projectUrl} rel="noreferrer" target="_blank">GitHub <ArrowUpRight aria-hidden size={14}/></a></>}
          </div>}
        </section>)}
      </div>
      {!total&&<div className={s.empty}>
        <h2>No matching guides</h2>
        <p>Try “reset”, “labels” or “privacy”.</p>
        <Button compact look="muted" onClick={clear}>Show all guides</Button>
      </div>}
    </div>
  </main>
}
