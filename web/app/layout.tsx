import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { GeistSans } from 'geist/font/sans'
import { GeistMono } from 'geist/font/mono'
import { Navigation } from '@/components/navigation'
import { Footer } from '@/components/brand'
import { Surface } from '@/components/controls'
import { auth, config } from '@/auth'
import '@radix-ui/themes/tokens/base.css'
import '@radix-ui/themes/tokens/colors/slate.css'
import '@radix-ui/themes/tokens/colors/mint.css'
import './base.css'
import './landing.css'
import './workbench.css'
import './setup.css'

export const metadata: Metadata={
  title:{default:'OpenPool · Open source before your Codex reset',template:'%s · OpenPool'},
  description:'Put your remaining Codex allowance toward an open-source issue. Choose a project, keep a reserve and review every change.',
  referrer:'no-referrer',
  robots:{index:process.env.VERCEL_ENV==='production',follow:true},
}
export default async function Layout({children}:{children:React.ReactNode}){
  const h=await headers()
  const available=!!config && new URL(config.origin).host===h.get('host')
  const session=available ? await auth():null
  return <html lang="en" className={GeistSans.variable+' '+GeistMono.variable+' dark'}>
    <body><Surface>
      <Navigation name={session?.user?.name??undefined} available={available}/>
      <div id="op-main" tabIndex={-1}>{children}</div>
      <Footer/>
    </Surface></body>
  </html>
}
