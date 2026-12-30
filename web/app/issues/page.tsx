import { headers } from 'next/headers'
import { IssueQueue } from '@/components/issues-queue'
import { ToolRunner } from '@/components/tool-runner'
import './issues.css'

export const metadata = { title: 'Tagged issues' }

export default async function Issues() {
  const nonce = (await headers()).get('x-nonce') || ''
  return <>
    <IssueQueue/>
    <ToolRunner files={[{src:'/logic/check/check.js',topic:false}]} nonce={nonce} section="issues"/>
  </>
}
