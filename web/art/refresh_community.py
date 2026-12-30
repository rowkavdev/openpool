"""Build the public OpenPool snapshot. Run separately from the web server."""
import argparse
import base64
import datetime as dt
import http.client
import json
import os
import re
import ssl
import tempfile
from pathlib import Path
from urllib.parse import quote

OUT = Path(__file__).resolve().parents[1] / "generated" / "community.json"
SLUG = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?/[a-z0-9._-]{1,100}")
SHA = re.compile("[0-9a-f]{40}")
SEARCH = "/search/code?q=" + quote("filename:openpool.json path:.github is:public")
CTX = ssl.create_default_context()


def stamp():
    return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def request(path, public=False):
    if not path.startswith("/") or path.startswith("//"):
        raise ValueError("Invalid request")
    headers = {"User-Agent": "OpenPool-community", "Accept": "application/vnd.github+json"}
    if not public:
        headers["Authorization"] = "Bearer " + os.environ["GITHUB_TOKEN"]
    conn = http.client.HTTPSConnection("api.github.com", timeout=25, context=CTX)
    try:
        conn.request("GET", path, headers=headers)
        response = conn.getresponse()
        if response.status == 404:
            return None
        if response.status != 200:
            raise RuntimeError(f"GitHub HTTP {response.status}. Prior snapshot retained.")
        raw = response.read(8*1024*1024 + 1)
        if len(raw) > 8*1024*1024:
            raise ValueError("Response too large")
        return json.loads(raw)
    finally:
        conn.close()


def slug(value):
    name = value.lower()
    if (not SLUG.fullmatch(name) or "--" in name.split("/")[0] or
            name.endswith(("/.", "/..", ".git")) or
            re.search(r"(?:^|/)(?:sk-|gh[pousr]_|github_pat_|xoxb-)", name)):
        raise ValueError("Invalid public repository name")
    return name


def unique(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("Duplicate key")
    return obj


def opt_in(raw, personal):
    try:
        data = json.loads(raw.decode("utf-8"), object_pairs_hook=unique)
    except (ValueError, RecursionError):
        return None
    if type(data) is not dict or type(data.get("openpool")) is not int or data["openpool"] != 1:
        return None
    if personal and set(data) == {"openpool", "profile"} and data["profile"] is True:
        return "profile"
    if set(data) <= {"openpool", "enabled", "labels"} and data.get("enabled", True) is True and data.get("labels") == ["openpool"]:
        return "project"
    return None


def pages(read, path, public=False, search=False):
    for i in range(1, 11):
        value = read(path + ("&" if "?" in path else "?") + f"per_page=100&page={i}", public)
        if search:
            if not value or value["incomplete_results"] or value["total_count"] > 1000:
                raise ValueError("Incomplete GitHub search")
            rows = value["items"]
        else:
            rows = value
        if type(rows) is not list:
            raise ValueError("Missing page")
        yield from rows
        if len(rows) < 100 or (search and i*100 >= value["total_count"]):
            return
    raise ValueError("Cannot verify every page")


def policy(read, prefix, head, personal):
    # Check both directory entries. GitHub's contents API alone can follow links.
    def entry(tree, name):
        if not SHA.fullmatch(tree):
            raise ValueError("Invalid object ID")
        result = read(prefix + "/git/trees/" + tree)
        if not result or result["truncated"]:
            raise ValueError("Incomplete Git tree")
        matching = [x for x in result["tree"] if x["path"].lower() == name]
        return matching[0] if len(matching) == 1 and matching[0]["path"] == name else None
    folder = entry(head, ".github")
    if not folder or (folder["type"], folder["mode"]) != ("tree", "040000"):
        return None
    file = entry(folder["sha"], "openpool.json")
    if not file or (file["type"], file["mode"]) != ("blob", "100644") or not 0 < file["size"] <= 65536:
        return None
    if not SHA.fullmatch(file["sha"]):
        raise ValueError("Invalid file ID")
    blob = read(prefix + "/git/blobs/" + file["sha"])
    if not blob or blob["encoding"] != "base64" or blob["sha"] != file["sha"]:
        raise ValueError("Unverified blob")
    raw = base64.b64decode(blob["content"].replace("\n", ""), validate=True)
    if len(raw) != file["size"]:
        raise ValueError("Truncated file")
    return opt_in(raw, personal)


def count_issues(read, prefix, label_id):
    ids = set()
    for item in pages(read, prefix + "/issues?state=open&labels=openpool"):
        if ("pull_request" in item or item["state"] != "open" or item["locked"] is not False
                or item["assignees"] != [] or item.get("assignee") is not None):
            continue
        if (item["repository_url"].lower() != "https://api.github.com" + prefix or
                not any(x["name"] == "openpool" and x["id"] == label_id for x in item["labels"])):
            continue
        ids.add(item["id"])
    return len(ids)


def collect(read=request, org="rowkavdev", extra=()):
    slug(org + "/example")
    # Only an anonymous listing or anonymous GET admits a candidate. Search
    # results, old counts and URLs supplied by a caller never confer opt-in.
    targets = {slug(r["full_name"]): r for r in pages(read, f"/orgs/{org}/repos?type=public", public=True)}
    discovered = {slug(item["repository"]["full_name"]) for item in pages(read, SEARCH, search=True)
                  if item["path"] == ".github/openpool.json" and item["repository"]["private"] is False}
    for name in sorted((discovered | {slug(x) for x in extra}) - targets.keys()):
        info = read("/repos/" + name, True)
        if info:
            targets[name] = info
    projects = {}
    profiles = set()
    for name, repo in sorted(targets.items()):
        owner = repo["owner"]
        if (repo["full_name"].lower() != name or owner["login"].lower() != name.split("/")[0] or
                repo["visibility"] != "public" or repo["private"] is not False or repo["archived"] or
                repo["disabled"] or repo["fork"] or repo["mirror_url"] or owner["type"] not in ("User", "Organization")):
            continue
        prefix = "/repos/" + name
        branch = prefix + "/branches/" + quote(repo["default_branch"], safe="")
        ref = read(branch)
        if not ref:
            if repo.get("size") == 0:
                continue
            raise ValueError("Could not resolve a default branch")
        head = ref["commit"]["sha"]
        personal = owner["type"] == "User" and name.split("/")[0] == name.split("/")[1]
        kind = policy(read, prefix, head, personal)
        if kind is None:
            continue
        if kind == "project":
            tag = read(prefix + "/labels/openpool") if repo["has_issues"] else None
            if not tag or tag["name"] != "openpool":
                continue
            count = count_issues(read, prefix, tag["id"])
        if read(branch)["commit"]["sha"] != head:
            raise ValueError("A default branch moved. Refresh again.")
        if kind == "profile":
            profiles.add(owner["id"])
        else:
            projects[repo["id"]] = dict(repo=name, ownerType=owner["type"], issues=count, verifiedAt=stamp())
    return dict(asOf=stamp(), scope=f"{org} and public GitHub search · tagged projects",
                projects=list(projects.values()), profiles=len(profiles))


def save(snapshot, destination=OUT):
    day = snapshot["asOf"][:10]
    old = json.loads(destination.read_text(encoding="utf-8")) if destination.exists() else {}
    history = [entry for entry in old.get("history", []) if entry["date"] != day]
    history.append(dict(date=day, projects=len(snapshot["projects"]), profiles=snapshot["profiles"],
                        issues=sum(x["issues"] for x in snapshot["projects"])))
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf8", dir=destination.parent, delete=False) as f:
        json.dump(dict(snapshot, history=history), f, indent=2, ensure_ascii=False)
        f.write("\n")
    os.replace(f.name, destination)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--org", default="rowkavdev")
    parser.add_argument("--repo", action="append", default=[], help="Include a public owner/repo missing from search")
    args = parser.parse_args()
    if not os.environ.get("GITHUB_TOKEN"):
        parser.error("Supply a read-only GITHUB_TOKEN for this refresh process only.")
    result = collect(org=args.org, extra=args.repo)
    save(result)
    print("Verified", len(result["projects"]), "projects and", result["profiles"], "profile opt-ins.")
