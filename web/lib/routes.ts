export const projectUrl = 'https://github.com/rowkavdev/openpool'
export const publicOrigin = 'https://openpool-cyan.vercel.app'
export const paths = ['cards','cards/invite','check','codex','explore','find','history','join','local','plan','run','setup','try'] as const
export type Tool = (typeof paths)[number]
export const labels: Record<Tool,string> = {
  cards: 'Invitation cards', 'cards/invite': 'README badge', check: 'Repository check', codex: 'Codex allowance',
  explore: 'Project discovery', find: 'Directory', history: 'Activity', join: 'For maintainers',
  local: 'Local folder', plan: 'Issue planner', run: 'Patch review', setup: 'Project setup', try: 'Selection simulator'
}
export function isTool(key: string): key is Tool { return paths.some(p=>p===key) }
