'use client'

import { useEffect, useState } from 'react'
import { ArrowRight, Check, CircleDot, Copy, FileText } from 'lucide-react'
import { Tip } from './controls'
import s from '@/app/home.module.css'

// A local extract of the field-notes fixture from /demo/. No GitHub requests.
const before='[Get started](docs/Guide.md)'
const after='[Get started](docs/guide.md)'
const diff=['--- a/README.md','+++ b/README.md','@@ -1,5 +1,5 @@',' # Field notes',' ','-'+before,'+'+after,' ',' [Export a notebook](docs/export)',''].join('\n')

export function SamplePatch(){
  const [updated,show]=useState(false)
  const [copy,setCopy]=useState<'ready'|'done'|'manual'>('ready')
  useEffect(()=>{
    function follow(){
      const hash=location.hash
      if(/^#(?:projects|issues|openpool|saved)(?:\?|$)/.test(hash))
        location.replace('/browse/'+hash)
    }
    follow()
    window.addEventListener('hashchange',follow)
    return ()=>window.removeEventListener('hashchange',follow)
  },[])
  useEffect(()=>{
    if(copy!=='done')return
    const timer=window.setTimeout(()=>setCopy('ready'),2200)
    return ()=>window.clearTimeout(timer)
  },[copy])
  return <section className={s.sample} aria-label="Fictional issue and sample patch">
    <div className={s.strip}><span>Example</span> field-notes <span className={s.number}>#42</span></div>
    <h2><CircleDot size={17}/>Fix a broken README link</h2>
    <div className={s.codebox}>
      <div className={s.file}><FileText size={14}/>README.md
        <span className={s.delta}>+1</span><span>−1</span>
        <Tip label={copy==='done'?'Copied':'Copy sample patch'}>
          <button aria-label="Copy sample patch" onClick={async()=>{
            try{await navigator.clipboard.writeText(diff);setCopy('done')}catch{setCopy('manual')}
          }}>{copy==='done'?<Check size={15}/>:<Copy size={15}/>}</button>
        </Tip>
      </div>
      {copy==='manual'?<textarea readOnly aria-label="Sample patch to copy" ref={node=>node?.select()} value={diff}/>:<div className={s.code}>
        <div><i>1</i><b/># Field notes</div>
        <div><i>2</i></div>
        {!updated&&<div className={s.minus}><i>3</i><b>−</b><code>[Get started](docs/<em>G</em>uide.md)</code></div>}
        <div className={updated?'':s.plus}><i>3</i><b>{updated?'':'+'}</b><code>[Get started](docs/<em>g</em>uide.md)</code></div>
        <div><i>4</i></div>
      </div>}
    </div>
    <div className={s.sampleEnd}>
      <button aria-pressed={updated} onClick={()=>{show(!updated);setCopy('ready')}}>{updated?'Show changes':'Preview result'}</button>
      <a href="/demo/">Try the demo <ArrowRight size={14}/></a>
    </div>
    <span role="status" className="sr-only">{copy==='done'?'Sample patch copied':''}</span>
  </section>
}
