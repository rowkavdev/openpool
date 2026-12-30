// Never derive OAuth callbacks from incoming headers.
export function readConfig(env: NodeJS.ProcessEnv) {
  if (!env.AUTH_GITHUB_ID?.trim() || !env.AUTH_GITHUB_SECRET?.trim() || (env.AUTH_SECRET?.length ?? 0)<32 || !env.AUTH_URL) return null
  try {
    const u=new URL(env.AUTH_URL)
    if ((u.protocol!=='https:' && !(u.protocol==='http:' && ['localhost','127.0.0.1'].includes(u.hostname))) ||
         u.username || u.password || u.search || u.hash || u.pathname!=='/') return null
    return {origin:u.origin,id:env.AUTH_GITHUB_ID,clientSecret:env.AUTH_GITHUB_SECRET}
  } catch {return null}
}
export function safeReturn(input:string,origin:string) {
  try {
    const url=new URL(input,origin)
    if(url.origin===origin && /^\/(?:account|docs|projects|demo|explore|find|join|history|run|codex|setup|cards(?:\/invite)?|try|check|plan|local|community|issues)?\/?$/.test(url.pathname) && !url.pathname.startsWith('//'))
      return origin+url.pathname
  } catch {}
  return origin+'/'
}
