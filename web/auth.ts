import NextAuth from 'next-auth'
import GitHub from 'next-auth/providers/github'
import { readConfig, safeReturn } from '@/lib/config'

export const config = readConfig(process.env)
const github = GitHub({
  clientId:config?.id || '',clientSecret:config?.clientSecret || '',
  checks:['pkce','state'],
  authorization:{params:{scope:''}},
  userinfo:{
    url:'https://api.github.com/user',
    async request({tokens}:{tokens:{access_token?:string}}){
      if (!tokens.access_token) throw new Error('No GitHub access token')
      const response = await fetch('https://api.github.com/user',{
        headers:{Authorization:'Bearer '+tokens.access_token,Accept:'application/vnd.github+json','User-Agent':'OpenPool-Web'},
        cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)
      })
      if(!response.ok)throw new Error('GitHub did not return a public profile')
      const {id,login}=await response.json()
      if(!Number.isSafeInteger(id)||id<=0||typeof login!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$/.test(login)) throw new Error('Invalid GitHub identity')
      return {id,login}
    }
  },
  profile(profile){return {id:String(profile.id),name:profile.login,email:null,image:null}},
})
export const {auth,handlers}=NextAuth({
  trustHost:true,
  secret:process.env.AUTH_SECRET,
  providers:config?[github]:[],
  pages:{signIn:'/signin',error:'/signin'},
  session:{strategy:'jwt',maxAge:8*60*60},
  callbacks:{
    async redirect({url,baseUrl}) {return safeReturn(url,config?.origin || baseUrl)},
    async jwt({token,user}){return {sub:token.sub,name:user?.name ?? token.name}},
    async session({session,token}){return {...session,user:{...session.user,name:token.name??null,email:null,image:null}}}
  },
  // Keep OAuth query strings and access tokens out of application logs.
  logger:{error(error){console.error('OpenPool sign-in did not complete.',error.name)}}
})
