import { BookOpen,ArrowRight } from 'lucide-react'
import { Button } from '@/components/controls'
import { projectUrl } from '@/lib/routes'
export const metadata={title:'Documentation'}
const guides=[
 {key:'limits',heading:'Plan a reset',body:<>Use the remaining percentage from your Codex limits and enter the reset time. If you have 19% left and offer 14 percentage points, you keep 5%. This is a plan you follow yourself. OpenPool cannot read or cap your subscription on your behalf.</>,actions:[['Plan my allowance','/codex/'],['Try sample limits','/codex/#sample=14']]},
 {key:'discover',heading:'Find a project',body:<>Paste a public GitHub address, or search for projects with the <code>openpool</code> topic. A search checks up to three repositories. OpenPool reads the rules at a specific commit. A topic or badge alone can’t authorise work. You can also compare two or three projects you trust.</>,actions:[['Explore projects','/explore/'],['Search by owner','/projects'],['Compare examples','/run/#practice']]},
 {key:'patch',heading:'Review a patch',body:<>The guided tool fixes unambiguous links to Markdown files in a root README. It checks the project rules, issue and commit again before showing a diff. Only the links you select enter the downloaded patch. Review the issue on GitHub before submitting. A download does not claim or edit an issue.</>,actions:[['Try a fix','/run/#example'],['Check a folder','/local/']]},
 {key:'maintain',heading:'Invite contributions',body:<>Paste the setup task into your agent with the project open. It creates the GitHub label and adds one file through your usual branch rules. Once the file is on the default branch, add <code>openpool</code> to any open, unlocked, unassigned issue. Remove the label to withdraw the invitation. Keep the label off public issue templates and automated rules.</>,actions:[['Set up OpenPool','/join/'],['Check opt-in','/check/']]},
 {key:'issues',heading:'Work on a tagged issue',body:<>Bugs, features, tests and documentation all qualify. Pick an issue and review it on GitHub. OpenPool checks the label, project rules and issue again before you copy the task for your agent. Your agent prepares a local change for review. Publishing remains a separate decision. The older <code>openpool: readme</code> label is for the guided link repair tool.</>,actions:[['Tagged issues','/issues/'],['Community','/community/']]},
 {key:'studio',heading:'Local studio',body:<>Download the <a rel="noreferrer" href={projectUrl+'/archive/refs/heads/main.zip'}>source archive</a> and extract it into a fresh folder. With Python 3.11 or later, SQLite and Node.js 24 available, run <code>python -I quick.py</code> from the project root. Keep your local studio and its records private.</>,actions:[['View source',projectUrl]]},
 {key:'privacy',heading:'Privacy and permissions',body:<>GitHub sign-in uses your public username and ID to open a personal project page. Your session uses an HTTP-only cookie. The site does not keep the GitHub access token or ask for write access. Loading public repositories, discovery and issue checks use direct GitHub reads. Local folders and activity imports stay in your tab. Closing it clears that view. Keep downloaded records private.</>,actions:[['Open activity','/history/'],['Project security',projectUrl+'/blob/main/SECURITY.md']]},
 {key:'usage',heading:'Record actual usage',body:<>Use the Codex planner to record tokens after working on an issue, then import your receipts into Activity. Token counts and subscription percentages measure different things. Browser-only fixes run without a model. The example does not consume Codex allowance.</>,actions:[['Open planner','/codex/'],['Try the issue picker','/try/']]}
]
export default function Docs(){
  return <main className="op-page frame"><div className="op-kicker"><BookOpen size={16}/>Documentation</div>
    <h1>Using OpenPool</h1><p>Pick one issue, review a small change and keep the final decision on GitHub.</p>
    <div className="op-docs"><aside>{guides.map(g=><a key={g.key} href={'#'+g.key}>{g.heading}</a>)}</aside><div>
      {guides.map(g=><section id={g.key} key={g.key}><h2>{g.heading}</h2><p>{g.body}</p>
        <div className="op-row">{g.actions.map(([label,href])=><Button key={href} compact href={href} look="muted" external={href.startsWith('https:')}>{label}<ArrowRight size={15}/></Button>)}</div>
      </section>)}</div></div>
  </main>
}
