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
import './directory.css'
import { getProjectData } from '@/lib/project-data'

export const metadata: Metadata={
  title:{default:'OpenPool · Open source issues for your spare Codex allowance',template:'%s · OpenPool'},
  description:'Browse open source projects, find issues selected by maintainers and use spare Codex allowance to prepare a patch.',
  referrer:'no-referrer',
  robots:{index:process.env.VERCEL_ENV==='production',follow:true},
}
export default async function Layout({children}:{children:React.ReactNode}){
  const h=await headers()
  const available=!!config && new URL(config.origin).host===h.get('host')
  const [session,feed]=await Promise.all([available?auth():null,getProjectData()])
  return <html lang="en" className={GeistSans.variable+' '+GeistMono.variable+' dark'}>
    <body><Surface>
      <Navigation stars={feed.openpoolStars} name={session?.user?.name??undefined} available={available}/>
      <div id="op-main" tabIndex={-1}>{children}</div>
      <Footer/>
    </Surface></body>
  </html>
}
