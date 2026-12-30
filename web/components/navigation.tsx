'use client'
import { useEffect,useState } from 'react'
import { usePathname } from 'next/navigation'
import { Command } from 'cmdk'
import { toast } from 'sonner'
import * as Menu from '@radix-ui/react-dropdown-menu'
import { Activity, ArrowUpRight, BookOpen, CheckCircle2, ChevronDown, CodeXml, Compass, Download, FileCheck2, FolderOpen, Gauge, GitBranch, ListFilter, LogOut, Menu as MenuIcon, PanelsTopLeft, Search, Settings2, ShieldCheck, Terminal, UserRound } from 'lucide-react'
import { Brand,Github,PoolMark } from './brand'
import { Modal, SignInAction, Tip, Button } from './controls'
import { projectUrl } from '@/lib/routes'

const tools=[
  ['Tagged issues','/issues/',CheckCircle2],
  ['Codex allowance','/codex/',Gauge],['Review a patch','/run/',GitBranch],['Check a repository','/check/',FileCheck2],
  ['Check a local folder','/local/',FolderOpen],['Activity history','/history/',Activity],['Issue planner','/plan/',ListFilter],
  ['Invitation cards','/cards/',PanelsTopLeft],['Advanced rules','/setup/',Settings2]
] as const
const pages=[
  ['Community','/community/',Activity],
  ['Explore projects','/explore/',Compass],['For maintainers','/join/',CodeXml],['Documentation','/docs',BookOpen],
  ['Interactive demo','/#demo',Terminal],['README badge','/cards/invite/',Download],
  ['Find projects by owner','/projects',UserRound],['Project directory','/find/',Search],['Selection simulator','/try/',CheckCircle2],['Source on GitHub',projectUrl,ArrowUpRight]
] as const

function SearchPalette({open,onClose}:{open:boolean;onClose:()=>void}){
  return <Modal className="op-palette" open={open} close={onClose} title="Quick jump" description="Search for a page or an OpenPool tool.">
    <Command label="Quick jump" loop>
      <div className="op-cmd-field"><Search size={21}/><Command.Input placeholder="Search OpenPool…" autoFocus/></div>
      <Command.List><Command.Empty>No matches. Try “patch” or “allowance”.</Command.Empty>
        {[['Pages',pages],['Tools',tools]] .map((_,index)=>{
          const group=index===0?pages:tools
          return <Command.Group key={index} heading={index===0?'Pages':'Tools'}>
            {group.map(([name,href,Icon])=><Command.Item key={href} value={name} keywords={href==='/join/'?['setup','install','add repo','agent']:undefined} onSelect={()=>{onClose();window.location.assign(href)}}>
              <Icon size={18}/>{name}<span>↵</span></Command.Item>)}
          </Command.Group>
        })}
      </Command.List>
    </Command>
  </Modal>
}

function UserMenu({name}:{name:string}){
  return <Menu.Root><Menu.Trigger className="op-user"><UserRound size={17}/><span>@{name}</span><ChevronDown size={14}/></Menu.Trigger>
    <Menu.Portal><Menu.Content className="op-menu" align="end" sideOffset={12} collisionPadding={12}>
      <Menu.Label className="op-menu-label">@{name}</Menu.Label>
      <Menu.Item className="op-menu-item" asChild><a href="/account"><UserRound size={17}/>My projects</a></Menu.Item>
      <Menu.Item className="op-menu-item" asChild><a href="/history/"><Activity size={17}/>Activity</a></Menu.Item>
      <Menu.Separator className="op-separator" />
      <Menu.Item className="op-menu-item" onSelect={async()=>{try{const {signOut}=await import('next-auth/react');await signOut({redirectTo:'/'})}catch{toast.error('Sign-out failed. Please retry.')}}}><LogOut size={17}/>Sign out</Menu.Item>
    </Menu.Content></Menu.Portal></Menu.Root>
}

export function LoginContent({available}:{available:boolean}){
  return <div className="op-auth-actions">
    <div className="op-identity"><Github size={22}/><span>Public GitHub profile</span><CheckCircle2 size={16}/></div>
    <div className="op-identity"><ShieldCheck size={22}/><span>No repository write access</span><CheckCircle2 size={16}/></div>
    <SignInAction available={available}/>
    <Button href="/explore/" look="muted">Explore as a guest</Button>
    <a className="op-owner-link" href="/projects">Find public projects by owner <ArrowUpRight size={14}/></a>
    <a className="op-subtle" href="/docs#privacy">What does OpenPool store?</a>
  </div>
}

export function Navigation({name,available}:{name?:string;available:boolean}){
  const [dialog,setDialog]=useState<'search'|'login'|'mobile'|null>(null)
  const path=usePathname()
  useEffect(()=>{
    const key=(event:KeyboardEvent)=>{
      if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='k'){
        event.preventDefault()
        setDialog(old=>old==='search'?null:'search')
      }
    }
    document.addEventListener('keydown',key)
    return ()=>document.removeEventListener('keydown',key)
  },[])
  const close=()=>setDialog(null)
  return <>
    <a className="op-skip skip" href="#op-main">Skip to content</a>
    <header className="op-header"><div className="frame nav-inner">
      <Brand/>
      <nav className="op-nav" aria-label="Main">
        <a href="/explore/" aria-current={path?.startsWith('/explore')?'page':undefined}>Explore</a>
        <Menu.Root><Menu.Trigger className="op-nav-menu">Tools <ChevronDown size={14}/></Menu.Trigger>
          <Menu.Portal><Menu.Content className="op-menu op-tools" sideOffset={14} align="start">
            {tools.map(([label,url,Icon])=><Menu.Item key={url} className="op-menu-item" asChild>
              <a href={url}><Icon size={17}/>{label}</a>
            </Menu.Item>)}
          </Menu.Content></Menu.Portal></Menu.Root>
        <a href="/join/" aria-current={path?.startsWith('/join')?'page':undefined}>For maintainers</a>
        <a href="/community/" aria-current={path?.startsWith('/community')?'page':undefined}>Community</a>
      </nav>
      <div className="op-actions">
        <Tip label="Quick jump · Ctrl K"><button onClick={()=>setDialog('search')} aria-label="Quick jump · Ctrl K" aria-keyshortcuts="Control+k Meta+k" className="op-icon op-search"><Search size={18}/></button></Tip>
        <a href={projectUrl} aria-label="OpenPool on GitHub" className="op-icon op-source" target="_blank" rel="noreferrer"><Github size={21}/></a>
        <div className="op-divider"/>
        {name?<UserMenu name={name}/>:<Button className="op-login" compact look="muted" onClick={()=>setDialog('login')}>
          <span>Sign in</span><ArrowUpRight size={15}/>
        </Button>}
        <button onClick={()=>setDialog('mobile')} className="op-icon op-mobile" aria-label="Menu"><MenuIcon size={22}/></button>
      </div>
    </div></header>
    <SearchPalette open={dialog==='search'} onClose={close}/>
    <Modal title="Sign in to OpenPool" className="op-login-box" description="Use GitHub to find your projects faster. All tools work as a guest." open={dialog==='login'} close={close}>
      <LoginContent available={available}/>
    </Modal>
    <Modal title="OpenPool" className="op-mobile-menu" description="Browse projects and tools" open={dialog==='mobile'} close={close}>
      <nav>{[...pages.slice(0,3),...tools,...pages.slice(3)].map(([label,url,Icon])=>
        <a className="op-menu-item" key={url} href={url} onClick={close}><Icon size={19}/>{label}</a>)}</nav>
    </Modal>
  </>
}
export function AccountMark(){return <div className="op-account-mark"><PoolMark size={36}/></div>}
