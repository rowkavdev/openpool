'use client'

import { useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { Button,Modal } from './controls'

type Guidance={url:string;summary?:string}
const astral:Guidance={
  url:'https://github.com/astral-sh/.github/blob/main/AI_POLICY.md',
  summary:'Coding assistance is allowed. A person must understand the change and write the discussion and PR explanation in their own words. Autonomous submissions are prohibited.'
}
const guidance:Record<string,Guidance>={
  'kubernetes/kubernetes':{
    url:'https://www.kubernetes.dev/docs/guide/contributing/#ai-guidance',
    summary:'Disclose AI help in the issue or pull request description. Review, test and explain the work yourself. Large generated pull requests, AI-written commit messages and AI author credits are prohibited.'
  },
  'nodejs/node':{
    url:'https://github.com/nodejs/node/blob/main/doc/contributing/ai-guidelines.md',
    summary:'Do not automate fixes for good first issues. Automated PR creation requires advance approval. Explain any AI use and how you personally verified the result.'
  },
  'pytorch/pytorch':{
    url:'https://github.com/pytorch/pytorch/blob/main/AI_POLICY.md',
    summary:'A person must review and take responsibility for the work. Mark generated material in discussion and PR text, separate it clearly, and explain its relevance yourself. Fully autonomous contributions are excluded.'
  },
  'astral-sh/ruff':astral,'astral-sh/uv':astral,
  'github/docs':{url:'https://github.com/github/docs/blob/main/.github/CONTRIBUTING.md'},
  'microsoft/vscode':{url:'https://github.com/microsoft/vscode/wiki/How-to-Contribute'},
  'vercel/next.js':{url:'https://github.com/vercel/next.js/blob/canary/contributing.md'}
}

export function ContributionRules({repo,number}:{repo:string;number:number}){
  const [open,show]=useState(false)
  const guide=guidance[repo]
  if(!guide)return null
  const special=repo==='kubernetes/kubernetes'&&number===145215
  return <>
    <button className="wk-rules" onClick={()=>show(true)} aria-label={'Rules for '+repo+' #'+number}>Rules</button>
    {open&&<Modal open className="wk-info wk-policy" close={()=>show(false)} title={repo} description="Public GitHub listing · Outside OpenPool">
      <h3>{guide.summary?'AI contribution rules':'Check the contribution guide'}</h3>
      <p>{guide.summary??'We could not verify a specific AI policy for this project. Check the current rules and ask a maintainer before using AI.'}</p>
      <h3>{special?'Shared tracker #145215':'Before you begin'}</h3>
      <p>{special?'Leave the parent issue unassigned. Check the discussion and existing pull requests, then comment with the specific field you intend to work on.':'Review the conversation and linked pull requests. Others may already be working on the issue even if nobody is assigned.'}</p>
      <p className="wk-date">Checked 30 Dec 2026. The project’s current guidance takes precedence.</p>
      <div className="op-row">
        <Button compact look="white" href={guide.url} external>{guide.summary?'Read AI policy':'Contribution guide'} <ArrowUpRight size={14}/></Button>
        <Button compact look="muted" external href={'https://github.com/'+repo+'/issues/'+number}>Issue thread <ArrowUpRight size={14}/></Button>
      </div>
    </Modal>}
  </>
}
