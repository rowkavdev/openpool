import { handlers,config } from '@/auth'
import { NextRequest,NextResponse } from 'next/server'

export const runtime='nodejs'
async function handle(req:NextRequest) {
  if(!config)return NextResponse.json({error:'GitHub sign-in is unavailable on this host.'},{status:503})
  const origin=req.headers.get('origin')
  if(req.headers.get('host')!==new URL(config.origin).host ||
    (req.method==='POST' && origin!==config.origin)) return new Response(null,{status:403})
  const result=await handlers[req.method==='POST'?'POST':'GET'](req)
  result.headers.set('Cache-Control','no-store')
  return result
}
export {handle as GET,handle as POST}
