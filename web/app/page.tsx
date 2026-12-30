import { ProjectBoard } from '@/components/project-board'
import { getProjectData } from '@/lib/project-data'
import { getWorkFeed } from '@/lib/work-feed'

export default async function Home(){
  const [data,feed]=await Promise.all([getProjectData(),getWorkFeed()])
  return <ProjectBoard data={data} feed={feed}/>
}
