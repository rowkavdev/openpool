# Preview a private review queue

Use the studio’s existing same-origin `POST /studio/preview` with `Content-Type: application/json`. This reads local candidate listings and suggests **one** issue or a shortlist. It cannot reserve work, authorize execution or contact GitHub.

## Try two sample projects

This request matches the bundled sample directory. The first project has two known holds already removed. The second project wins `large-only` with `example/tools#2`.

```json
{
  "projects": [
    {
      "source": {"slug":"example/core","asOf":"2026-12-29T11:00:00Z","issues":[3,4,5,6,7,8],"claimed":2,"discovery":"fixture"},
      "reviewed": [{"number":3,"scope":"docs","effort":"medium","cost":2000,"need":2,"impact":null}],
      "allowUnknownHolds": false
    },
    {
      "source": {"slug":"example/tools","asOf":"2026-12-29T11:00:00Z","issues":[2],"claimed":0,"discovery":"fixture"},
      "reviewed": [{"number":2,"scope":"tests","effort":"large","cost":4000,"need":4,"impact":4}],
      "allowUnknownHolds": false
    }
  ],
  "remaining": 4000,
  "mode": "auto",
  "strategy": "large-only",
  "choice": null
}
```

To choose manually, change the last three fields to `"mode":"manual","strategy":null,"choice":"example/core#3"`. To preview an agent offer, use `"mode":"agent","strategy":null,"choice":null`.

## Request rules

- Send exactly the fields shown. Limit the UTF-8 JSON body to 16,384 bytes. List 1–5 distinct lowercase repository slugs in trust order. Include at least one review per project and at most 20 total.
- Copy exactly the five `source` fields shown from each current `GET /v1/repos/{owner}/{repo}/candidates` response. Keep the complete sorted, unique list of up to 200 issue numbers. An incomplete (`null`) list cannot be reviewed. Use the original UTC timestamp and discovery mode (`fixture`, `limited` or `unconfigured`). The server reads the schema and countdown itself.
- Each `number` must appear in that source, range from 1 to 9,999,999,999 and occur once per project in reviews. Scope is `docs`, `tests`, `code`, `maintenance` or `design`. Effort is `small`, `medium` or `large`. Need and impact each accept 1–5 or `null`. Cost is 1–10,000,000 estimated tokens. Remaining is 0–10,000,000 after usage and reserves. All numbers are integers.
- Automatic mode requires one of `trusted-first`, `greatest-need`, `smallest-first`, `biggest-impact` or `large-only` and a null choice. Manual mode requires an exact reviewed `owner/repo#number`, even with one project. The original single form still accepts the three project fields at the top level instead of `projects` and uses an integer manual choice.
- `claimed: null` means unknown coverage. Every such project requires explicit `allowUnknownHolds: true` or the queue is held with `unknown_holds`. Unknown coverage never establishes availability. A mix of known and unknown is held with `mixed_coverage` regardless of consent. Preview those groups separately. A schema 1 policy has one global flag, so an exception for one project could later extend to another. Known-only policies omit the flag.

## Compare five rules

Keep the same reviews and balance. Set `"mode":"compare","strategy":null,"choice":null`. One confirmed set of local listings feeds all five selectors. A successful comparison returns `status: "comparison"`, `authorized: false`, `validFor` in seconds and a `rules` array. Each row gives the `strategy`, issue ID in `selected`, estimated `cost`, balance `left`, count of reviews that fit in `fits` and a map of exclusion counts in `excluded`. When no issue fits that rule, the ID, cost and balance are null.

Unknown holds without explicit consent or mixed coverage return only `status: "held"`, `reason` and `authorized: false`. Comparisons never return a policy or an agent offer. Make a new automatic preview with the chosen strategy to obtain a policy. See the [five sample choices](work.md#compare-projects).

## Results and handoff

For manual, agent and automatic previews on HTTP 200, check `status` (`shortlist`, `suggested` or `held`), `reason`, `selected`, `shortlist`, `more`, `excluded`, `validFor` in seconds and `policy`. Every response of this shape has `authorized: false`. Up to ten options carry `id`, `scope`, `effort`, `need`, `impact` and `holdCoverage` (`known` or `unknown`). A hold has no options and a null policy. Invalid drafts return 400, oversized bodies 413 and changed, unavailable or stale listings 409. Discard prior exports on failure. Reload changed listings and review again.

Re-preview before saving. Earlier listings are checked again after the last read, up to nine local reads. The shortest deadline wins, capped at 120 seconds. These checks cannot make independent reads atomic or detect upstream edits missing from the local directory.

Save only a successful `policy` as private `approvals.json`. It lasts one hour and includes **every** reviewed issue, even those excluded from this preview. It contains no balance. Sample policies use frozen time and stay separate from public data. The [trusted planner](planner.md) must check live local inputs and a separate allowance. With [adapter 2](../integrations/planner_mcp/README.md), obtain a new offer and return its original `offerId` with one exact offered `id`. Never send the policy to the choosing model.
