"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const context = vm.createContext({window:{}}, {codeGeneration:{strings:false,wasm:false}});
function load(name) {
  vm.runInContext(fs.readFileSync(path.join(__dirname,"../website/run",name+".js"),"utf8"),context);
}
load("choose");
const {choose} = context.window.PoolChoose;
const row = (name,issue,edits,lines,day) => ({slug:"example/"+name,issue,head:"a".repeat(40),
  edits,skipped:0,lines,createdAt:"2024-01-0"+day+"T00:00:00Z"});
const rows = [
  row("first",11,2,2,4), row("first",2,2,2,5), row("old",7,3,2,1),
  row("short",5,1,1,2), row("long",6,4,4,3), row("links",8,7,2,6)
].map(Object.freeze);
const trusted = Object.freeze([...new Set(rows.map(x=>x.slug))]);
const id = r => r.slug+"#"+r.issue;
const pick = (data,options={}) => choose(data,{trusted,...options}).selected;
const invalid = (data,options={trusted}) => assert.throws(()=>choose(data,options),{name:"TypeError"});

test("all five strategies ignore arrival order and keep the input unchanged",()=>{
  assert(Object.isFrozen(context.window.PoolChoose));
  const expected = {"trusted-first":1,"oldest-first":2,"smallest-first":3,"biggest-first":4,"biggest-impact":5};
  function permute(rest,list=[]) {
    if (!rest.length) {
      Object.freeze(list);
      for (const [strategy,i] of Object.entries(expected)) assert.equal(pick(list,{strategy}),id(rows[i]));
    }
    rest.forEach((r,i)=>permute(rest.filter((_,j)=>i!==j),list.concat(r)));
  }
  permute(rows);
  const tie = [row("short",1,2,2,4),rows[0]];
  for (const strategy of Object.keys(expected)) assert.equal(pick(tie,{strategy}),id(rows[0]));
});

test("trust, attempts, empty results and exact override precede ranking",()=>{
  assert.equal(pick(rows),id(rows[1]));
  assert.equal(pick(rows,{trusted:[trusted[1],trusted[0]]}),id(rows[2]));
  assert.equal(pick(rows,{attempted:[id(rows[1])]}),id(rows[0]));
  assert.equal(pick(rows,{choice:id(rows[4])}),id(rows[4]));
  assert.equal(pick(rows,{trusted:[]}),null);
  assert.equal(pick(rows,{choice:id(rows[5]),trusted:[trusted[0]]}),null);
  assert.equal(pick(rows,{choice:id(rows[5]),attempted:[id(rows[5])]}),null);
  assert.equal(pick(rows,{choice:"example/absent#1"}),null);
  assert.equal(pick(rows,{attempted:rows.map(id)}),null);
  assert.equal(pick([]),null);
  assert.equal(pick([row("old",4,0,0,1)]),null);
  assert.equal(pick(rows,{trusted:[trusted[0]],strategy:"biggest-impact"}),id(rows[1]));
  invalid(rows,{});
});

test("no age or size guesses, malformed snapshots fail closed",()=>{
  const partial = {...rows[0],lines:null,createdAt:null};
  for(const strategy of ["oldest-first","smallest-first","biggest-first"]) {
    assert.equal(pick([partial,rows[2]],{strategy}),null);
    assert.equal(pick([partial,rows[2]],{strategy,attempted:[id(partial)]}),id(rows[2]));
  }
  invalid([rows[0],rows[0]]);
  for (const bad of [{head:"b".repeat(40)},{lines:1},{edits:4},{skipped:1}]) invalid([rows[0],{...rows[1],...bad}]);
  for (const bad of [{issue:"2"},{issue:1e10},{issue:0},{edits:11},{edits:NaN},{lines:3},{lines:0},
    {slug:"../file"},{slug:"example/repo.git"},{slug:"EXAMPLE/first"},{slug:"https://example.invalid"},
    {createdAt:"2024-02-31T00:00:00Z"},{head:"bad"},{body:"text"},{title:"text"},{description:"text"},{trusted:true}])
    invalid([{...rows[0],...bad}]);
  for(const bad of [{choice:"example/first#02"},{attempted:["#1"]},{trusted:[trusted[0],trusted[0]]},
    {strategy:"other"},{extra:1},{trusted:Array(33).fill("example/first")}])invalid(rows,{trusted,...bad});
  invalid(Array(1)); invalid(Array(101).fill(rows[0]));
  let accessed=false;
  invalid([Object.defineProperty({...rows[0]},"issue",{get(){accessed=true}})]);
  assert.equal(accessed,false);
});

test("actual repair and run log supply a zero-model suggestion",()=>{
  load("log"); load("repair");
  const proposal=context.window.PoolRepair.propose("[A](docs/a) [B](docs/b)",["README.md","docs/A.md","docs/B.md"]);
  const log=context.window.PoolLog.begin({sample:true});
  ["repository","head","commit","tree","config","issue","readme","verify","verify","verify"]
    .forEach((stage,i)=>assert(log.add(stage,i+1)));
  const {slug,head,issue}=rows[0];
  assert(log.ready({slug,head,issue,edits:proposal.edits.length,skipped:proposal.skipped}));
  const {verified,permissions}=log.report();
  assert.equal(permissions.providerTokens,0);
  const result=choose([verified],{trusted,strategy:"biggest-impact"});
  assert.equal(result.selected,id(rows[0]));
  assert.equal(result.head,head);
  assert.equal(result.authorized,false);
  assert.match(result.reason,/2/);
  assert.deepEqual(Object.keys(result).sort(),["authorized","head","reason","selected"]);
  assert(Object.isFrozen(result));
});
