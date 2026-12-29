"""Interpret approval metadata as data only."""
from dataclasses import dataclass
import re

from .io import fields, number, require

LABEL = "openpool:ready"
POLICY = ".github/openpool.json"


@dataclass(frozen=True)
class Ranking:
    need: int | None = None
    impact: int | None = None
    size: str | None = None


def parse_rule(rule):
    require(type(rule) is dict)
    rule = rule.copy()
    meta = rule.pop("ranking", {})
    require(type(meta) is dict and set(meta) <= {"need", "impact", "size"})
    for name in ("need", "impact"):
        if name in meta:
            number(meta[name], 1, 5)
    if "size" in meta:
        require(meta["size"] in ("small", "medium", "large"))
    return Ranking(**meta), rule


def manual(rule):
    ranking, rule = parse_rule(rule)
    fields(rule, "recipe", "criteria")
    items = rule["criteria"]
    require(rule["recipe"] == "manual-v1" and type(items) is list and 1 <= len(items) <= 5
            and all(type(s) is str and re.fullmatch("[ -~]{1,160}", s) and s.strip() for s in items),
            "criteria", "Require one to five plain acceptance criteria.")
    return ranking, tuple(items), None
