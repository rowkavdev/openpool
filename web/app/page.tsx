import { ArrowRight, ArrowUpRight, ChevronDown, FolderGit2, Plus } from 'lucide-react'
import { Button } from '@/components/controls'
import { SamplePatch } from '@/components/sample-patch'
import { getProjectData } from '@/lib/project-data'
import { formatDate } from '@/lib/community'
import s from './home.module.css'

export default async function Home(){
  const data=await getProjectData()
  const examples=['spec2mcp','plasma-media-widgets','cs2-demo-skins','pipewire-phone-mic']
  function priority(repo:string){
    const rank=examples.indexOf(repo.split('/')[1])
    return rank<0?examples.length:rank
  }
  const featured=[...data.projects].sort((a,b)=>
    (b.issues??0)-(a.issues??0)||priority(a.repo)-priority(b.repo)
  ).slice(0,4)
  const available=data.tagged.length
  return <main className={s.page}>
    <section className={s.intro}>
      <div className={s.copy}>
        <h1>Use spare Codex time<br/>for open source.</h1>
        <p>Pick an issue a maintainer has marked for help. Run Codex in your own workspace and review the patch before your allowance resets.</p>
        <div className={s.actions}>
          <Button look="white" href={available?'/browse/#openpool':'/browse/'}>{available?'Find an issue':'Browse projects'} <ArrowRight size={16}/></Button>
          <Button look="muted" href="/join/"><Plus size={16}/>Add a project</Button>
        </div>
      </div>
      <SamplePatch/>
    </section>

    <section className={s.projects} aria-labelledby="joined">
      <div className={s.heading}>
        <h2 id="joined">Participating projects <span>{data.projects.length}</span></h2>
        <a href="/browse/">View all projects <ArrowRight size={15}/></a>
      </div>
      <p>{available?<a href="/browse/#openpool">{available} tagged {available===1?'issue':'issues'} to review</a>:data.refreshed?'No issues are tagged for Codex right now.':'No verified issues in the saved list.'} <a href="/issues/">Check an issue link</a></p>
      <ul>{featured.map(p=>{
        const [owner,repo]=p.repo.split('/')
        return <li key={p.repo}>
          <a href={'/browse/#projects?q='+encodeURIComponent(p.repo)}>
            <span className={s.repo}><FolderGit2 size={17}/><span>{owner} /</span> {repo}</span>
            <span className={s.description}>{p.description||'Repository details and contribution rules'}</span>
            <span className={s.lang}>{p.language}</span><ArrowUpRight size={15}/>
          </a>
        </li>
      })}</ul>
      <div className={s.fine}>Enrolment requires a project file and the <code>openpool</code> label. Only tagged issues qualify. <a href="/community/">See verification details</a><span>{data.refreshed?'Updated':'Saved'} {formatDate(data.asOf)}</span></div>
    </section>

    <section className={s.questions} aria-labelledby="faq">
      <h2 id="faq">How it works</h2>
      <div>
        <details><summary>Who decides what Codex can work on?<ChevronDown size={16}/></summary>
          <p>Maintainers add <code>.github/openpool.json</code> and apply the <code>openpool</code> label to individual issues. OpenPool rechecks the rules and issue before preparing a task. You decide whether to run it and submit a change. <a href="/join/">See the setup</a></p>
        </details>
        <details><summary>Does OpenPool spend my subscription allowance?<ChevronDown size={16}/></summary>
          <p>No. You run Codex yourself. Use the <a href="/codex/">allowance calculator</a> to decide how much to keep before reset. It does not enforce a spending limit.</p>
        </details>
        <details><summary>Can I use AI on a public GitHub issue?<ChevronDown size={16}/></summary>
          <p>Check that project’s rules first. Common labels like “help wanted” do not grant permission for agent work. The <a href="/browse/#issues">public GitHub list</a> is separate from OpenPool enrolments and links to each project’s guidance.</p>
        </details>
      </div>
    </section>
  </main>
}
