import { NextRequest,NextResponse } from 'next/server'

export function proxy(req:NextRequest){
  const path=req.nextUrl.pathname.replace(/\/?$/,'/')
  const dev=process.env.NODE_ENV==='development'
  const nonce=Buffer.from(crypto.randomUUID()).toString('base64')
  const reads=['/check/','/join/','/issues/','/community/','/run/','/cards/invite/','/explore/','/projects/','/account/'].includes(path)
  const csp=[
    "default-src 'none'",
    "script-src 'self' 'nonce-"+nonce+"' 'strict-dynamic'"+(dev?" 'unsafe-eval'":""),
    "style-src 'self' 'unsafe-inline'", "font-src 'self'", "img-src 'self' data: blob:",
    "connect-src 'self'"+(reads?" https://api.github.com":"")+(dev?" ws://127.0.0.1:* ws://localhost:*":""),
    "base-uri 'none'","frame-ancestors 'none'","object-src 'none'","form-action 'self' https://github.com","worker-src 'none'"
  ].join('; ')
  const incoming=new Headers(req.headers)
  incoming.set('x-nonce',nonce)
  incoming.set('Content-Security-Policy',csp)
  const res=NextResponse.next({request:{headers:incoming}})
  res.headers.set('Content-Security-Policy',csp)
  res.headers.set('Cache-Control','private, no-store')
  return res
}
export const config={matcher:['/((?!_next/static|_next/image|embed/|logic/|favicon.ico|icon.svg|openpool.svg|social.png|LICENSE.txt|robots.txt).*)']}
