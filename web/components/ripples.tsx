'use client'
import { useEffect,useRef } from 'react'
import { PoolMark } from './brand'

// Sample the same water surface on concentric contours. Keep the rest of
// the page static, including the focus targets that sit above the water.
export function Ripples(){
  const host=useRef<HTMLCanvasElement>(null)
  useEffect(()=>{
    const canvas=host.current
    if(!canvas)return
    const ctx=canvas.getContext('2d')
    if(!ctx)return
    const reduce=matchMedia('(prefers-reduced-motion: reduce)')
    let visible=true,frame=0,last=-100,t=0
    const loops=102,points=176
    const arc=Array.from({length:points+1},(_,i)=>{
      const a=i*Math.PI*2/points
      return [Math.cos(a),Math.sin(a),Math.sin(3*a),Math.cos(4*a)]
    })
    function draw(){
      if(!ctx)return
      ctx.clearRect(-400,-300,800,600)
      ctx.globalCompositeOperation='lighter'
      const color=ctx.createLinearGradient(-300,30,275,40)
      for(const [at,c] of [[0,'#4877b1'],[.24,'#6996fb'],[.48,'#9fe3ff'],[.75,'#8e96fb'],[1,'#7378d5']] as const)
        color.addColorStop(at,c)
      ctx.strokeStyle=color
      for(let j=loops;j>0;j--){
        const r=j*3.28
        const wave=r*.085-t
        const amp=4+10*Math.sin(j/loops*Math.PI)
        const fall=Math.min(1,j/15,(loops-j)/22)
        const z=amp*Math.sin(wave)+2.5*Math.cos(wave*2.1+.4)
        const y0=20-z,mod=Math.sin(t*.4+r*.016)*12
        const bright=.5+.49*Math.cos(wave-.38)
        ctx.globalAlpha=fall*(.18+.5*bright)
        ctx.lineWidth=.46+.42*bright
        ctx.beginPath()
        for(let i=0;i<arc.length;i++){
          const [x,y,u,v]=arc[i]
          const xx=r*x,yy=r*y*.45
          const loft=(u*mod+v*4+6*x*y)*j/loops
          ctx.lineTo(xx+yy*.18,y0+yy-xx*.22+loft)
        }
        ctx.closePath()
        ctx.stroke()
      }
      for(let i=0;i<240;i++){
        const a=i*2.399963,r=30+(i*177%317)
        const x=Math.cos(a)*r,y=Math.sin(a)*r*.5-x*.21
        ctx.globalAlpha=.1+(.5+.5*Math.sin(t*1.6+i))*.7
        ctx.fillStyle=i%4?'#9fc3ff':'#d9eaff'
        ctx.fillRect(x,y-19+Math.sin(i*6+t*.4)*13,i%7?1:2,i%7?1:2)
      }
      ctx.globalAlpha=1
    }
    function tick(now:number){
      if(!visible||document.hidden||reduce.matches)return
      if(now-last>=55){
        t+=Math.min(90,now-last)*.00051
        draw()
        last=now
      }
      frame=requestAnimationFrame(tick)
    }
    function start(){
      cancelAnimationFrame(frame)
      if(!visible||document.hidden)return
      draw()
      if(!reduce.matches)frame=requestAnimationFrame(tick)
    }
    const observer=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;start()})
    const scale=Math.min(devicePixelRatio||1,2)
    canvas.width=700*scale
    canvas.height=450*scale
    ctx.setTransform(scale,0,0,scale,350*scale,220*scale)
    observer.observe(canvas)
    reduce.addEventListener('change',start)
    document.addEventListener('visibilitychange',start)
    start()
    return ()=>{cancelAnimationFrame(frame);observer.disconnect();reduce.removeEventListener('change',start);document.removeEventListener('visibilitychange',start)}
  },[])
  return <div className="pool-water" aria-hidden>
    <canvas ref={host}/><span><PoolMark size={50}/></span>
  </div>
}
