'use client'
import { useEffect,useState,useRef } from 'react'
import { Button } from './controls'

type ScriptAsset={src:string;topic:boolean}
export function ToolRunner({files,nonce,section}:{files:ScriptAsset[];nonce:string;section:string}){
  const started=useRef(false)
  const [error,setError]=useState(false)
  useEffect(()=>{
    if(started.current)return
    started.current=true
    // Full-document navigation isolates the original, independently tested browser engines.
    // Preserve the construction order of the scripts even if the network reorders responses.
    for(const [i,file] of files.entries()){
      const script=document.createElement('script')
      script.async=false
      if(file.topic)script.dataset.topicChecks=''
      script.nonce=nonce
      script.src=file.src
      script.onerror=()=>setError(true)
      if(i===files.length-1)script.onload=()=>{
        document.documentElement.dataset.toolReady=section
        if(section==='explore' && location.hash==='#example')document.getElementById('example')?.click()
      }
      document.head.append(script)
    }
  },[files,nonce,section])
  return error?<div className="op-asset-error" role="alert">A required tool failed to load. <Button onClick={()=>location.reload()} compact>Reload</Button></div>:null
}
