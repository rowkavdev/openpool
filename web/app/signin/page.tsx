import { AccountMark,LoginContent } from '@/components/navigation'
import { config } from '@/auth'
import { headers } from 'next/headers'
export const metadata={title:'Sign in',robots:{index:false,follow:false}}
export default async function Signin({searchParams}:{searchParams:Promise<{error?:string}>}){
  const [params,h]=await Promise.all([searchParams,headers()])
  return <main className="auth-page"><div>
    <AccountMark/><h1>Sign in to OpenPool</h1>
    {params.error?<p role="alert">GitHub sign-in didn’t finish. Try again or continue as a guest.</p>:<p>Find your own public repositories and invite help.</p>}
    <LoginContent available={!!config&&new URL(config.origin).host===h.get('host')}/>
  </div></main>
}
