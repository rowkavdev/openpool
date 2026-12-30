import assert from 'node:assert/strict'
import {test} from 'node:test'
import {participation,filterProjects,formatDate,formatNumber,profileJSON,profileTask,issueSearchURL,readIssueCounts} from '../lib/community.ts'

const asOf='2026-01-26T12:00:00Z'
const row=(repo,issues,ownerType='User',verifiedAt=asOf)=>({repo,issues,ownerType,verifiedAt})
const dataset={asOf,scope:'Tests',profiles:1,history:[],projects:[
  row('ACME/One',10,'Organization','2026-01-25'),
  row('Acme/One',2,'Organization'),
  row('ACME/Two',3,'Organization'),
  row('Jordan/Project',0)
]}

test('counts project owners once and keeps contributor consent independent',()=>{
  const result=participation(dataset)
  assert.equal(result.total,3)
  assert.equal(result.owners,2)
  assert.equal(result.organisations,1)
  assert.equal(result.profiles,1)
  assert.equal(result.issues,5)
  assert.equal(participation({...dataset,profiles:0}).profiles,0)
  assert.equal(participation({...dataset,profiles:null}).profiles,null)
})

test('partial and pending data remain unknown, confirmed zeros stay visible',()=>{
  const pending=participation({...dataset,asOf:''})
  for(const key of ['total','profiles','issues','owners']) assert.equal(pending[key],null)
  const partial=participation({...dataset,projects:[...dataset.projects,row('Other/Repo',null)]})
  assert.equal(partial.issues,null)
  assert.equal(partial.known,5)
  assert.equal(formatNumber(partial.issues),'—')
  assert.equal(formatNumber(participation({...dataset,projects:[]}).issues),'0')
})

test('filter by repository and confirmed eligible issues, largest queue first',()=>{
  const {projects}=participation({...dataset,projects:[...dataset.projects,row('Acme/Unknown',null)]})
  assert.deepEqual(filterProjects(projects,' ACME/ ',true).map(p=>p.repo),['ACME/Two','Acme/One'])
  assert.deepEqual(filterProjects(projects,'PROJ',false).map(p=>p.repo),['Jordan/Project'])
  assert.equal(filterProjects(projects,'Missing',false).length,0)
  assert.equal(filterProjects(projects,'',true).length,2)
})

test('malformed records cannot create links or invent counts',()=>{
  const result=participation({...dataset,projects:[
    row('Name/..',1),row('https://example.test',1),row('User/one#x',1),row('A/B',1,'Bot'),
    row('Bad/Date',1,'User','garbage'),row('C/D',-4),row('E/F',1.5)
  ]})
  assert.equal(result.total,2)
  assert.equal(result.known,0)
  assert.equal(result.issues,null)
})

test('shows dated snapshots in descending UTC order without extrapolation',()=>{
  const first={date:'2026-01-01',projects:1,issues:null,profiles:null}
  const last={date:asOf,projects:4,issues:2,profiles:1}
  const {history}=participation({...dataset,history:[first,{...first,date:'invalid'},last]})
  assert.deepEqual(history,[last,first])
  assert.equal(formatDate('2026-01-26T23:59:00-01:00'),'27 Jan 2026')
})

test('profile opt-in is an isolated, reviewable file',()=>{
  assert.equal(profileJSON,'{"openpool":1,"profile":true}')
  assert.ok(profileTask.split('\n').includes(profileJSON))
  assert.match(profileTask,/\.github\/openpool\.json/)
  assert.match(profileTask,/Show the diff/)
  assert.match(profileTask,/Do not .*commit, push/)
})

const projects=participation(dataset).projects
const issue=(number,overrides={})=>({
  repository_url:'https://api.github.com/repos/JORDAN/Project',number,state:'open',locked:false,
  assignee:null,assignees:[],labels:[{name:'openpool'}],...overrides
})
const page=items=>({total_count:items.length,incomplete_results:false,items})

test('single public search includes exactly the verified owners',()=>{
  const url=new URL(issueSearchURL(projects))
  assert.equal(url.origin+url.pathname,'https://api.github.com/search/issues')
  assert.equal(url.searchParams.get('q'),'is:public is:issue is:open no:assignee label:openpool org:acme user:jordan')
  assert.equal(url.searchParams.get('per_page'),'100')
  assert.equal(issueSearchURL([]),null)
  assert.equal(issueSearchURL([row('owner user:someone/project',0)]),null)
  assert.equal(issueSearchURL(Array.from({length:30},(_,i)=>row('owner'+i+'/repo',0))),null)
})

test('refresh updates eligibility and order, preserving prior snapshot',()=>{
  const result=readIssueCounts(projects,page([
    issue(1),issue(2),issue(3,{locked:true}),issue(4,{state:'closed'}),
    issue(5,{pull_request:{}}),issue(6,{assignee:{}}),issue(7,{assignees:[{}]}),
    issue(8,{labels:[{name:'openpool:accepted'}]}),issue(9,{repository_url:'https://api.github.com/repos/Jordan/not-listed'})
  ]))
  assert.equal(result.issues,2)
  assert.deepEqual(result.projects.map(row=>row.issues),[2,0,0])
  assert.deepEqual(filterProjects(result.projects,'',true).map(row=>row.repo),['Jordan/Project'])
  assert.deepEqual(projects.map(row=>row.issues),[3,2,0])
  assert.equal(readIssueCounts(projects,page([])).issues,0)
})

test('partial, malformed and repeated results cannot clear previous counts',()=>{
  for(const data of [
    null,{}, {...page([]),incomplete_results:true},{...page([]),total_count:101},page([issue(1),issue(1)]),
    page([issue(1,{locked:null})]),page([issue(1,{labels:[null]})]),page([issue(1,{repository_url:'https://example.com/repos/Jordan/Project'})]),
    page(Array.from({length:101},(_,i)=>issue(i+1)))
  ])assert.equal(readIssueCounts(projects,data),null)
  assert.deepEqual(projects.map(row=>row.issues),[3,2,0])
})
