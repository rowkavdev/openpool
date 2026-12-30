// Build an original, screen-printed wave field from a height map.
// Optional offline renderer. Run with Node and sharp from the web directory.
import {createRequire} from 'node:module'
import path from 'node:path'
const require=createRequire(import.meta.url)
const sharp=createRequire(require.resolve('next/package.json'))('sharp')
const S=2,W=1600*S,H=640*S
const {abs,min,max,round,floor,sin,exp}=Math
let seed=41533
function rand(){return ((seed=Math.imul(1664525,seed)+1013904223|0)>>>0)/4294967296}
const perm=Float32Array.from({length:512*512},()=>2*rand()-1)
const sm=x=>x*x*(3-2*x)
const clip=x=>max(0,min(1,x))
const smooth=(a,b,x)=>sm(clip((x-a)/(b-a)))
function noise(x,y){
  const i=floor(x),j=floor(y),u=sm(x-i),v=sm(y-j),p=i&511,q=(i+1)&511,r=(j&511)<<9,t=((j+1)&511)<<9
  return (perm[p+r]*(1-u)+perm[q+r]*u)*(1-v)+(perm[p+t]*(1-u)+perm[q+t]*u)*v
}
function fbm(x,y,k){
  let a=.55,v=0
  while(k--){
    v+=a*noise(x,y);a*=.49
    const t=x*1.93+y*.76;y=y*1.94-x*.76;x=t
  }
  return v
}
const raw=Buffer.alloc(W*H*3),light=new Float32Array(W*H)
const bump=(p,c,r)=>exp(-(((p-c)/r)**2))
function set(x,y,l){
 const i=x+y*W
 if(i>=0&&i<W*H)light[i]+=l
}
for(let y=0;y<H;y++){
 for(let i=0;i<W;i++){
   const x=2*i/W-1,h=y/S
   const surface=392-90*x*x
   const horizon=(.20*bump(h,surface,116)+.20*bump(h,surface,43)+.26*bump(h,surface-17,18))*bump(x,0,.54)
   const sky=(horizon+.072*bump(h,342,164))*smooth(-30,155,h)
   const texture=fbm(x*3.5+20,h*.014,5)
   light[i+y*W]=max(0,sky*(1+.38*texture))
 }
}
const prev=Float32Array.from({length:W},()=>800)
const rows=375
for(let row=0;row<rows;row++){
  const z=row/(rows-1)
  let last=0,prior=0
  const depth=375+360*z**1.65
  for(let i=0;i<W;i++){
    const x=i*2/W-1,d=abs(x)
    const ridge=smooth(.02,.87,d+.035*sin(9*z+2*x))
    const u=x*3.9+z*1.6
    const v=z*5.4+.53*sin(3*x+z*1.3)-d*.8
    const rough=fbm(u*2.6,v*1.7,6)
    const stretch=fbm(u*.97,v,4)
    const r=v+.58*stretch+.13*rough
    const curl=sin(5.9*r+.95*sin(8*x+r))
    const fine=sin(12*r+3.1*rough+2.9*x)
    const outcrop=39*stretch+31*rough+34*curl+14*fine
    const level=depth-212*ridge*(.38+.62*sin(1.25+z*3))+(outcrop+12*sin(u*3-v*5))*(.095+1.04*ridge)
    const y=level+(rand()-.5)*.74
    if(i===0){last=level;prior=level}
    const slope=(level-prior)*S*.5
    const growth=prev[i]-level
    const roll=clip(.46+.26*slope*(x>0?-1:1)+.21*rough-.07*growth)
    const near=.34+.66*smooth(0,.25,z)
    const lit=(.10+.51*roll**2+.42*bump(slope,x>0?-.85:.85,.4))*(.7+.3*sin(r*3+x))+.06
    const rim=max(0,level<prev[i]?1:1-growth*-.28)
    const val=(lit+.48*rim)*near*(.53+1.04*ridge)*(.30+1.31*rand())
    const py=round(S*y)
    const start=max(0,py),end=min(H,round(S*(prev[i]+1)))
    for(let j=start;j<end;j++)light[i+j*W]=.003+.014*roll+(1-near)*.094
    if(y>0&&py<H){
      const n=max(1,Math.ceil(abs(y-last)*S)),t=clip(3.2/n)
      for(let k=0;k<n;k++){
        const e=(y+(last-y)*k/n)*S,j=floor(e),frac=e-j
        const a=t*val*min(1,S*.44)
        set(i,j,a*(1-frac));set(i,j+1,a*frac)
      }
    }
    prev[i]=level
    prior=last;last=level
  }
}
for(let i=0;i<3300;i++){
  const x=floor(rand()*W),y=floor(rand()*H*.73),p=rand()**4
  if(light[x+y*W]>.32)continue
  if(y<285*S) set(x,y,p*.76*S)
}
for(let i=0;i<W;i++)for(let y=0;y<H;y++){
  const ix=i+y*W,x=i/W*2-1,h=y/S
  const l=light[ix]+.137*bump(h,371-94*x*x,24)*bump(x,0,.34)+.14*bump(h,381-77*x*x,45)*bump(x,0,.54)
  const b=smooth(637,474,h)
  const m=max(0,l*b+(.008+.054*min(l,.38))*(rand()-.5))
  const r=clip(m*.68+m*m*.31),g=clip(m*.90+m*m*.22),bl=clip(m*1.42+m*m*.18)
  raw[ix*3]=min(255,round(7+248*r))
  raw[ix*3+1]=min(255,round(8+247*g))
  raw[ix*3+2]=min(255,round(11+244*bl))
}
const f=sharp(raw,{raw:{width:W,height:H,channels:3}})
for(const width of [960,1680,2560]){
  const file=path.resolve('public','ridge-'+width+'.webp')
  const info=await f.clone().resize(width).webp({quality:84,effort:5}).toFile(file)
  console.log(info.width,info.height,info.size)
}
