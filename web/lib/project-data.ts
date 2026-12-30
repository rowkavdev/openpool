import { unstable_cache } from 'next/cache'
import community from '../generated/community.json'
import bundled from '../generated/projects.json'
import { issueSearchURL, participation, readIssueCounts, type TaggedListing } from './community'

export type ProjectData = {
  asOf:string
  refreshed:boolean
  openpoolStars:number
  tagged:TaggedListing[]
  projects:Array<{
    repo:string
    description:string
    stars:number
    language:string|null
    pushedAt:string
    issues:number|null
  }>
}

const openpool='rowkavdev/openpool'
const reposURL='https://api.github.com/orgs/rowkavdev/repos?type=public&per_page=100'
const verified=participation(community).projects.filter(p=>p.repo.toLowerCase()!==openpool)
const searchURL=issueSearchURL(verified)
const metadata=new Map(bundled.projects.map(p=>[p.repo.toLowerCase(),p]))
const maxBytes=4*1024*1024

async function readPublicJSON(url:string|null):Promise<unknown>{
  if(!url)return null
  try{
    const response=await fetch(url,{
      headers:{Accept:'application/vnd.github+json'},
      credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(3000)
    })
    if(response.status!==200||!response.body||/rel="next"/i.test(response.headers.get('link')??'')||
       Number(response.headers.get('content-length'))>maxBytes){
      await response.body?.cancel()
      return null
    }
    const reader=response.body.getReader()
    const decoder=new TextDecoder('utf-8',{fatal:true})
    let size=0, text=''
    for(;;){
      const {done,value}=await reader.read()
      if(done)break
      size+=value.byteLength
      if(size>maxBytes){await reader.cancel();return null}
      text+=decoder.decode(value,{stream:true})
    }
    return JSON.parse(text+decoder.decode())
  }catch{
    return null
  }
}

type Metadata=typeof bundled.projects[number]
function readMetadata(rows:unknown){
  if(!Array.isArray(rows)||!rows.length||rows.length>100)return null
  const projects=new Map<string,Metadata>()
  const seen=new Set<string>()
  let stars:number|null=null
  for(const row of rows){
    if(!row||typeof row.full_name!=='string')return null
    const key=row.full_name.toLowerCase()
    if(!key.startsWith('rowkavdev/')||seen.has(key))return null
    seen.add(key)
    const old=metadata.get(key)
    if(!old&&key!==openpool)continue
    // A reused name, private project or inactive repository no longer matches the opt-in.
    if(row.private!==false||row.visibility!=='public'||row.disabled!==false||row.archived!==false||
      row.fork!==false||row.has_issues!==true||row.id!==(old?.id??bundled.openpool.id))continue
    if(!Number.isSafeInteger(row.stargazers_count)||row.stargazers_count<0)return null
    if(!old){stars=row.stargazers_count;continue}
    if((row.description!==null&&typeof row.description!=='string')||
      (row.language!==null&&typeof row.language!=='string')||
      typeof row.pushed_at!=='string'||!Number.isFinite(Date.parse(row.pushed_at)))return null
    projects.set(key,{...old,description:row.description?.trim()??'',language:row.language,
      pushedAt:row.pushed_at,stars:row.stargazers_count})
  }
  // Require the pinned OpenPool repository as evidence of the expected listing.
  return stars===null?null:{stars,projects}
}

function combine(repoResult:unknown,issueResult:unknown):ProjectData{
  const fresh=readMetadata(repoResult)
  const listings:TaggedListing[]=[]
  const counts=readIssueCounts(verified,issueResult,listings)
  const projects:ProjectData['projects']=[]
  for(const {repo,issues} of counts?.projects??verified){
    const key=repo.toLowerCase()
    const source=fresh&&key.startsWith('rowkavdev/')?fresh.projects:metadata
    const row=source.get(key)
    if(!row)continue
    const {description,stars,language,pushedAt}=row
    projects.push({repo,description,stars,language,pushedAt,issues})
  }
  const refreshed=!!fresh&&!!counts
  // Keep saved counts on partial responses. Only show named candidates when
  // both the repository identity and the full issue result were confirmed.
  const tagged=refreshed?listings.filter(i=>i.repo.startsWith('rowkavdev/')&&projects.some(p=>p.repo.toLowerCase()===i.repo)):[]
  return {asOf:refreshed?new Date().toISOString():community.asOf,refreshed,tagged,
    openpoolStars:fresh?.stars??bundled.openpool.stars,projects}
}

// Cache the small, projected result, including partial or failed checks, so a
// rate limit cannot turn a burst of homepage traffic into repeated API calls.
const refresh=unstable_cache(async()=>{
  const [repos,issues]=await Promise.all([readPublicJSON(reposURL),readPublicJSON(searchURL)])
  return combine(repos,issues)
},['openpool-projects-v2',community.asOf,JSON.stringify(verified),JSON.stringify(bundled)],{revalidate:3600})

export async function getProjectData():Promise<ProjectData>{
  if(process.env.VERCEL==='1'){
    try{return await refresh()}catch{/* The site remains usable without the platform cache. */}
  }
  return combine(null,null)
}
