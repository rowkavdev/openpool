"""Read candidate numbers from the local public studio database, without an HTTP client."""

from contextlib import closing
import os
from pathlib import Path
import re
import sqlite3
import stat
import time

from .github import Refusal, STATUS, valid_slug
from .store import Directory, state


class LocalDirectory:
    """Host-only adapter for an already populated public studio. Never refreshes a listing."""

    def __init__(self, path):
        raw = os.fspath(path)
        if (type(raw) is not str or not os.path.isabs(raw) or not raw.endswith(".sqlite.public")
                or raw.replace("\\", "/").startswith("//") or ":" in os.path.splitdrive(raw)[1]):
            raise ValueError("expected_local_studio_path")
        self._path = Path(raw)

    def request(self, method, target):
        if method != "GET" or type(target) is not str or len(target) > 200:
            return 400, {"error": "invalid_url"}
        route = re.fullmatch(r"/v1/repos/([^/]+/[^/]+)/candidates", target)
        if not route or not valid_slug(route[1]):
            return 400, {"error": "invalid_url"}
        try:
            info = self._path.lstat()
            if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
                raise Refusal()
            uri = self._path.as_uri() + "?mode=ro"
            with closing(sqlite3.connect(uri, uri=True, timeout=2)) as db:
                db.execute("PRAGMA trusted_schema=OFF")
                db.execute("PRAGMA query_only=ON")
                db.row_factory = sqlite3.Row
                db.execute("BEGIN")
                if state(db, "namespace") != 2:
                    raise Refusal()
                data = Directory.candidate_data(db, route[1], lambda: int(time.time()), "unconfigured")
                return 200, data
        except Refusal as exc:
            return STATUS[exc.code], {"error": exc.code}
        except (OSError, ValueError, TypeError, sqlite3.Error, RecursionError):
            return 503, {"error": "unavailable"}
