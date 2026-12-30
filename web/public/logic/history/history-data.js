(() => {
  "use strict";

  // Version 1 only. The host reports attempts before sending each request.
  const maxBytes = 256 * 1024;
  const stages = ["repository","head","commit","tree","config","issue","readme","verify","verify","verify"];
  const permissions = {
    rule:"readme-relative-links-v1", config:".github/openpool.json", openpool:1,
    label:"openpool: readme", requiresOpenUnassignedUnlocked:true,
    defaultBranch:true, targets:"tracked-ordinary-files-at-head", patchOnly:true,
    file:"README.md", maxEdits:10, maxReads:10,
    commentsRead:false, issueTextUsed:false, externalModel:false,
    providerTokens:0, repositoryWrites:0, commands:0
  };
  const reasons = {
    invalid:"The input or sequence of checks was invalid.",
    unavailable:"OpenPool could not verify the project or the response.",
    ineligible:"The rule needs a public, active, original repository with issues enabled.",
    missing:"The project was missing .github/openpool.json.",
    config:"The project file did not specify this exact rule.",
    disabled:"The maintainer disabled OpenPool.",
    label:"The project file did not confirm the required openpool: readme label.",
    issue:"None of the first 30 labelled results qualified as an open, unlocked, unassigned issue.",
    readme:"The rule requires a plain UTF-8 README.md at the project root, up to 64 KiB.",
    tree:"The tracked file list was incomplete, ambiguous or outside the rule’s limits.",
    changed:"The repository, branch, issue or file changed during the check.",
    limited:"GitHub’s rate limit prevented the remaining checks.",
    timeout:"The check ran out of time.",
    cancelled:"The check was cancelled.",
    unsafe:"OpenPool could not safely prepare a patch from the files.",
    stale:"The review expired. A fresh check is required before using these results.",
    empty:"The recorder reported an empty result.",
    error:"The check ended with an unspecified error.",
    denied:"The recorder reported a denial.",
    denial:"The recorder reported a denial."
  };
  const interruptsList = code => ["stale","cancelled","timeout","limited","unavailable"].includes(code);
  const strategies = {
    "trusted-first":"My list order",
    "smallest-first":"Fewest lines changed",
    "biggest-first":"Most lines changed",
    "biggest-impact":"Most links fixed",
    "oldest-first":"Oldest eligible issue"
  };
  function check(ok) {
    if (!ok) throw new TypeError("Invalid OpenPool record.");
  }
  function fields(obj, keys) {
    check(obj !== null && typeof obj === "object" && !Array.isArray(obj) &&
      Object.keys(obj).length === keys.length && keys.every(k => Object.hasOwn(obj,k)));
  }
  function timestamp(value, minimum = "") {
    check(typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) &&
      !value.startsWith("0000") && Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString() === value && value >= minimum);
    return value;
  }
  const id = v => v.slug + "#" + v.issue;

  function validSlug(slug) {
    return typeof slug === "string" && slug.length <= 140 &&
      /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/[a-z0-9_.-]{1,100}$/.test(slug) &&
      !slug.split("/")[0].includes("--") && !/\/\.{1,2}$|\.git$/.test(slug) &&
      !/(?:^|\/)(?:sk-|gh[pousr]_|github_pat_|xoxb-)/.test(slug);
  }
  function metadata(v) {
    fields(v, ["slug","head","issue","edits","skipped"]);
    const {slug,head,issue,edits,skipped} = v;
    check(validSlug(slug) &&
      typeof head === "string" && /^[0-9a-f]{40}$/.test(head) && !/^0+$/.test(head) &&
      Number.isInteger(issue) && issue > 0 && issue < 1e10 &&
      Number.isInteger(edits) && edits >= 0 && edits <= permissions.maxEdits &&
      Number.isSafeInteger(skipped) && skipped >= 0);
  }

  function validateRun(row, earliest) {
    fields(row, ["version","sample","startedAt","updatedAt","status","code","events","verified","permissions"]);
    check(row.version === 1 && typeof row.sample === "boolean");
    fields(row.permissions, Object.keys(permissions));
    check(Object.entries(permissions).every(([k,v]) => row.permissions[k] === v));
    const {status,code,events,verified} = row;
    check(Array.isArray(events) && events.length <= stages.length);
    let last = timestamp(row.startedAt, earliest);
    events.forEach((event, i) => {
      fields(event, ["stage","count","at"]);
      check(event.stage === stages[i] && event.count === i+1);
      last = timestamp(event.at, last);
    });
    timestamp(row.updatedAt, last);
    if (verified !== null) {
      check(events.length === stages.length);
      metadata(verified);
    }
    if (status === "stopped") {
      check(typeof code === "string" && Object.hasOwn(reasons,code));
    } else {
      check(code === null && verified !== null &&
        (status === "ready" || (status === "exported" && verified.edits > 0)));
    }
  }

  function validateGroup(data) {
    fields(data, ["version","sample","strategy","requests","selected","checks"]);
    const {sample,strategy,requests,selected,checks:rows} = data;
    check(data.version === 1 && typeof sample === "boolean" &&
      typeof strategy === "string" && Object.hasOwn(strategies,strategy));
    check(Array.isArray(rows) && rows.length >= 1 && rows.length <= 3);
    const seen = new Set();
    let total = 0, matched = false, interrupted = false, last = "";
    for (const row of rows) {
      validateRun(row,last);
      check(!interrupted && row.sample === sample && row.status !== "exported");
      last = row.updatedAt;
      total += row.events.length;
      interrupted = interruptsList(row.code);
      const v = row.verified;
      if (v) {
        check(!seen.has(v.slug));
        seen.add(v.slug);
        if (row.status === "ready" && v.edits && selected === id(v)) matched = true;
      }
    }
    check(requests === total && (selected === null ||
      (matched && !interrupted && rows.length >= 2)));
    check(rows.length > 1 || rows[0].status === "stopped");
  }

  function parseRecord(raw) {
    check(typeof raw === "string" && raw.length > 0 && raw.length <= maxBytes);
    // Host downloads use unescaped ASCII. Limit nesting before parsing, then compare
    // the original spelling to catch duplicate keys, rounding and non-integer forms.
    check(!/[^\t\n\r -~]|\\/.test(raw));
    let depth = 0, quoted = false;
    for (const c of raw) {
      if (c === '"') quoted = !quoted;
      if (quoted) continue;
      if (c === "{" || c === "[") check(++depth <= 5);
      if (c === "}" || c === "]") check(--depth >= 0);
    }
    const data = JSON.parse(raw);
    check(JSON.stringify(data) === raw.replace(/"[^"]*"|[ \t\r\n]+/g, s => s[0] === '"' ? s : ""));
    if (Array.isArray(data)) return data;
    if (data && Object.hasOwn(data,"checks")) validateGroup(data);
    else validateRun(data);
    return data;
  }

  // The Codex receipt page exports an array with no provenance flag.
  const safe = n => Number.isSafeInteger(n) && n >= 0;
  function receipt(r) {
    fields(r,["run_id","issue","model","effort","source","usage","ended_at"]);
    for (const [s,rx] of [[r.run_id,/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/],
      [r.model,/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/]]) {
      check(typeof s==="string" && rx.test(s) && !/^(sk-|gh[pousr]_|github_pat_|xoxb-)/i.test(s));
    }
    check([null,"none","minimal","low","medium","high","xhigh","max","auto"].includes(r.effort));
    check(typeof r.issue==="string" && /^[^#]+#[1-9][0-9]{0,9}$/.test(r.issue));
    const [slug,num] = r.issue.split("#");
    check(validSlug(slug));
    check(typeof r.ended_at==="string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(r.ended_at));
    timestamp(r.ended_at.replace("Z",".000Z"));
    const app = r.source==="codex-app";
    check(app || r.source==="codex-cli");
    const u = r.usage;
    check(u && typeof u==="object" && !Array.isArray(u));
    const keys = app ? ["inputTokens","outputTokens","cachedInputTokens","reasoningOutputTokens","cacheWriteInputTokens","totalTokens"] :
      ["input_tokens","output_tokens","cached_input_tokens","reasoning_output_tokens","cache_write_input_tokens"];
    check(Object.keys(u).every(k=>keys.includes(k) && safe(u[k])));
    const [input,output,cached,reasoning,writes,total] = keys.map(k=>u[k]);
    check(safe(input) && safe(output) && safe(input+output));
    check(!app || (safe(cached) && safe(reasoning) && total===input+output));
    check((cached??0)+(writes??0)<=input && (reasoning??0)<=output);
    return {type:"turn",source:r.source,slug,issue:Number(num),at:r.ended_at,
      tokens:input+output,input,output,cached:cached??null,reasoning:reasoning??null,writes:writes??null,
      key:"turn|"+r.run_id,signature:JSON.stringify([r.issue,r.source,r.ended_at,r.model,r.effort,input,output,cached,reasoning,writes])};
  }
// A shortlist and the fresh review of its pick are separate runs. Anonymous
  // checks in one list can have identical times, so keep their positions too.
  function activity(row, group, position) {
    const {sample, verified:v, status, code, updatedAt:at, events} = row;
    const type = group ? "check" : "patch";
    const slug = v?.slug ?? null, issue = v?.issue ?? null, head = v?.head ?? null;
    const edits = v?.edits ?? null, skipped = v?.skipped ?? null;
    const key = JSON.stringify([type,sample,row.startedAt,events.map(e=>e.at),slug,issue,head,v ? null : position]);
    return {
      type, sample, slug, issue, head, edits, skipped, status, code, at,
      reads:events.length, tried:!sample && status==="exported",
      strategy:group?.strategy, selected:!!(group && v && group.selected===id(v)),
      key, signature:JSON.stringify([status,code,at,edits,skipped])
    };
  }

  function decode(raw) {
    const data = parseRecord(raw);
    if (!Array.isArray(data)) {
      return data.checks ? data.checks.map((row,i)=>activity(row,data,i)) : [activity(data)];
    }
    check(data.length>0 && data.length<=200);
    if (data[0] && Object.hasOwn(data[0],"run_id")) return data.map(receipt);
    // Run also accepts arrays of up to ten real-mode exported patches.
    check(data.length<=10);
    return data.map(row=>{
      validateRun(row);
      check(row.status==="exported" && !row.sample);
      return activity(row);
    });
  }

  function combine(rows) {
    const groups = new Map(), heads = new Map(), inconsistent = new Set();
    const headKey = r => JSON.stringify([r.sample,r.slug,r.head]);
    let duplicates=0, superseded=0, conflicts=0;
    for (const row of rows) {
      if (row.head) {
        const k = headKey(row), counts = row.edits+"/"+row.skipped;
        if (heads.has(k) && heads.get(k)!==counts) inconsistent.add(k);
        heads.set(k,counts);
      }
      if (!groups.has(row.key)) groups.set(row.key,new Map());
      const versions = groups.get(row.key);
      if (!versions.has(row.signature)) {
        versions.set(row.signature,{...row});
        continue;
      }
      duplicates++;
      // Saving a shortlist again after expiry clears the selection. The
      // underlying checks still happened once. Don't assert a current pick.
      const prior = versions.get(row.signature);
      if (prior.selected!==row.selected || prior.strategy!==row.strategy) {
        prior.selected=false;
        prior.strategy=null;
      }
    }
    const records = [];
    for (const versions of groups.values()) {
      const items = [...versions.values()];
      let row = items[0];
      if (row.head && inconsistent.has(headKey(row))) { conflicts++; continue; }
      if (items.length>1) {
        const first = items.find(r=>r.status==="ready");
        const last = items.find(r=>r.status!=="ready");
        if (row.type!=="patch" || items.length!==2 || !first || !last || first.at>last.at) {
          conflicts++;
          continue;
        }
        row=last;
        superseded++;
      }
      records.push(row);
    }
    records.sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));
    return {records,duplicates,superseded,conflicts};
  }

  function summarize(rows) {
    const projects = new Map(), tried = new Set();
    let input=0n, output=0n, turns=0;
    for (const row of rows) {
      if (row.tried) tried.add(id(row));
      if (row.type==="turn") {
        input+=BigInt(row.input);
        output+=BigInt(row.output);
        turns++;
      }
      if (!projects.has(row.slug)) projects.set(row.slug,[]);
      projects.get(row.slug).push(row);
    }
    return {projects,tried,input,output,turns,tokens:turns ? input+output : null};
  }

  // Build small fictional records through the same decoder as imported files.
  function example() {
    function run(slug, issue, day, status, sample) {
      const at = n => "2026-12-"+day+"T09:30:"+String(n).padStart(2,"0")+".000Z";
      return {
        version:1, sample, startedAt:at(0), updatedAt:at(12), status,
        code:status==="stopped" ? "stale" : null,
        events:stages.map((stage,i)=>({stage,count:i+1,at:at(i+1)})),
        verified:{slug,issue,head:"12c0ffee".repeat(5),edits:2,skipped:0}, permissions
      };
    }
    const slug = "example/field-notes";
    const turns = [
      {run_id:"one",issue:slug+"#42",model:"unknown",effort:null,source:"codex-cli",
        usage:{input_tokens:1850,output_tokens:310},ended_at:"2026-12-10T10:00:00Z"},
      {run_id:"two",issue:slug+"#77",model:"unknown",effort:null,source:"codex-app",
        usage:{inputTokens:620,outputTokens:140,cachedInputTokens:230,reasoningOutputTokens:45,totalTokens:760},
        ended_at:"2026-12-09T11:00:00Z"}
    ];
    return [
      run(slug,42,10,"exported",false), turns, run("example/lantern",18,"08","stopped",false),
      {version:1,sample:true,requests:20,strategy:"trusted-first",selected:"example/aquarium#7",
        checks:[run("example/aquarium",7,"06","ready",true),run("example/garden",9,"07","ready",true)]},
      turns
    ].flatMap(data=>decode(JSON.stringify(data)));
  }

  window.PoolHistoryData = Object.freeze({decode,combine,summarize,example,maxBytes,reasons,strategies,id});
})();
