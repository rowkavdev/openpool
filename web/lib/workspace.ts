import type { ProjectData } from './project-data'
import type { WorkFeed,WorkIssue } from './work-feed'

export type Listing=Omit<WorkIssue,'label'> & {label:WorkIssue['label']|'OpenPool'}
export type View='issues'|'openpool'|'projects'|'saved'
export type Order='updated'|'quiet'|'discussion'|'stars'|'name'
export type Filter='all'|'first'|'help'|'fresh'
export const issueOrder={updated:'Last updated',quiet:'Fewest comments',discussion:'Most comments'}
export const projectOrder={updated:'Last push',stars:'Most stars',name:'Name'}
export const keys=(item:Listing)=>item.repo+'#'+item.number
export const issueLink=(item:Listing)=>'https://github.com/'+item.repo+'/issues/'+item.number
export const checker=(item:Listing)=>'/issues/#'+item.repo+'/issues/'+item.number
export const labelFor=(i:Listing)=>i.label==='OpenPool'?'pool':i.label==='Good first issue'?'first':'help'

export function listings(data:ProjectData,feed:WorkFeed):Listing[]{
  const enrolled=new Map(data.projects.map(p=>[p.repo.toLowerCase(),p]))
  const pool:Listing[]=data.tagged.flatMap(issue=>{
    const repo=enrolled.get(issue.repo.toLowerCase())
    return repo?[{...issue,repo:repo.repo,label:'OpenPool' as const,language:repo.language||''}]:[]
  })
  const seen=new Set(pool.map(i=>keys(i).toLowerCase()))
  // Discovery is independent of the agent queue, even if a public issue
  // title or label happens to mention OpenPool.
  const browse=feed.items.filter(i=>(i.label==='Good first issue'||i.label==='Help wanted')&&!seen.has(keys(i).toLowerCase()))
  return [...pool,...browse]
}

export function sortedIssues(rows:Listing[],order:Order,filter:Filter,query:string){
  const terms=query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  return rows.filter(item=>{
    if(filter==='fresh'?item.comments!==0:filter!=='all'&&labelFor(item)!==filter)return false
    const text=(keys(item)+' '+item.language+' '+item.title+' '+item.label+' '+issueLink(item)).toLowerCase()
    return terms.every(t=>text.includes(t))
  }).sort((a,b)=>{
    const first=Number(b.label==='OpenPool')-Number(a.label==='OpenPool')
    const age=Date.parse(b.updatedAt)-Date.parse(a.updatedAt)
    if(order==='quiet')return a.comments-b.comments||age
    if(order==='discussion')return b.comments-a.comments||age
    return first||age
  })
}

export function parseView(hash:string){
  const [path,search]=hash.slice(1,600).split('?')
  const view:View=path==='projects'||path==='saved'||path==='openpool'?path:'issues'
  const params=new URLSearchParams(search)
  const value=params.get('label')
  const by=params.get('by')
  const filter:Filter=view==='issues'&&(value==='first'||value==='help'||value==='fresh')?value:'all'
  const order:Order=(view==='projects'&&(by==='stars'||by==='name'))||
    (view==='issues'||view==='openpool')&&(by==='discussion'||by==='quiet')?by:'updated'
  const requested=params.get('language')||''
  const language=/^[\p{L}\p{N}+#. -]{1,24}$/u.test(requested)?requested:''
  const query=(params.get('q')||'').slice(0,160)
  return {view,query,filter,order,language}
}

export function viewPath({view,filter,order,language,query}:ReturnType<typeof parseView>){
  const params=new URLSearchParams()
  if(filter!=='all')params.set('label',filter)
  if(order!=='updated')params.set('by',order)
  if(language)params.set('language',language)
  if(query.trim())params.set('q',query.trim())
  return '#'+view+(params.size?'?'+params.toString():'')
}
