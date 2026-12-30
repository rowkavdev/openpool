import {
  Activity, Badge, CircleCheck, Compass, FileCheck2, FolderOpen, Gauge,
  GitPullRequest, Library, ListFilter, PanelsTopLeft, Play, Search, Settings2,
  SlidersHorizontal, Tag, Users, UserRound,
} from 'lucide-react'

export const guideGroups = [
  {
    id: 'contributors', title: 'For contributors',
    entries: [
      {id:'discover', icon:Compass, title:'Project directory', href:'/#projects',
        description:'Find repositories taking part in OpenPool and copy a README badge.', keywords:'find explore browse repositories'},
      {id:'issues', icon:CircleCheck, title:'Tagged issues', href:'/issues/',
        description:'Review a bug, feature or fix and copy a task for your agent.', keywords:'openpool contributions GitHub issue URL tests documentation'},
      {id:'limits', icon:Gauge, title:'Codex allowance', href:'/codex/',
        description:'Choose how much to keep before reset. With 19% left, offering 14 points leaves 5%.', keywords:'subscription reserve five hour weekly budget percentage planner'},
      {id:'usage', icon:Activity, title:'Activity history', href:'/history/',
        description:'Import receipts to see actual tokens used by project.', keywords:'cost record usage spending'},
      {id:'patch', icon:GitPullRequest, title:'Review a patch', href:'/run/',
        description:'Repair README links in projects using the separate openpool: readme label.', keywords:'compare fixes links Markdown diff'},
      {id:'demo', icon:Play, title:'Interactive demo', href:'/demo/',
        description:'Try a sample project without spending Codex allowance.', keywords:'practice example learn'},
    ],
  },
  {
    id: 'maintainers', title: 'For maintainers',
    entries: [
      {id:'maintain', icon:Tag, title:'Set up a project', href:'/join/',
        description:'Your agent adds the file and label. Tag any issue with openpool to invite help.', keywords:'setup installation join repository GitHub configuration invite contributions onboarding'},
      {id:'check', icon:FileCheck2, title:'Check a repository', href:'/check/',
        description:'Verify the default branch rules and find eligible issues.', keywords:'opt in config file public GitHub policy labels'},
      {id:'owners', icon:UserRound, title:'Find projects by owner', href:'/projects',
        description:'Look up a GitHub user or organization.', keywords:'organisation account search repos'},
      {id:'community', icon:Users, title:'Community', href:'/community/',
        description:'See project, owner and contributor counts and when they were checked.', keywords:'numbers people stats profiles totals signups'},
      {id:'cards', icon:PanelsTopLeft, title:'Invitation cards', href:'/cards/',
        description:'Download a light or dark README card.', keywords:'image share embed markdown'},
      {id:'badge', icon:Badge, title:'README badge', href:'/cards/invite/',
        description:'Add a compact link to your project.', keywords:'button share embed markdown invite'},
    ],
  },
  {
    id: 'advanced', title: 'Advanced',
    entries: [
      {id:'rules', icon:Settings2, title:'Advanced rules', href:'/setup/',
        description:'Edit a copy of an existing policy or choose custom issue labels.', keywords:'setup JSON configuration listing'},
      {id:'topics', icon:Search, title:'Discover by topic', href:'/explore/',
        description:'Search GitHub for the openpool topic and verify each project file.', keywords:'explore projects repositories'},
      {id:'lookup', icon:Library, title:'Look up a project', href:'/find/',
        description:'Check a repository by name or GitHub URL.', keywords:'directory lookup find project'},
      {id:'local', icon:FolderOpen, title:'Check a local folder', href:'/local/',
        description:'Find broken README links in your checkout without uploading it.', keywords:'offline file Markdown patch'},
      {id:'plan', icon:ListFilter, title:'Issue planner', href:'/plan/',
        description:'Compare issues using your own token estimates.', keywords:'budget rank planning work tokens'},
      {id:'simulator', icon:SlidersHorizontal, title:'Selection simulator', href:'/try/',
        description:'Try different project priorities and see which sample issue fits.', keywords:'pick example reserve order shortlist'},
    ],
  },
]

export const guideNotes = [
  {id:'privacy', title:'Privacy and permissions', keywords:'account login sign in GitHub cookies OAuth authentication access token security',
    description:'Sign-in uses your public GitHub username and ID. OpenPool keeps an HTTP-only session cookie, discards the access token and requests no repository write access. Public checks go to GitHub. Local folders and activity imports stay in your tab.'},
  {id:'studio', title:'Local studio', keywords:'source GitHub archive download ZIP installation SQLite run offline python -I quick.py',
    description:'Extract the source archive. With Python 3.11+, SQLite and Node.js 24 installed, run the command below in the project root. Keep the studio and its records private.'},
]

function words(text:string) {
  return text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)
}

export function searchGuides(query:string) {
  const terms=words(query)
  const matches=(entry:{id:string;title:string;description:string;keywords:string},group='')=>{
    const index=words([entry.id,entry.title,entry.description,entry.keywords,group].join(' '))
    return terms.every(term=>index.some(word=>word.startsWith(term)||word+'s'===term))
  }
  const groups=guideGroups.map(group=>({
    ...group, entries:group.entries.filter(entry=>matches(entry,group.title)),
  })).filter(group=>group.entries.length)
  const notes=guideNotes.filter(note=>matches(note))
  return {groups,notes,total:groups.reduce((sum,group)=>sum+group.entries.length,notes.length)}
}
