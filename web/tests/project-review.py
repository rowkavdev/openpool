"""Exercise the full private browser flow. All requests to GitHub are intercepted locally."""
from pathlib import Path as P
from urllib.parse import urlsplit
import base64, json, hashlib, time, sys
from playwright.sync_api import sync_playwright, expect

here=P(__file__).resolve().parent
owner=dict(login='example',type='Organization',id=951)
repos=[dict(name=name,owner=owner,id=91+i,full_name='example/'+name,visibility='public',
 private=False,archived=False,disabled=False,fork=False,mirror_url=None,has_issues=True,
 default_branch='main',topics=['openpool']) for i,name in enumerate(['guide','rain','note'])]
label='openpool: readme'
def make_file(path,raw):
 data=raw.encode('utf8')
 sha=hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()
 return dict(path=path,mode='100644',type='blob',sha=sha,size=len(data)),dict(sha=sha,size=len(data),encoding='base64',content=base64.b64encode(data).decode())
def respond(u,step,phase,case):
 if u.path=='/search/repositories':
  assert phase=='discover' and step==1
  return dict(items=repos,total_count=3,incomplete_results=False)
 prefix,kind,who,project,*parts=u.path.split('/')
 assert (prefix,kind,who)==('','repos','example')
 row=next(i for i in repos if i['name']==project)
 suffix='/'.join(parts)
 repo='https://api.github.com/repos/'+row['full_name']
 review=phase=='review'
 fault=case if review else ''
 first=project=='guide'
 if phase!='discover':assert project!='rain'
 if review:assert project=='note'
 head=('d' if fault in ['new-head','withdrawn'] else 'a' if first else 'e')*40
 root='b'*40
 github='c'*40
 rule=dict(openpool=1,enabled=project!='rain' and fault!='withdrawn',labels=[label])
 if case=='lost-before-pick' and phase=='compare' and project=='note':rule['enabled']=False
 config,configblob=make_file('.github/openpool.json',json.dumps(rule,separators=(',',':')))
 raw='# Example\n\n[Get started](Guide.md)\n'+('\n[Export](export)\n' if first else '')
 readme,mdblob=make_file('README.md',raw)
 issue=dict(id=500 if first else 600,number=42 if first else 7,state='open',locked=False,assignee=None,
   assignees=[],labels=[dict(name=label,id=801)],updated_at='2026-11-20T01:00:00Z',created_at='2026-10-20T01:00:00Z',
   repository_url=repo,title='Not part of a repair',body='SYNTHETIC_ISSUE_TEXT_MUST_NEVER_BE_USED')
 issue['url']=repo+'/issues/'+str(issue['number'])
 if fault=='new-issue-id':issue['id']+=20
 if fault=='lost-label':issue['labels']=[]
 if fault=='updated':issue['updated_at']='2026-11-23T01:00:00Z'
 if fault=='assigned':issue['assignees']=[dict(login='someone')]
 if not suffix:
  if fault=='new-owner':return {**row,'owner':{**row['owner'],'id':1112}}
  if fault=='new-project-id':return {**row,'id':1102}
  if fault=='disabled-issues':return {**row,'has_issues':False}
  return row
 if suffix=='git/ref/heads/main':
  if fault=='late-head' and step==9:head='9'*40
  return dict(ref='refs/heads/main',object={'type':'commit','sha':head})
 if suffix=='git/commits/'+head:return dict(sha=head,tree=dict(sha=root))
 if suffix=='git/trees/'+root:
  files=[dict(path='.github',mode='040000',type='tree',sha=github)]
  if phase!='discover':
   assert u.query=='recursive=1'
   files.extend([config,readme,make_file('guide.md','Guide')[0]])
   if first:files.append(make_file('export.md','Export')[0])
  return dict(sha=root,truncated=False,tree=files)
 if suffix=='git/trees/'+github:return dict(sha=github,truncated=False,tree=[{**config,'path':'openpool.json'}])
 if suffix=='git/blobs/'+config['sha']:return configblob
 if suffix=='git/blobs/'+readme['sha']:return mdblob
 if suffix=='issues':
  assert u.query=='state=open&labels=openpool%3A%20readme&sort=created&direction=asc&per_page=30'
  return [issue]
 if suffix=='issues/'+str(issue['number']):
  if fault=='late-assignee':issue['assignees']=[dict(login='someone')]
  return issue
 raise AssertionError(suffix)
cases={'unchanged':('exported',10),'withdrawn':('disabled',5),'assigned':('issue',6),
 'lost-label':('issue',6),'new-owner':('changed',10),'new-project-id':('changed',10),
 'new-issue-id':('changed',10),'updated':('changed',10),'new-head':('changed',10),
 'late-head':('changed',9),'late-assignee':('changed',8),'disabled-issues':('ineligible',1),
 'limited':('limited',1),'lost-before-pick':('skipped',0)}
def test(b,local,case):
 pg=b.new_page(viewport={'width':390 if case!='unchanged' else 1200,'height':860},service_workers='block')
 pg.set_default_timeout(9500)
 problems=[];hits=[];steps={'discover':0,'compare':0,'review':0}
 phase='discover'
 def intercept(route):
  request=route.request
  u=urlsplit(request.url)
  if request.url.startswith(local) and request.method=='GET':return route.continue_()
  if u.scheme in ['blob','data']:return route.continue_()
  if u.scheme!='https' or u.netloc!='api.github.com' or request.method!='GET' or {'cookie','authorization','referer'} & set(request.all_headers()):
   problems.append('unexpected request');return route.abort()
  hits.append(u.path);steps[phase]+=1
  try:reply=respond(u,steps[phase],phase,case)
  except Exception as err:
   problems.append(repr(err));return route.abort()
  status=429 if case=='limited' and phase=='review' else 200
  headers={'content-type':'application/json','access-control-allow-origin':'*',
   'access-control-expose-headers':'x-ratelimit-remaining, x-ratelimit-reset',
   'x-ratelimit-remaining':str(60-len(hits)),'x-ratelimit-reset':str(int(time.time())+800)}
  route.fulfill(status=status,headers=headers,body=json.dumps(reply))
 pg.route('**/*',intercept)
 pg.on('pageerror',lambda e:problems.append(str(e)))
 def failed(r):
  # The reader cancels an unread body on a rate-limit response.
  if (phase=='review' and case=='limited' and r.url=='https://api.github.com/repos/example/note'
      and r.failure=='net::ERR_ABORTED' and steps['review']==1):return
  problems.append((r.url,r.failure))
 pg.on('requestfailed',failed)
 def download(button):
  with pg.expect_download() as event:l(button).click()
  data=event.value.path().read_bytes()
  assert b'SYNTHETIC_ISSUE_TEXT_MUST_NEVER_BE_USED' not in data
  return data
 try:
  l=pg.locator
  pg.goto(local+'explore/index.html')
  l('#search').click()
  expect(l('.take input')).to_have_count(2)
  l('.take input').first.check()
  l('.take input').last.check()
  l('#review-projects').click()
  expect(l('#projects')).to_have_value('example/guide\nexample/note')
  assert steps['discover']==25 and not l('#accept-list').is_checked()
  l('#choose').click()
  expect(l('#list-error')).to_contain_text('confirmation')
  assert steps['discover']==25
  phase='compare'
  l('#accept-list').check()
  l('#order').select_option('smallest-first')
  l('#choose').click()
  winner='example/guide#42' if case=='lost-before-pick' else 'example/note#7'
  expect(l('#chosen')).to_have_text(winner)
  comparison=json.loads(download('#save-list'))
  assert comparison['selected']==winner and not comparison['sample']
  assert comparison['requests']==steps['compare']==(15 if case=='lost-before-pick' else 20)
  code,total=cases[case]
  record=None
  patch=None
  if case=='lost-before-pick':
   assert comparison['checks'][1]['code']=='disabled'
  else:
   phase='review'
   l('#review-pick').click()
   if case=='unchanged':
    expect(l('#result')).to_have_text('One fix ready.')
    patch=download('#patch')
    assert b'+[Get started](guide.md)' in patch and b'-[Get started](Guide.md)' in patch
    assert b'export.md' not in patch
   else:
    expect(l('#download')).to_be_visible()
    assert not l('#patch').is_visible() and not l('#on-github').is_visible()
   record=json.loads(download('#download'))
   assert record['status']==('exported' if case=='unchanged' else 'stopped')
   assert not record['sample'] and (record['code'] or record['status'])==code,record
   assert record['permissions']['providerTokens']==record['permissions']['repositoryWrites']==record['permissions']['commands']==0
   assert len(record['events'])==total
  assert steps['review']==total and not problems,problems
  assert 'SYNTHETIC_ISSUE_TEXT_MUST_NEVER_BE_USED' not in l('body').inner_text()
  assert pg.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
  return dict(scenario=case,outcome=code,intercepted=steps,
   pick=comparison['selected'],checkResults=[c['code'] or c['status'] for c in comparison['checks']],
   receipt=None if record is None else dict(state=record['status'],code=record['code'],
    checks=[e['stage'] for e in record['events']],providerTokens=record['permissions']['providerTokens'],
    writes=record['permissions']['repositoryWrites'],commands=record['permissions']['commands']),
   patch=patch.decode('utf8') if patch else None)
 except Exception:
  print(case,steps,problems,pg.locator('body').inner_text()[-810:]);raise
 finally:pg.close()

if __name__=='__main__':
 channel=sys.argv[1] if len(sys.argv)>1 else 'chrome'
 assert channel in ('chrome','msedge')
 local='http://127.0.0.1:48760/'
 with sync_playwright() as api:
  b=api.chromium.launch(channel=channel,headless=True,args=['--disable-background-networking','--disable-gpu'])
  output={'source':'Simulated GitHub replies, real browser exports','channel':channel,'version':b.version,'results':[]}
  for case in cases:
   row=test(b,local,case)
   print(case,row['outcome'],flush=True);output['results'].append(row)
  b.close()
  if '--record' in sys.argv:
   (here/('proof-'+channel+'.json')).write_text(json.dumps(output,indent=2)+'\n',encoding='utf8')
  print(len(cases),'checks passed, intercepted',sum(sum(r['intercepted'].values()) for r in output['results']),'GitHub reads')
