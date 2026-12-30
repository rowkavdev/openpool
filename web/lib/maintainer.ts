// Keep the task fixed. No query, issue or repository text becomes instructions.
export const path = '.github/openpool.json'
export const label = 'openpool'
export const labelColor = '87ABFF'
export const labelDescription = 'Open to a reviewed contribution through OpenPool.'
export const rule = JSON.stringify({ openpool: 1, labels: [label] })
export const agentTask = `Set up OpenPool in the current repo. Verify the exact GitHub upstream, default branch and my permissions. Continue only for one active public non-fork project with Issues enabled. Stop if the target, paths or permissions are unclear, either path is a link, an existing policy differs or the label is already used for something else.
Create the GitHub label "${label}" if missing (color ${labelColor}, description "${labelDescription}"). Never change existing labels or tag issues.
If missing, add only ${path} with this JSON and a final newline:
${rule}
Follow branch rules. Publish only this file if authorized, using a pull request when required. Never include unrelated changes, force push, run repo scripts or install anything. Verify the label and default-branch file on GitHub. Report any pending review or blocker. Leave issue selection to me.`
export const setupPatch = [
  'diff --git a/' + path + ' b/' + path,
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/' + path,
  '@@ -0,0 +1 @@',
  '+' + rule, ''
].join('\n')

export function publicRepo(value: string) {
  const input = value.trim()
  if (input.length > 170 || /(?:^|\/)(sk-|gh[pousr]_|github_pat_|xoxb-)/i.test(input)) return ''
  const match = /^(?:https:\/\/github\.com\/)?([a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?)\/([a-z0-9._-]{1,100})\/?$/i.exec(input)
  if (!match || match[1].includes('--') || /^\.{1,2}$|\.git$/i.test(match[2])) return ''
  return (match[1] + '/' + match[2]).toLowerCase()
}

export type Check = {
  kind: string
  reason?: string
  title?: string
  slug?: string
  labels?: string[]
  issues?: boolean
  pin?: string
  branch?: string
  labelState?: 'ready'|'missing'|'review'|'unknown'
}

export function usesDefaultLabel(check: Check) {
  return check.kind==='active' && check.labels?.length===1 && check.labels[0]===label
}

// Only called by the explicit repository check. A policy by itself does not
// prove that the maintainer can use the GitHub label.
export async function checkLabel(slug: string, check: Check, signal: AbortSignal): Promise<Check> {
  if (!slug || publicRepo(slug)!==slug || check.slug!==slug || !check.pin || !check.issues || !usesDefaultLabel(check)) return check
  const url = 'https://api.github.com/repos/'+slug+'/labels/'+label
  try {
    const response = await fetch(url,{signal,credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer'})
    if (response.status===404) return {...check,labelState:'missing'}
    if (response.ok) {
      const data = await response.json()
      if (typeof data?.url === 'string' && data.url.toLowerCase()===url && data.name===label)
        return {...check,labelState:data.description===labelDescription?'ready':'review'}
    }
  } catch {
    // The caller handles cancellation and stale checks. Keep the known file.
  }
  return {...check,labelState:'unknown'}
}

// Existing files (including disabled and invalid ones) never get a new-file link.
// The verifier pins the default branch and rechecks the head after reading the tree.
export function editorLink(slug: string, check: Check) {
  const branch = check.branch
  if (!slug || slug !== publicRepo(slug) || check.slug !== slug || check.kind !== 'missing' ||
      !check.pin || !/^[a-f0-9]{40}$/.test(check.pin) || !check.issues ||
      !branch || branch === 'HEAD' || !/^[A-Za-z0-9_/-][A-Za-z0-9_./-]{0,149}$/.test(branch) ||
      branch.includes('..') || branch.endsWith('.') ||
      branch.split('/').some(s => !s || s.startsWith('.') || s.endsWith('.lock'))) return ''
  const query = new URLSearchParams({filename:path,value:rule+'\n'})
  return 'https://github.com/' + slug + '/new/' + branch + '?' + query
}
