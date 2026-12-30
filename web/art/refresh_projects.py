"""Build a minimal offline snapshot from a public GitHub repository list.

After updating generated/community.json, run
python -B art/refresh_projects.py path/to/public-projects.json
with a JSON array from the public GitHub repositories API. No network or token.
"""
import argparse
import datetime as dt
import json
import re
from pathlib import Path

GENERATED = Path(__file__).resolve().parents[1] / "generated"
OPENPOOL = "rowkavdev/openpool"


def snapshot(community, rows):
    targets = {p["repo"].lower(): p["repo"] for p in community["projects"]
               if p["repo"].lower() != OPENPOOL}
    selected = {}
    for row in rows:
        name = row["full_name"].lower()
        if name != OPENPOOL and name not in targets:
            continue
        if (name in selected or row["private"] is not False or row["visibility"] != "public"
                or row["fork"] is not False or row["archived"] is not False
                or row["disabled"] is not False or row["has_issues"] is not True
                or type(row["id"]) is not int or row["id"] < 1
                or type(row["stargazers_count"]) is not int or row["stargazers_count"] < 0):
            raise ValueError(f"Invalid or inactive public repository: {name}")
        entry = {"id": row["id"], "stars": row["stargazers_count"]}
        if name != OPENPOOL:
            if (not isinstance(row["description"], (str, type(None)))
                    or not isinstance(row["language"], (str, type(None)))
                    or not re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", row["pushed_at"])):
                raise ValueError(f"Invalid public metadata: {name}")
            dt.datetime.fromisoformat(row["pushed_at"].replace("Z", "+00:00"))
            entry.update(repo=targets[name], description=(row["description"] or "").strip(),
                         language=row["language"], pushedAt=row["pushed_at"])
        selected[name] = entry
    if selected.keys() != set(targets) | {OPENPOOL}:
        raise ValueError("Incomplete public metadata. Retaining the previous snapshot.")
    return {"openpool": selected[OPENPOOL], "projects": [selected[key] for key in sorted(targets)]}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    args = parser.parse_args()
    result = snapshot(json.loads((GENERATED / "community.json").read_text(encoding="utf-8")),
                      json.loads(args.input.read_text(encoding="utf-8-sig")))
    (GENERATED / "projects.json").write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n",
                                            encoding="utf-8")
