'use client'

import { useState } from 'react'
import * as Slider from '@radix-ui/react-slider'
import * as Checkbox from '@radix-ui/react-checkbox'
import { AnimatePresence,motion } from 'motion/react'
import { ArrowRight, BookOpen, Check, Clock3, Download, FileText, ListFilter, LoaderCircle, RotateCcw, Waves, Lamp, NotebookPen } from 'lucide-react'
import { toast } from 'sonner'
import { Button, Modal, Options, Tip } from './controls'
import { Github } from './brand'

type Change={line:number;from:string;to:string}
type Proposal={before:string;after:string;edits:Change[];skipped:number}
declare global {
  interface Window {
    PoolRepair?:{propose:(body:string,files:string[])=>Proposal}
    PoolDiff?:{create:(repair:Proposal)=>string}
  }
}
const issues=[
 {name:'field-notes',number:42,icon:BookOpen,title:'Fix broken links in the README',date:'2026-02-15',readme:'# Field notes\n\n[Get started](docs/Guide.md)\n\n[Export a notebook](docs/export)\n',files:['docs/guide.md','docs/export.md']},
 {name:'aquarium',number:7,icon:Waves,title:'Repair the feeding guide link',date:'2026-01-23',readme:'# Getting started\n\n[feed](docs/feed)\n',files:['docs/feed.md']},
 {name:'lantern',number:18,icon:Lamp,title:'Reconnect the build and test guides',date:'2026-07-05',readme:'# Getting started\n\n[run](docs/run)\n\n[test](docs/test)\n\n[build](docs/build)\n',files:['docs/run.md','docs/test.md','docs/build.md']},
 {name:'daybook',number:11,icon:NotebookPen,title:'Restore the journal guide link',date:'2025-11-19',readme:'# Daybook\n\n[Journal](docs/Journal.md)\n',files:['docs/journal.md']}
]
const orders={'trusted':'Trusted first','small':'Fewest links','links':'Most links','old':'Oldest issue'}
type Order=keyof typeof orders

function pick(order:Order) {
  if(order==='old')return issues.reduce((a,b)=>a.date<b.date?a:b)
  if(order==='small')return issues.reduce((a,b)=>a.files.length<=b.files.length?a:b)
  if(order==='links')return issues.reduce((a,b)=>a.files.length>b.files.length?a:b)
  return issues[0]
}

function loadScript(file:'repair'|'diff'){
  return new Promise<void>((resolve,reject)=>{
    const s=document.createElement('script')
    s.src='/logic/run/'+file+'.js'
    s.onload=()=>resolve()
    s.onerror=()=>{s.remove();reject(Error('Could not load the patch tool.'))}
    document.head.append(s)
  })
}
function download(p:Proposal,selected:number[]){
  const edits=p.edits.filter((_,i)=>selected.includes(i))
  if(!edits.length||!window.PoolDiff)return
  const lines=p.before.split('\n')
  for(const edit of edits)lines[edit.line-1]=lines[edit.line-1].replace('('+edit.from+')','('+edit.to+')')
  const patch=window.PoolDiff.create({...p,edits,after:lines.join('\n')})
  if(!patch)throw Error()
  const url=URL.createObjectURL(new Blob([patch],{type:'text/plain;charset=utf-8'}))
  const a=document.createElement('a')
  a.href=url;a.download='openpool-example.patch'
  document.body.append(a);a.click();a.remove()
  setTimeout(()=>URL.revokeObjectURL(url),30000)
}

export function Demo(){
  const [share,setShare]=useState(14)
  const [order,setOrder]=useState<Order>('trusted')
  const [loading,setLoading]=useState(false)
  const [review,setReview]=useState<Proposal|null>(null)
  const [selected,select]=useState<number[]>([])
  const [saved,setSaved]=useState(false)
  const issue=pick(order)
  const IssueIcon=issue.icon
  const kept=19-share
  const preview=async()=>{
    if(!share||loading)return
    setLoading(true)
    try{
      await Promise.all([window.PoolRepair||loadScript('repair'),window.PoolDiff||loadScript('diff')])
      const proposal=window.PoolRepair?.propose(issue.readme,['README.md',...issue.files].sort())
      if(!proposal||!window.PoolDiff?.create(proposal))throw Error()
      setSaved(false);select(proposal.edits.map((_,i)=>i));setReview(proposal)
    }catch{toast.error('Couldn’t prepare the example. Reload the page and try again.')}
    finally{setLoading(false)}
  }
  return <section className="demo-shell" id="demo" aria-labelledby="demo-title">
    <div className="demo-head">
      <h2 id="demo-title">Try a contribution</h2>
      <span className="demo-label">Interactive demo</span>
      <Tip label="Restore the example"><button className="op-icon restore" onClick={()=>{setShare(14);setOrder('trusted');toast('Example reset')}} aria-label="Reset example"><RotateCcw size={15}/> <span>Reset</span></button></Tip>
    </div>
    <div className="demo-cols">
      <div className="demo-left">
        <div className="demo-row"><h3>Codex allowance</h3><span className="op-clock"><Clock3 size={14}/>Resets in 2h 14m</span></div>
        <div className="demo-numbers"><strong>{share}<span>%</span></strong> <span>of 19% remaining</span></div>
        <Slider.Root className="op-slider" min={0} max={19} step={1} value={[share]} onValueChange={([x])=>setShare(x)}>
          <Slider.Track className="op-rail"><Slider.Range className="op-fill"/></Slider.Track>
          <Slider.Thumb className="op-thumb" aria-label="Percentage points to contribute" aria-valuetext={share+'% to contribute, '+kept+'% to keep'}/>
        </Slider.Root>
        <div className="demo-legend"><span><i/>Contribute <b>{share}%</b></span><span><i/>Keep <b>{kept}%</b></span></div>
      </div>
      <div className="demo-right" aria-live="polite">
        <div className="demo-row"><h3>Suggested issue</h3>
          <Options options={orders} label="Choose an issue by" value={order} onChange={setOrder} icon={<ListFilter size={14}/>}/>
        </div>
        <AnimatePresence mode="wait" initial={false}>
          {share>0?<motion.div key={issue.name} className="demo-pick" initial={{opacity:0,y:5}} animate={{opacity:1,y:0}} exit={{opacity:0,y:-4}} transition={{duration:.15}}>
            <div className="repo-line"><span className={'repo-logo '+issue.name}><IssueIcon size={16}/></span>example/<b>{issue.name}</b> <span>#{issue.number}</span></div>
            <h4>{issue.title}</h4>
            <div className="demo-summary"><span>{issue.files.length} {issue.files.length===1?'link':'links'} to fix</span>
              <Button compact onClick={preview} disabled={loading}>{loading?<LoaderCircle size={16} className="spin"/>:<>Review fix <ArrowRight size={16}/></>}</Button>
            </div>
          </motion.div>:<motion.div key="zero" className="demo-pick no-pick" initial={{opacity:0}} animate={{opacity:1}}>
            <h4>You’re keeping all 19%.</h4><p>Move the slider to plan a contribution.</p><Button compact look="muted" onClick={()=>setShare(5)}>Try 5%</Button>
          </motion.div>}
        </AnimatePresence>
      </div>
    </div>
    <div className="demo-foot"><span>This example runs locally and uses no Codex allowance.</span>
      <a href={'/codex/#sample='+share}>Open planner <ArrowRight size={14}/></a>
    </div>
    <Modal open={!!review} close={()=>setReview(null)} title="Review the patch" className="patch-modal" description="Choose which links to include in your example patch. Saving it makes no changes on GitHub.">
      {review&&<>
        <div className="patch-file"><FileText size={17}/> README.md <span>example/{issue.name} #{issue.number}</span></div>
        {review.edits.map((edit,i)=><div className="patch-item" key={edit.line}>
          <Checkbox.Root className="op-check" checked={selected.includes(i)} aria-label={'Include fix for '+edit.from} onCheckedChange={yes=>{setSaved(false);select(old=>yes?[...old,i]:old.filter(k=>k!==i))}}>
            <Checkbox.Indicator><Check size={15}/></Checkbox.Indicator>
          </Checkbox.Root>
          <div><code>− {review.before.split('\n')[edit.line-1]}</code><code>+ {review.after.split('\n')[edit.line-1]}</code></div></div>)}
        <div className="patch-count">{selected.length} of {review.edits.length} selected · 0 model tokens</div>
        <div className="op-row"><Button disabled={!selected.length} onClick={()=>{try{download(review,selected);setSaved(true);toast.success('Example patch downloaded')}catch{toast.error('This patch could not be exported.')}}}>{saved?<Check size={17}/>:<Download size={17}/>}{saved?'Save again':'Save patch'}</Button>
          <Button href="/run/" look="muted"><Github/>Try a repository</Button></div>
      </>}
    </Modal>
  </section>
}
