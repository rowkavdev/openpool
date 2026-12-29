# Run a directory

Use `python -B start.py --help` for the full list. This is a single-user loopback server. Keep it on the machine where you run it. The default data directory is `~/.openpool`. Use `--data` to choose a trusted private directory outside the checkout. The default port is chosen at startup. `--open` asks your operating system to open the local page.

For an anonymous public preview without a persistent directory, use the [quick launcher](quick.md). To host only the public pages, [build the website](hosting.md). You can offer direct repository checks or add a [small directory](catalog.md). Never publish the studio itself.

## Find projects

- With no flags, work with offline samples. The self-test `--check` uses temporary data and exits.
- With `--public`, paste a public GitHub link for a direct check. Search then works against the local directory. Recheck a project to see changes. A missing config does not enrol it.
- With `--public --discover`, the operator can enable opportunistic GitHub code searches. The process must have `OPENPOOL_SEARCH_AUTHORIZATION` set to a complete authorization header value for a credential suitable for public code search. Discovery is bounded. GitHub indexing, permissions, pagination, rate limits and traffic affect what it finds. Use the direct link when a project is missing.
- With `--public --refresh-known`, a successful card or detail read can queue a check for a listing at least 30 minutes old, while it is still valid. Snapshots expire after one hour. This does not run a periodic crawler. Recheck expired listings explicitly.
- `--public --service-reads` is an optional operator setting for a public-data OAuth app with `OPENPOOL_PUBLIC_APP_ID` and `OPENPOOL_PUBLIC_APP_SECRET`. The basic URL check needs neither. Avoid personal or private-repository credentials. Keep secrets out of project files, links, browser inputs and console history.

See [GitHub search limits](https://docs.github.com/en/rest/search/search) and the [API description](../api/openpool.v1.openapi.json). Identifiers, labels and counts can become outdated. Check the issue on GitHub before deciding to contribute.

### When a repository is missing

In **Explore**, expand **How projects appear**. In public mode you can enter `owner/name` or paste the public GitHub URL. Select **Check** to request a lookup. A direct check works with discovery off. In sample mode you can practice on `example/docs` without contacting GitHub.

With discovery enabled, the panel reports the most recent successful search in broad time ranges. A result limit, incomplete search or backlog can leave projects out. A recent search does not guarantee that a particular repository was covered. Refresh the directory to retry a failed lookup of the local status.

The studio reads `GET /studio/discovery` to show aggregate progress. The status request does not search GitHub, enqueue work or expose repository names, query text, credentials or exact times. It is a local studio route, outside the public API.

### Add the file on GitHub

If **Check** reports a missing file, choose **Set up this project**. Review the suggested labels and JSON. The guide links to the repository you just checked. Changing the search clears that link.

1. Follow the project link. Confirm the owner, repository and default branch. If a file already exists, review it with the maintainer before making changes.
2. From the repository root, choose **Add file → Create new file**. Select **Copy path** in OpenPool and enter `.github/openpool.json`. Confirm you see the folder `.github` and file `openpool.json`. Type the slash yourself if needed.
3. Use **Copy JSON** and paste the contents into GitHub’s editor. Check the diff. Use your project’s normal branch and pull request process.
4. After the change reaches the default branch, choose **Back to Check**. This focuses the original button. Select **Check** to request another read.

The offline project editor also has **How to add this file on GitHub**. Open the repository yourself when using that page. OpenPool never receives your sign-in or writes to GitHub. See [GitHub’s guide to creating files](https://docs.github.com/en/repositories/working-with-files/managing-files/creating-new-files) for permissions and branch details.

### Look under one owner

If you know the repository, check its link directly to save GitHub reads. To find a project by account, use **Explore → Find by owner** in the public studio. This works even with automatic discovery off.

1. Choose **Organization** or **User**, enter the GitHub login and select **Find projects**. Typing makes no requests.
2. Select a verified name within a minute. This fills the form without adding anything to the directory.
3. Choose **Check** to read the project again. A successful check lists it locally. A project can withdraw between steps.

The studio allows one owner search per minute and two per hour across tabs using the same server process. These counters reset if the process restarts. A busy checker or a GitHub rate limit can also delay a request. The sample and downloaded editor have no owner lookup.

You can also try a one-time sample from the `engine` directory. The first command only prints the plan. The second allows anonymous requests to GitHub. Replace `example` with an organization, or use `--user` for a personal account.

```sh
python -B -m registry.find --org example --limit 4
python -B -m registry.find --org example --limit 4 --public
```

Both methods sample up to 30 repositories ordered by recent push. Each probes up to eight eligible repositories by default and verifies at most two policies. Each uses up to 25 anonymous GitHub reads and can stop early to conserve quota. Other clients on the same network may consume the remaining allowance. A miss is inconclusive. The lookup saves nothing. Enter a verified name in the public studio for a fresh check and a local listing.

## List an issue

Open a public project in **Explore**. **List an issue** expands automatically at zero candidates. For a recognized default file it shows the exact labels. For a customized file, use **View config** to inspect the default branch. **Match local file** checks a supported simple configuration in the browser against the Git file identifier in the current listing. Even a line-ending difference can prevent a match. The browser does not upload your file. Follow the actual project policy for advanced rules.

On GitHub, choose an open, unlocked, unassigned issue that you genuinely welcome help with. Add a qualifying label if you have permission. Return to the studio and choose **Recheck project**. A missing count can mean an incomplete check. An unknown claim count means you still need to confirm availability. The studio cannot apply labels or assign anyone.

## Preview issue labels

Open the setup editor and expand **Which issues would qualify?**. **Try a sample** compares your draft with the default labels. Editing an existing file compares against that file, including its enabled state.

For your own project, choose **Use public issues from GitHub**. Enter the public owner and repository. Follow the link on GitHub, save the JSON and choose the file or paste the JSON back in the editor. Check the owner, repository and issue numbers before changing your labels. A single page can contain up to 100 rows, including pull requests. The editor accepts up to 4 MiB and compares labels in your tab.

Use the numbers to check what would change in that sample. The next page could contain different matches. Assignments, claims and the actual issue state can change. The editor cannot publish a change or verify who is working on an issue.

## Edit an existing file

Open the extracted `site/index.html` offline or choose **Explore → Set up OpenPool** in a running studio. Select **Open existing file**. Select the file or paste the JSON. Review the detected type and listing status. **Edit a copy** keeps your draft available while you work.

- For a project, edit labels or change **List this project**. Changing labels alone never re-enables a disabled listing.
- A contributor profile stays a profile. Project options are unavailable. Keep the profile file in the matching public profile repository.
- Check the changes against the original before downloading the ZIP or JSON. Commit only the intended changes to `.github/openpool.json`. **Return to draft** lets you discard the copy.
- OpenPool accepts plain UTF-8 JSON up to 64 KiB. The editor supports the simple project format (`openpool`, optional `enabled` and `labels`) or the exact profile format. Keep advanced policies in a text editor. The studio refuses unknown fields and repeated keys. Choosing the original file preserves its line endings. A browser may normalize line endings in pasted text.

All editing happens in your tab. The studio never saves over your original or pushes to GitHub.

## Interpret a card

`GET /v1/repos/{owner}/{repo}/candidates` returns a snapshot of candidate numbers. A zero means the check completed and found no eligible issues. An unknown count means the directory could not establish coverage. A separate `claimed: null` means the directory cannot verify holds. Always check the issue before starting work.

The first two pages include open issues and pull requests. If more pages remain, the directory can instead check each configured label for unassigned items. It verifies the label catalogue before and after, checks overlapping results and counts each eligible issue once. For example, a repository with thousands of open items may still have just three matches.

This second check can use up to ten extra requests. It stops if time or rate limits are tight. More than 200 labels in the catalogue, a configured name with a comma, results that exceed the limits or inconsistent pages can leave the count unknown. Separate reads can miss changes made during a check. See the GitHub APIs for [issues](https://docs.github.com/en/rest/issues/issues#list-repository-issues) and [labels](https://docs.github.com/en/rest/issues/labels#list-labels-for-a-repository).

The studio offers static images. Saved files cannot reflect later opt-outs. A link to a local server is unsuitable for a public README. Commit a downloaded image using a relative path and replace it when it changes.

### Share a project or contributor

A public card in **Markdown** or **HTML** links to the GitHub project or profile shown in the preview. The destination comes from the verified listing. There is no destination setting. **Image URL** gives the image address alone. Loopback image addresses work only on your machine. Use **Static file** to keep a copy in a public README.

The static examples describe the counts and snapshot date in the alternative text. Hosted examples omit dated numbers because the image can change. The local sample has no GitHub destination.

An open public preview clears at the one-hour snapshot limit, including an enlarged image. **Fill check form** brings the repo name back. Choose **Check** to read GitHub again. For a contributor, recheck the project that credited the work. Issue availability and holds can change sooner. Files already saved stay as they were, even if the project moves or withdraws.

## Refresh a README kit

1. Choose a project or contributor in **Explore**. Pick Markdown or HTML with **Static file**. Keep **Include refresh file and stable image paths** selected and choose **Download README kit**.
2. Extract into an empty folder. Copy the image folder beside your README. Use the example in the included Markdown file. Keep `openpool-kit.json` in the image folder for later.
3. When the listing changes, check the public repository again. Select the same listing and **Refresh a saved kit**. Choose the JSON file or paste its contents. **Review current listing** reads the local directory. Verify the owner, counts and time before you choose **Download replacement ZIP**.
4. Extract separately. Replace the image folder and README block together so the description stays accurate. Review the diff before committing. A saved kit keeps the layout, format, fallback theme and relative paths even if you have changed the studio controls.

The refresh file contains public display settings and a timestamp. It has no credentials or instructions. Only use your own unmodified file. A matching name cannot prove continuity of ownership. Sample and public files are separate. A missing or changed snapshot requires a fresh check. Older ZIPs without a refresh file still display, but you need a new kit to opt into stable paths.

## Credit a contribution

Apply `openpool:accepted` to a merged pull request in an opted-in project. For a contributor profile, the author also creates `.github/openpool.json` on the default branch of their public `login/login` profile repository.

```json
{"openpool":1,"profile":true}
```

Recheck the contributing project. A profile on its own does not prove a contribution. A check covers one page of up to 100 closed matches and at most 16 pull requests. Profile checks have a separate request budget. Partial evidence can leave counts unknown. Remove the label to withdraw credit or delete the profile file to withdraw profile consent. Recheck affected projects. Offline copies cannot be recalled.
