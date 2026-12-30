import { ProjectBoard } from '@/components/project-board'
import { getProjectData } from '@/lib/project-data'
import { getWorkFeed } from '@/lib/work-feed'

export const metadata = {title:'Participating projects'}

export default async function Browse(){
  const [data,feed]=await Promise.all([getProjectData(),getWorkFeed()])
  return <ProjectBoard data={data} feed={feed}/>
}
