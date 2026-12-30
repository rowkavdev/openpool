import { ArrowRight, ChevronDown } from 'lucide-react'
import { Button } from '@/components/controls'
import { CommunityActivity, ContributorSetup } from '@/components/community-directory'
import { formatDate,formatNumber,participation } from '@/lib/community'
import data from '@/generated/community.json'
import s from './community.module.css'

export const metadata={title:'Community'}

export default function CommunityPage(){
  const {scope,history,...snapshot}=participation(data)
  const {ready,asOf}=snapshot
  return <main className={s.root}>
    <div className={s.head}>
      <div><h1>Community</h1>
        <p>{ready?<>Snapshot <time dateTime={asOf}>{formatDate(asOf)}</time> · {scope||'Verified public projects'}</>:'Waiting for the first public snapshot.'}</p>
      </div>
      <Button compact href="/join/" look="white">Add a project <ArrowRight size={15}/></Button>
    </div>
    <CommunityActivity snapshot={snapshot}>
    <details className={s.timeline}>
      <summary>History and coverage <ChevronDown size={16} aria-hidden/></summary>
      <p>These counts cover the repositories checked for this snapshot. Each owner counts once, even with several projects. Profiles count distinct GitHub users with a public OpenPool profile. Guest visits and sign-ins stay out of the count. A dash means the count is unknown.</p>
      {history.length?<table>
        <caption>Recorded snapshots, newest first</caption>
        <thead><tr><th scope="col">Date (UTC)</th><th scope="col">Projects</th><th scope="col">Eligible issues</th><th scope="col">Profiles</th></tr></thead>
        <tbody>{history.map((row,i)=><tr key={row.date+'-'+i}><th scope="row"><time dateTime={row.date}>{formatDate(row.date)}</time></th>
          <td>{formatNumber(row.projects)}</td><td>{formatNumber(row.issues)}</td><td>{formatNumber(row.profiles)}</td></tr>)}</tbody>
      </table>:<p>History appears after the first recorded snapshot.</p>}
    </details>
    </CommunityActivity>
    <ContributorSetup/>
  </main>
}
