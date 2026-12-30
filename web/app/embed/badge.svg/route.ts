import { renderEmbed } from '@/lib/embed-response'

export function GET(request:Request) {
  return renderEmbed('badge',request)
}
