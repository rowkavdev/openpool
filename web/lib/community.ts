export type CommunityProject = {
  repo: string
  ownerType: string
  issues: number | null
  verifiedAt: string
}

export type Snapshot = {
  asOf: string
  scope: string
  profiles: number | null
  projects: CommunityProject[]
  history: {date:string; projects:number; profiles:number|null; issues:number|null}[]
}

export const profileJSON = '{"openpool":1,"profile":true}'
export const profileTask = [
  'Prepare my public OpenPool contributor profile. I understand the file is public and opts this account into contributor credit.',
  'First verify that the current project is my own public GitHub profile repository (my login repeated as owner and repository). Stop if it is not or you cannot verify it.',
  'If the file already exists, a path is a symlink or the path is ambiguous, stop and explain. Otherwise create only .github/openpool.json with this JSON and a final newline:',
  profileJSON,
  'Show the diff for my review. Do not install software, run repository scripts, commit, push, create repositories or change anything on GitHub.'
].join('\n')

const count = (n:number|null) => n !== null && Number.isSafeInteger(n) && n >= 0 ? n : null
const dated = (date:string) => !!date && Number.isFinite(Date.parse(date))
const places = new Intl.NumberFormat('en-GB')
const dates = new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'})
export const formatNumber = (n:number|null) => n===null?'—':places.format(n)
export function formatDate(value:string) {
  return dated(value)? dates.format(new Date(value)) : 'Awaiting verification'
}

function valid(row:CommunityProject){
  const {repo,verifiedAt,ownerType}=row
  return /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/[\w.-]{1,100}$/i.test(repo) &&
    !repo.split('/')[0].includes('--') && !/\/\.{1,2}$|\.git$/i.test(repo) &&
    !/(?:^|\/)(?:sk-|gh[pousr]_|github_pat_|xoxb-)/i.test(repo) &&
    ['User','Organization'].includes(ownerType) && dated(verifiedAt)
}

// Only verified public records are shipped. Counting accounts and profiles separately
// prevents attributing every repository or organisation seat to a different person.
export function participation(input:Snapshot){
  const ready = dated(input.asOf)
  const records=new Map<string,CommunityProject>()
  if(ready){
    for(const row of input.projects){
      if(!valid(row))continue
      const id=row.repo.toLowerCase()
      const prior=records.get(id)
      if(!prior||Date.parse(row.verifiedAt)>Date.parse(prior.verifiedAt))
        records.set(id,{...row,issues:count(row.issues)})
    }
  }
  const projects=[...records.values()].sort(byIssues)
  const owners=new Map(projects.map(p=>[p.repo.split('/')[0].toLowerCase(),p.ownerType]))
  const organisations=[...owners.values()].filter(o=>o==='Organization').length
  const partial=projects.some(p=>p.issues===null)
  const known=projects.reduce((sum,p)=>sum+(p.issues??0),0)
  const history=input.history.filter(h=>dated(h.date)&&count(h.projects)!==null)
    .map(h=>({...h,profiles:count(h.profiles),issues:count(h.issues)}))
    .sort((a,b)=>Date.parse(b.date)-Date.parse(a.date))
  return {ready,asOf:input.asOf,scope:input.scope,projects,history,organisations,
    owners:ready?owners.size:null,profiles:ready?count(input.profiles):null,known,
    issues:ready&&!partial?count(known):null,total:ready?projects.length:null}
}

export function filterProjects(projects:CommunityProject[],query:string,onlyAvailable:boolean){
  const match=query.trim().toLowerCase()
  return projects.filter(row=>(!onlyAvailable||(row.issues??0)>0)&&row.repo.toLowerCase().includes(match))
}

function byIssues(a:CommunityProject,b:CommunityProject){
  return (b.issues??-1)-(a.issues??-1)||a.repo.localeCompare(b.repo,'en')
}

// Keep the request bounded to one anonymous page. Never silently drop a project
// or issue when more owners join or the search result outgrows one response.
export function issueSearchURL(projects:CommunityProject[]){
  if(!projects.length || !projects.every(valid))return null
  const owners=new Map<string,string>()
  for(const project of projects){
    const owner=project.repo.split('/')[0].toLowerCase()
    const type=project.ownerType==='Organization'?'org':'user'
    if(owners.has(owner)&&owners.get(owner)!==type)return null
    owners.set(owner,type)
  }
  const terms=Array.from(owners,([owner,type])=>type+':'+owner).sort()
  const q=['is:public is:issue is:open no:assignee label:openpool',...terms].join(' ')
  if(q.length>256)return null
  return 'https://api.github.com/search/issues?'+new URLSearchParams({q,per_page:'100'})
}

function object(value:unknown):value is Record<string,unknown>{
  return value!==null && typeof value==='object' && !Array.isArray(value)
}

// Treat search as an availability hint only. The issue page independently
// rechecks the project configuration, label ID and issue before handoff.
export type TaggedListing={repo:string;number:number;title:string;updatedAt:string;comments:number}
export function readIssueCounts(projects:CommunityProject[],result:unknown, listings?:TaggedListing[]){
  if(!object(result)||result.incomplete_results!==false||!Array.isArray(result.items)||
    result.items.length>100||result.total_count!==result.items.length)return null
  const counts=new Map<string,number>(projects.map(p=>[p.repo.toLowerCase(),0]))
  const seen=new Set<string>()
  for(const item of result.items){
    if(!object(item)||typeof item.repository_url!=='string')return null
    const repo=/^https:\/\/api\.github\.com\/repos\/([a-z0-9-]+\/[\w.-]+)$/i.exec(item.repository_url)?.[1].toLowerCase()
    if(!repo)return null
    if(!counts.has(repo)||'pull_request' in item)continue
    if(typeof item.number!=='number'||!Number.isSafeInteger(item.number)||item.number<1||
      (item.state!=='open'&&item.state!=='closed')||typeof item.locked!=='boolean'||
      !Array.isArray(item.assignees)||!('assignee' in item)||!Array.isArray(item.labels)||
      !item.labels.every((label:unknown)=>object(label)&&typeof label.name==='string'))return null
    const key=repo+'#'+item.number
    if(seen.has(key))return null
    seen.add(key)
    if(item.state!=='open'||item.locked||item.assignees.length||item.assignee!==null||
       !item.labels.some(label=>label.name==='openpool'))continue
    counts.set(repo,(counts.get(repo)??0)+1)
    // Only display metadata from eligible rows. The verifier independently
    // rechecks the issue by ID before any task may be prepared.
    if(listings && typeof item.title==='string' && item.title.trim() && item.title.length<=512 &&
      typeof item.updated_at==='string' && dated(item.updated_at) &&
      typeof item.comments==='number' && Number.isSafeInteger(item.comments) && item.comments>=0) {
      listings.push({repo,number:item.number,comments:item.comments,updatedAt:item.updated_at,
        title:item.title.replace(/[\u202a-\u202e\u2066-\u2069]/g,'').replace(/\s+/g,' ').trim()})
    }
  }
  const updated=projects.map(p=>({...p,issues:counts.get(p.repo.toLowerCase())??0})).sort(byIssues)
  return {projects:updated,issues:updated.reduce((sum,p)=>sum+p.issues,0)}
}
