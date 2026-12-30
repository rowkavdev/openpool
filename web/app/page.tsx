import { ProjectBoard } from '@/components/project-board'
import { getProjectData } from '@/lib/project-data'

export default async function Home(){
  return <ProjectBoard data={await getProjectData()}/>
}
