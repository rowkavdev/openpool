'use client'
import { useState } from 'react'
import { ArrowRight, Search } from 'lucide-react'
import { Button } from './controls'
export function ProjectLookup(){
  const [query,setQuery]=useState('')
  const [error,setError]=useState(false)
  return <div className="op-lookup">
    <h1>Explore projects</h1>
    <p className="op-lead">Check whether a repository accepts contributions through OpenPool.</p>
    <form onSubmit={e=>{
      e.preventDefault()
      const value=query.trim().replace(/^https:\/\/github\.com\//i,'').replace(/\/$/,'').toLowerCase()
      if(/(?:gh[pousr]_|github_pat_)/i.test(value)||!/^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?\/[a-z0-9_.-]{1,100}$/.test(value)||value.split('/')[0].includes('--')||/\/\.{1,2}$|\.git$/.test(value)){setError(true);return}
      // The standalone checker installs page-level listeners. A document navigation resets them.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign('/check/#'+value)
    }}>
      <label><Search size={18}/><input value={query} onChange={e=>{setError(false);setQuery(e.target.value)}} type="text" aria-label="Repository URL or owner and name" autoComplete="off" autoCorrect="off" spellCheck={false} placeholder="GitHub URL or owner/repo" maxLength={180} aria-invalid={error}/></label>
      <Button type="submit" compact>Open checker <ArrowRight size={16}/></Button>
    </form>
    <div className="op-row">
      <a className="op-owner-link" href="/issues/">Browse tagged issues <ArrowRight size={14}/></a>
      <a className="op-owner-link" href="/projects">Find projects by owner <ArrowRight size={14}/></a>
    </div>
    {error&&<p role="alert">Use a GitHub project address such as rowkavdev/openpool.</p>}
  </div>
}
