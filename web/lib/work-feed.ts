import { unstable_cache } from 'next/cache'
import snapshot from '../generated/work.json'

// Public discovery only. These labels indicate an invitation to people.
// They never enter OpenPool participation, issue counts or the agent handoff.
export type WorkIssue = {
  repo:string
  number:number
  title:string
  label:'Good first issue'|'Help wanted'
  updatedAt:string
  comments:number
  language:string
}
export type WorkFeed = {items:WorkIssue[]; asOf:string; refreshed:boolean}

// Project languages help people narrow a first pass. A specific change can
// involve other languages. Never accept repository names from a request.
const projects = new Map([
  ['microsoft/vscode','TypeScript'], ['vercel/next.js','TypeScript'],
  ['astral-sh/ruff','Rust'], ['pytorch/pytorch','Python'],
  ['github/docs','Markdown'], ['nodejs/node','JavaScript'],
  ['kubernetes/kubernetes','Go'], ['astral-sh/uv','Rust']
])
const query = ['is:issue is:open is:public no:assignee label:"good first issue","help wanted"',
  ...Array.from(projects.keys(),repo=>'repo:'+repo)].join(' ')
const search = 'https://api.github.com/search/issues?'+new URLSearchParams({
  q:query,sort:'updated',order:'desc',per_page:'100'
})
const maxBytes = 2*1024*1024
const limit = 24
const byUpdate = (a:WorkIssue,b:WorkIssue)=>b.updatedAt.localeCompare(a.updatedAt)
const object = (s:unknown):s is Record<string,unknown>=>!!s && typeof s==='object' && !Array.isArray(s)
const natural = (s:unknown):s is number=>typeof s==='number' && Number.isSafeInteger(s) && s>=0
const timestamp = (s:unknown):s is string=>typeof s==='string' &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(s) && Number.isFinite(Date.parse(s))

function summary(row:Record<string,unknown>):WorkIssue|null {
  const {repo,number,title,label,updatedAt,comments}=row
  if(typeof repo!=='string'||!natural(number)||number===0||!natural(comments)||
    (label!=='Good first issue'&&label!=='Help wanted')||!timestamp(updatedAt)||
    typeof title!=='string'||title.length>256||/[\p{Cc}\p{Cf}<>]|https?:\/\/|\S+@\S+\.\S+/iu.test(title))return null
  const language=projects.get(repo)
  const clean=title.replaceAll('`','').replace(/\s+/g,' ').trim()
  if(!language||!clean)return null
  return {repo,number,title:clean,label,updatedAt,comments,language}
}

function candidate(row:unknown):WorkIssue|null {
  if(!object(row)||row.state!=='open'||row.locked!==false||'pull_request' in row||
    row.assignee!==null||!Array.isArray(row.assignees)||row.assignees.length||
    !Array.isArray(row.labels)||typeof row.repository_url!=='string')return null
  const prefix='https://api.github.com/repos/'
  if(!row.repository_url.startsWith(prefix))return null
  const repo=row.repository_url.slice(prefix.length)
  const labels=row.labels.map(item=>object(item)&&typeof item.name==='string'?item.name.toLowerCase():'')
  const label=labels.includes('good first issue')?'Good first issue':labels.includes('help wanted')?'Help wanted':null
  const result=summary({repo,number:row.number,title:row.title,updatedAt:row.updated_at,comments:row.comments,label})
  return result&&row.html_url==='https://github.com/'+repo+'/issues/'+result.number?result:null
}

function select(items:(WorkIssue|null)[]):WorkIssue[] {
  // Fill one place per project before offering another. Then present the
  // shortlist in activity order, even if a single repo dominates the search.
  const seen=new Set<string>()
  const counts=new Map<string,number>()
  const ranked:{item:WorkIssue; rank:number}[]=[]
  for(const item of items.filter((i):i is WorkIssue=>!!i).sort(byUpdate)){
    const key=item.repo+'#'+item.number
    const rank=counts.get(item.repo)??0
    if(seen.has(key)||rank>=4)continue
    seen.add(key)
    counts.set(item.repo,rank+1)
    ranked.push({item,rank})
  }
  return ranked.sort((a,b)=>a.rank-b.rank).slice(0,limit).map(r=>r.item).sort(byUpdate)
}

async function loadPublicPage():Promise<unknown> {
  const res=await fetch(search,{headers:{Accept:'application/vnd.github+json','User-Agent':'OpenPool-public-discovery'},
    cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(3000)})
  if(res.status!==200||!res.body||Number(res.headers.get('content-length'))>maxBytes){
    await res.body?.cancel()
    return null
  }
  // GitHub's payload includes bodies. Bound the decoded stream and keep
  // neither the original response nor any discussion content in the cache.
  const reader=res.body.getReader()
  const decoder=new TextDecoder('utf-8',{fatal:true})
  let bytes=0, data=''
  try{
    for(;;){
      const {done,value}=await reader.read()
      if(done)break
      bytes+=value.byteLength
      if(bytes>maxBytes)return null
      data+=decoder.decode(value,{stream:true})
    }
    return JSON.parse(data+decoder.decode())
  }finally{
    await reader.cancel()
  }
}

const refresh=unstable_cache(async():Promise<WorkFeed|null>=>{
  try{
    const page=await loadPublicPage()
    if(!object(page)||page.incomplete_results!==false||!Array.isArray(page.items)||
      !natural(page.total_count)||page.items.length!==Math.min(page.total_count,100))return null
    const items=select(page.items.map(candidate))
    return {items,asOf:new Date().toISOString(),refreshed:true}
  }catch{return null}
},['openpool-public-work-v1',search,JSON.stringify([...projects])],{revalidate:3600})

export async function getWorkFeed():Promise<WorkFeed> {
  if(process.env.VERCEL==='1'){
    try{
      const fresh=await refresh()
      if(fresh)return fresh
    }catch{/* Cache unavailable. Use the dated, public-only copy. */}
  }
  return {items:select(snapshot.items.map(summary)),asOf:snapshot.asOf,refreshed:false}
}
