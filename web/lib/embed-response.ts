import directory from '@/generated/community.json'
import { participation } from '@/lib/community'
import { embed } from '@/lib/embed'
import { getProjectData } from '@/lib/project-data'

const verified = participation(directory)

export function renderEmbed(format:'card'|'badge',request:Request) {
  return embed(format,new URL(request.url),verified,getProjectData)
}
