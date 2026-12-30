import { headers } from 'next/headers'
import { IssueQueue } from '@/components/issues-queue'
import { ToolRunner } from '@/components/tool-runner'
import { getProjectData } from '@/lib/project-data'
import './issues.css'

export const metadata = { title: 'Check an issue' }

export default async function Issues() {
  const nonce = (await headers()).get('x-nonce') || ''
  const { projects, asOf } = await getProjectData()
  // Suggestions come from the existing directory cache. They never grant a handoff.
  const suggestions = projects.slice()
    .sort((a,b)=>(b.issues??-1)-(a.issues??-1)||b.stars-a.stars||b.pushedAt.localeCompare(a.pushedAt))
    .map(({repo,issues,language})=>({repo,issues,language}))
  return <>
    <IssueQueue projects={suggestions} asOf={asOf}/>
    <ToolRunner files={[{src:'/logic/check/check.js',topic:false}]} nonce={nonce} section="issues"/>
  </>
}
