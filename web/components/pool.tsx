'use client'

import {useEffect, useRef} from 'react'
import {motion,useMotionValue,useSpring} from 'motion/react'

/** The landscape renders before hydration. Only the pool of light follows the pointer. */
export function Horizon(){
  const host=useRef<HTMLDivElement>(null)
  const target=useMotionValue(0)
  const x=useSpring(target,{stiffness:48,damping:16,mass:.75})
  useEffect(()=>{
    const area=host.current?.parentElement
    if(!area)return
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)')
    function track(e:PointerEvent){
      if(!area||reduced.matches||e.pointerType!=='mouse')return
      const box=area.getBoundingClientRect()
      target.set((e.clientX-box.left-box.width/2)*.26)
    }
    const reset=()=>target.set(0)
    area.addEventListener('pointermove',track)
    area.addEventListener('pointerleave',reset)
    reduced.addEventListener('change',reset)
    return ()=>{
      area.removeEventListener('pointermove',track)
      area.removeEventListener('pointerleave',reset)
      reduced.removeEventListener('change',reset)
    }
  },[target])
  return <div className="op-horizon" ref={host} aria-hidden="true">
    {/* The images are pre-rendered locally by art/draw-terrain.mjs at three native sizes. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img alt="" fetchPriority="high" width={1680} height={672} draggable={false}
      src="/ridge-1680.webp" srcSet="/ridge-960.webp 960w, /ridge-1680.webp 1680w, /ridge-2560.webp 2560w"
      sizes="(max-width: 640px) 122vw, 100vw"/>
    <motion.div className="op-halo" style={{x}}/>
    <div className="op-sparks"><i/><i/><i/><i/><i/></div>
  </div>
}
