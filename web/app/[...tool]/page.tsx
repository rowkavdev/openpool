import { notFound } from 'next/navigation'
import { headers } from 'next/headers'
import { ChevronRight, ArrowUpRight } from 'lucide-react'
import tools from '@/generated/tools.json'
import { isTool,labels, type Tool } from '@/lib/routes'
import { ToolRunner } from '@/components/tool-runner'
import { ProjectLookup } from '@/components/lookup'
import { MaintainerSetup } from '@/components/maintainer-setup'

interface Props {params:Promise<{tool:string[]}>}
export async function generateMetadata({params}:Props) {
  const section=(await params).tool.join('/')
  return {title:isTool(section)?labels[section]:'Page not found'}
}
const shortcut:Record<Exclude<Tool,'join'>, [string,string]> = {
  explore:['Compare projects','/run/#shortlist'],run:['Check a local folder','/local/'],history:['Find a project','/explore/'],
  setup:['Invitation cards','/cards/'],check:['Set up OpenPool','/join/'],
  'cards/invite':['Create an invitation','/cards/'],cards:['Maintainer guide','/join/'],codex:['Your activity','/history/'],
  plan:['Codex allowance','/codex/'],find:['Browse projects','/explore/'],local:['Check GitHub','/run/'],try:['Plan a contribution','/codex/'],
}
export default async function ToolPage({params}:Props) {
  const section=(await params).tool.join('/')
  if(!isTool(section))notFound()
  const nonce=(await headers()).get('x-nonce') || ''
  if(section==='join') return <><MaintainerSetup/><ToolRunner section="join" nonce={nonce} files={
    ['check/check','join/form','join/kit','join/share','join/qr'].map(file=>({src:'/logic/'+file+'.js',topic:false}))
  }/></>
  const tool=tools[section]
  const [title,url]=shortcut[section]
  return <div className="op-workspace">
    <div className="op-work-top frame"><div><a href="/">OpenPool</a><ChevronRight size={15}/>{labels[section]}</div>
      <a className="op-work-shortcut" href={url}>{title}<ArrowUpRight size={15}/></a>
    </div>
    {section==='explore' && <ProjectLookup/>}
    <style nonce={nonce}>{tool.css}</style>
    {/* Trusted, versioned OpenPool templates only. No repository content enters this HTML. */}
    <div className="op-engine" data-tool={section} dangerouslySetInnerHTML={{__html:tool.markup}}/>
    <ToolRunner files={tool.scripts} nonce={nonce} section={section}/>
  </div>
}
