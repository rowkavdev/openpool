import { ArrowRight, Play } from 'lucide-react'
import { Button } from '@/components/controls'
import { Horizon } from '@/components/pool'
import { Demo } from '@/components/demo'
import { CommunityLink } from '@/components/community-link'

export default function Home(){
  return <main className="op-home">
    <section className="op-hero" aria-labelledby="headline">
      <Horizon/>
      <div className="op-hero-text">
        <h1 id="headline">One more fix before<br/>your next reset.</h1>
        <p>Use your spare Codex allowance to tackle open source issues selected by maintainers.</p>
        <div className="op-row op-hero-actions">
          <Button href="/explore/" look="white">Explore projects <ArrowRight size={17}/></Button>
          <Button href="#demo" look="muted"><Play size={14} fill="currentColor"/>Try the demo</Button>
        </div>
      </div>
    </section>
    <div className="frame op-product">
      <CommunityLink/>
      <Demo/>
      <section className="op-invite" id="maintainers">
        <div><h2>Looking for contributors?</h2>
          <p>Your agent creates the label and adds one file. Tag an issue with <code>openpool</code> whenever you want help.</p>
        </div>
        <Button href="/join/" look="muted">Set up a project <ArrowRight size={16}/></Button>
      </section>
    </div>
  </main>
}
