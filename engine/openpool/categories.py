"""Version 2. Dedicated label IDs and delegated accounts on a trusted default branch."""

from datetime import datetime
import re

from .io import Hold, fields, number, require

REVIEW = ("review", "Review label provenance. Reapply deliberately or use per-issue approval.")
PREFIX = "openpool:"


def token(s):
    return type(s) is str and re.fullmatch(r"[A-Za-z0-9_+/=-]{1,200}", s)


def instant(s):
    require(type(s) is str and re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", s), *REVIEW)
    try:
        return int(datetime.fromisoformat(s[:-1] + "+00:00").timestamp())
    except (ValueError, OSError, OverflowError) as exc:
        raise Hold(*REVIEW) from exc


def safe_path(path):
    if type(path) is not str or not 1 <= len(path) <= 160:
        return False
    parts = path.split("/")
    return (parts[0] in ("docs", "tests", "src") and 2 <= len(parts) <= 6
            and all(re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}", p)
                    and not p.endswith(".") and not re.fullmatch(
                        r"(?i:con|prn|aux|nul|com[0-9]|lpt[0-9])", p.split(".")[0])
                    for p in parts)
            and path.endswith((".md", ".txt", ".rst", ".json", ".py", ".js", ".ts")))


def rule(item):
    return dict(recipe="manual-v1", criteria=item["criteria"], ranking=item["ranking"])


def validate(policy, slug, manual):
    fields(policy, "version", "enabled", "repository", "lease_minutes", "authority",
           "approver_ids", "approved_after", "exclude_issues", "exclude_labels", "categories")
    require(number(policy["version"]) == 2 and policy["enabled"] is True
            and policy["repository"] == slug, "consent", "No matching category policy.")
    number(policy["lease_minutes"], 2, 30)
    require(policy["authority"] in ("delegated-users", "review-only"))
    instant(policy["approved_after"])
    ids, denied, labels = (policy[k] for k in ("approver_ids", "exclude_issues", "exclude_labels"))
    require(type(ids) is list and 1 <= len(ids) <= 20 and all(token(i) for i in ids)
            and len(set(ids)) == len(ids))
    require(type(denied) is list and len(denied) <= 1000
            and all(number(i, 1, 2**31 - 1) for i in denied) and len(set(denied)) == len(denied))
    require(type(labels) is list and 1 <= len(labels) <= 32
            and all(type(s) is str and re.fullmatch("[ -~]{1,50}", s) and s == s.strip() and s
                    for s in labels))
    excluded = {s.casefold() for s in labels}
    require("openpool:blocked" in excluded and len(excluded) == len(labels))
    categories = policy["categories"]
    require(type(categories) is dict and 1 <= len(categories) <= 8)
    used = set()
    for key, item in categories.items():
        require(re.fullmatch("[a-z][a-z0-9-]{0,23}", key) and key != "ready"
                and PREFIX + key not in excluded)
        fields(item, "label_id", "paths", "max_changed_lines", "criteria", "ranking")
        require(token(item["label_id"]) and item["label_id"] not in used)
        used.add(item["label_id"])
        paths = item["paths"]
        require(type(paths) is list and 1 <= len(paths) <= 5 and all(map(safe_path, paths))
                and len(set(p.lower() for p in paths)) == len(paths), "paths",
                "Use one to five distinct, literal project file paths.")
        number(item["max_changed_lines"], 1, 300)
        fields(item["ranking"], "size", "need", "impact")
        manual(rule(item))
    return tuple(sorted(PREFIX + key for key in categories))
