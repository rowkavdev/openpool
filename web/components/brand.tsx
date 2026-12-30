import { GithubLogo } from '@phosphor-icons/react/dist/ssr/GithubLogo'
import { projectUrl } from '@/lib/routes'
import { ArrowUpRight } from 'lucide-react'

export function Github({size=19}:{size?:number}){
  return <GithubLogo weight="fill" size={size} aria-hidden />
}
export function PoolMark({size=34}:{size?:number}){
  return <svg width={size} height={size} viewBox="0 0 36 36" fill="none" aria-hidden>
    <g stroke="currentColor" strokeWidth="4.1" strokeLinecap="round">
      <path d="M3 16.3a15 15 0 0 0 30 0"/><path d="M10.7 16.3a7.3 7.3 0 0 0 14.6 0"/>
    </g><circle cx="18" cy="6.8" r="4.8" fill="currentColor"/>
  </svg>
}
export function Brand(){return <a className="op-brand" href="/" aria-label="OpenPool home"><PoolMark/>OpenPool</a>}
export function Footer(){
  return <footer className="op-footer"><div className="frame">
    <Brand/><div className="op-footer-links">
    <a href="/community/">Community</a><a href="/docs/">Guides</a><a href="/join/">For maintainers</a><a href="/docs#privacy">Privacy</a>
    <a href="/LICENSE.txt">MIT license</a>
    <a href={projectUrl} rel="noreferrer" target="_blank">GitHub <ArrowUpRight size={14}/></a>
    </div></div></footer>
}
