// Node preload for a single isolated test process. The application never imports this file.
import { randomUUID } from 'node:crypto'
if(process.env.OPENPOOL_FIXTURE!=='local-only'||process.env.AUTH_URL!=='http://127.0.0.1:48761'||process.env.AUTH_GITHUB_ID!=='test-openpool')
  throw Error('Wrong environment for test fixture')
const original=globalThis.fetch
const sampleToken=randomUUID()
globalThis.fetch=async(input,init)=>{
  const request=new Request(input,init)
  const url=new URL(request.url)
  if(url.origin===process.env.AUTH_URL)return original(input,init)
  if(url.href==='https://github.com/login/oauth/access_token'&&request.method==='POST'){
    const body=new URLSearchParams(await request.text())
    if(!body.get('code_verifier')||body.get('code')!=='fixture-code'||body.get('redirect_uri')!==process.env.AUTH_URL+'/api/auth/callback/github')
      return Response.json({error:'invalid_grant'},{status:400})
    return Response.json({access_token:sampleToken,token_type:'Bearer',scope:''})
  }
  if(url.href==='https://api.github.com/user'&&request.method==='GET'&&request.headers.get('authorization')?.toLowerCase()==='bearer '+sampleToken){
    return Response.json({id:123,login:'sample-maintainer',email:'excluded@example.org'})
  }
  throw Error('Unexpected upstream request during local sign-in test')
}
