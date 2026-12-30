import { redirect } from 'next/navigation'
import { auth,config } from '@/auth'
import { MyProjects } from '@/components/my-projects'
export const metadata={title:'My projects',robots:{index:false,follow:false}}
export default async function Account(){
  const session=config ? await auth():null
  if(!session?.user?.name)redirect('/signin')
  return <MyProjects login={session.user.name}/>
}
