"""Decode small config objects and compare Git blob IDs."""

import hashlib
import json


class Hold(Exception):
    """A refusal is a normal outcome. Never echo untrusted input here."""

    def __init__(self, code, reason):
        self.code = code
        super().__init__(reason)


def require(ok, code="invalid", reason="Check the format and required fields."):
    if not ok:
        raise Hold(code, reason)


def fields(obj, *names):
    require(type(obj) is dict and set(obj) == set(names))


def number(value, low=0, high=2**53 - 1):
    require(type(value) is int and low <= value <= high)
    return value


def _pairs(items):
    result = dict(items)
    require(len(result) == len(items), "duplicate", "Duplicate JSON key.")
    return result


def _invalid(_):
    raise Hold("invalid", "Invalid numeric value.")


def decode(data):
    try:
        obj = json.loads(data.decode("utf-8"), object_pairs_hook=_pairs,
                         parse_constant=_invalid, parse_float=_invalid)
        require(type(obj) is dict)
        return obj
    except (ValueError, RecursionError) as exc:
        raise Hold("invalid", "Expected a small UTF-8 JSON object.") from exc


def blob_id(data):
    # Git's SHA-1 object identifier is used for compatibility, not authentication.
    return hashlib.sha1(b"blob %d\0" % len(data) + data, usedforsecurity=False).hexdigest()
