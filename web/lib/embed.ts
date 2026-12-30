// A deliberately narrow boundary between project data and public README images.
// Only counts, a checked date and a canonical directory name may appear in an SVG.
type Format = 'card' | 'badge'
type Directory = {ready:boolean; profiles:number|null; projects:ReadonlyArray<{repo:string}>}
type Source = {asOf:string; projects:ReadonlyArray<{repo:string; stars:number; issues:number|null}>}
type Summary = {
  date:string; projects:number; profiles:number|null; issues:number|null
  project?:{repo:string; stars:number|null}
}

const palettes = {
  dark: {bg:'#0d1117',edge:'#30363d',ink:'#f0f6fc',muted:'#acb9c9',accent:'#accaff',tint:'#192944'},
  light:{bg:'#ffffff',edge:'#d1d9e0',ink:'#172232',muted:'#4d5a70',accent:'#13499f',tint:'#e9f1ff'},
}
type Colors = typeof palettes.dark
const count = (n:number|null)=>Number.isSafeInteger(n) && n!==null && n>=0 ? n : null
const compact = new Intl.NumberFormat('en-US',{notation:'compact',maximumFractionDigits:1})
const number = (n:number|null)=>n===null?'—':n>=10000?compact.format(n):n.toLocaleString('en-US')
const date = new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'})
const shortened = (s:string,limit:number)=>s.length>limit?s.slice(0,limit-5)+'…'+s.slice(-4):s
const valid = (slug:string)=>/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/[a-z0-9._-]{1,100}$/i.test(slug)
  && !/[^a-z0-9._/-]/i.test(slug) && !slug.split('/')[0].includes('--') && !/\/\.{1,2}$|\.git$/i.test(slug)
  && !/(?:^|\/)(?:sk-|gh[pousr]_|github_pat_|xoxb-)/i.test(slug)

function svg(width:number,height:number,title:string,content:string) {
  return '<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+
    '" viewBox="0 0 '+width+' '+height+'" role="img" aria-labelledby="title" font-family="Arial,Helvetica,sans-serif">'+
    '<title id="title">'+title+'</title>'+content+'</svg>'
}

function label(x:number,y:number,value:string,size:number,fill:string,weight=400,mono=false) {
  return '<text x="'+x+'" y="'+y+'" font-size="'+size+'" font-weight="'+weight+
    '" fill="'+fill+'"'+(mono?' font-family="Consolas,monospace"':'')+'>'+value+'</text>'
}

// Same geometry as PoolMark in components/brand.tsx. No external fonts or resources.
function mark(x:number,y:number,size:number,ink:string) {
  return '<g transform="translate('+x+' '+y+') scale('+(size/36).toFixed(5)+')">'+
    '<path d="M3 16.3a15 15 0 0 0 30 0M10.7 16.3a7.3 7.3 0 0 0 14.6 0" stroke="'+ink+
    '" stroke-width="4.1" stroke-linecap="round" fill="none"/><circle cx="18" cy="6.8" r="4.8" fill="'+ink+'"/></g>'
}

function title(s:Summary) {
  const exact=(n:number|null,unit:string)=>(n===null?'unknown':String(n))+' '+unit+(n===1?'':'s')
  return ['OpenPool',s.project?s.project.repo+' · '+exact(s.project.stars,'star'):exact(s.projects,'project'),
    exact(s.issues,'available issue'),...(!s.project?[exact(s.profiles,'contributor opt-in')]:[]),s.date+' UTC'].join(' · ')
}

function card(s:Summary,c:Colors) {
  const metric=(x:number,n:number|null,name:string)=>{
    const value=number(n)
    return label(x,101,value,value.length>5?21:29,c.ink,700)+label(x,125,name,14,c.muted)
  }
  let stats:string
  if(s.project) {
    const [owner,name]=s.project.repo.split('/')
    stats=label(22,99,shortened(name,25),name.length>18?12:16,c.ink,700,true)+
      label(22,124,shortened(owner,22),13,c.muted,400,true)+
      metric(234,s.project.stars,'Stars')+metric(338,s.issues,'Available issues')
  } else {
    stats=metric(22,s.projects,'Projects')+metric(151,s.issues,'Available issues')+metric(296,s.profiles,'Contributor opt-ins')
  }
  const lines=s.project?'M216 76v48M320 76v48':'M131 76v48M276 76v48'
  return svg(472,144,title(s),
    '<rect x=".5" y=".5" width="471" height="143" rx="15" fill="'+c.bg+'" stroke="'+c.edge+'"/>'+
    mark(21,17,26,c.accent)+label(55,37,'OpenPool',20,c.ink,700)+label(167,36,s.date,13,c.muted)+
    '<rect x="317" y="14" width="135" height="32" rx="9" fill="'+c.tint+'"/>'+
    label(332,35,s.project?'View issues':'View projects',13,c.accent,700)+
    '<path d="M426 35l9-9m-8 0h8v8" fill="none" stroke="'+c.accent+'" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.6"/>'+
    '<path d="M21 60h430'+lines+'" stroke="'+c.edge+'"/>'+stats)
}

function badge(s:Summary,c:Colors) {
  const issue=number(s.issues)+(s.issues===1?' issue':' issues')
  const pieces=s.project
    ? [shortened(s.project.repo,36),
       number(s.project.stars)+(s.project.stars===1?' star':' stars'),issue]
    : [s.projects+(s.projects===1?' project':' projects'),issue,number(s.profiles)+(s.profiles===1?' opt-in':' opt-ins')]
  let x=110,body=''
  for(const [i,part] of pieces.entries()) {
    if(i) {
      body+='<circle cx="'+(x+7)+'" cy="13" r="1.4" fill="'+c.muted+'"/>'
      x+=16
    }
    body+=label(x,17,part,12,c.ink,400,true)
    x+=Math.ceil(part.length*7.32)
  }
  const width=x+10
  return svg(width,26,title(s),
    '<rect x=".5" y=".5" width="'+(width-1)+'" height="25" rx="6" fill="'+c.bg+'" stroke="'+c.edge+'"/>'+
    '<path d="M98 1v24" stroke="'+c.edge+'"/>'+mark(8,5,16,c.accent)+label(29,17,'OpenPool',13,c.accent,700)+body)
}

function response(body:string,status=200) {
  return new Response(body,{status,headers:{
    'Content-Type':'image/svg+xml; charset=utf-8',
    'Content-Security-Policy':"default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; sandbox",
    'X-Content-Type-Options':'nosniff',
    'Referrer-Policy':'no-referrer',
    'Cross-Origin-Resource-Policy':'cross-origin',
    'Cache-Control':status===200?'public, max-age=60, s-maxage=300, must-revalidate':'no-store',
  }})
}

function unavailable(status:400|404|503) {
  const name={400:'Invalid options',404:'Project not listed',503:'Data unavailable'}[status]
  return response(svg(240,28,'OpenPool · '+name,
    '<rect width="240" height="28" rx="6" fill="#0d1117"/>'+mark(8,6,16,'#accaff')+
    label(30,19,'OpenPool · '+name,13,'#f0f6fc',700)),status)
}

export async function embed(format:Format,url:URL,directory:Directory,read:()=>Promise<Source>) {
  const params=url.searchParams
  if(url.search.length>512 || [...params.keys()].some(key=>(key!=='repo' && key!=='theme') || params.getAll(key).length!==1))
    return unavailable(400)
  const theme=params.get('theme')??'dark'
  const repo=params.get('repo')
  if((theme!=='light' && theme!=='dark') || (repo!==null && !valid(repo)))return unavailable(400)
  if(!directory.ready)return unavailable(503)
  const key=repo?.toLowerCase()
  const names=new Map(directory.projects.filter(row=>valid(row.repo)).map(row=>[row.repo.toLowerCase(),row.repo]))
  if(key && !names.has(key))return unavailable(404)
  try {
    const data=await read()
    const records=new Map(data.projects.filter(row=>names.has(row.repo.toLowerCase())).map(row=>[row.repo.toLowerCase(),row]))
    const project=key?records.get(key):undefined
    if(key && !project)return unavailable(404)
    const summary:Summary={
      date:date.format(new Date(data.asOf)),projects:records.size,profiles:count(directory.profiles),
      issues:project?count(project.issues):Array.from(records.values()).reduce<number|null>((sum,row)=>
        sum===null || count(row.issues)===null?null:count(sum+Number(row.issues)),0),
      project:key && project?{repo:names.get(key)!,stars:count(project.stars)}:undefined,
    }
    return response((format==='card'?card:badge)(summary,palettes[theme]))
  } catch {
    return unavailable(503)
  }
}
