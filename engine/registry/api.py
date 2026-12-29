"""Same-origin WSGI API. No listener, auth, write to GitHub or background task."""

from http import HTTPStatus
import json
import re
import sqlite3
from urllib.parse import parse_qsl

from openpool.io import Hold, decode
from .github import CodeSearchREST, PublicREST, Refusal, STATUS, check, valid_slug
from .store import Directory, user

MAX_BODY = 512


class App:
    def __init__(self, directory):
        self.directory = directory

    def request(self, method, target, body=b"", content_type=""):
        try:
            check(type(target) is str and len(target) <= 512 and target.isascii()
                  and "#" not in target and all(32 < ord(c) < 127 for c in target), "invalid_url")
            path, sep, query = target.partition("?")
            if method == "GET" and path == "/v1/search":
                pairs = parse_qsl(query, keep_blank_values=True, strict_parsing=True, max_num_fields=1)
                check(not pairs or pairs[0][0] == "q", "invalid_url")
                return 200, self.directory.listing(pairs[0][1] if pairs else "")
            check(not sep, "invalid_url")
            if method == "POST" and path == "/v1/check":
                check(type(content_type) is str and content_type.split(";")[0].strip().lower()
                      == "application/json" and type(body) is bytes and len(body) <= MAX_BODY, "invalid_url")
                data = decode(body)
                check(set(data) == {"url"}, "invalid_url")
                return 200, self.directory.submit(data["url"])
            if method == "GET":
                if re.fullmatch(r"/v1/repos/[^/]+/[^/]+/candidates", path):
                    slug = path[len("/v1/repos/"):-len("/candidates")].lower()
                    check(valid_slug(slug), "not_found")
                    return 200, self.directory.candidates(slug)
                for kind, prefix, valid in (("repo", "/v1/repos/", valid_slug),
                                            ("contributor", "/v1/contributors/", user)):
                    if path.startswith(prefix):
                        slug = path[len(prefix):].lower()
                        check(valid(slug), "not_found")
                        return 200, self.directory.get(kind, slug)
            raise Refusal("not_found")
        except Refusal as exc:
            return STATUS[exc.code], {"error": exc.code}
        except (ValueError, Hold):
            return 400, {"error": "invalid_url"}
        except (sqlite3.Error, OSError):
            return 503, {"error": "unavailable"}

    def __call__(self, environ, start_response):
        method = environ.get("REQUEST_METHOD", "")
        path = environ.get("PATH_INFO", "")
        query = environ.get("QUERY_STRING", "")
        try:
            length = int(environ.get("CONTENT_LENGTH") or "0")
            check(0 <= length <= MAX_BODY and not environ.get("HTTP_TRANSFER_ENCODING")
                  and environ.get("HTTP_SEC_FETCH_SITE", "same-origin") in ("same-origin", "none"),
                  "invalid_url")
            body = environ["wsgi.input"].read(length) if length else b""
            check(len(body) == length, "invalid_url")
            status, payload = self.request(method, path + ("?" + query if query else ""),
                                           body, environ.get("CONTENT_TYPE", ""))
        except (ValueError, OSError, Refusal):
            status, payload = 400, {"error": "invalid_url"}
        data = json.dumps(payload, separators=(",", ":")).encode()
        start_response(f"{status} {HTTPStatus(status).phrase}", [
            ("Content-Type", "application/json; charset=utf-8"), ("Content-Length", str(len(data))),
            ("Cache-Control", "no-store"), ("X-Content-Type-Options", "nosniff"),
            ("X-OpenPool-Discovery", self.directory.mode)])
        return [data]


def make_public_app(path, *, allow_public_read=False, discovery_get=None, search_authorization=None,
                    observe_accepted=False, public_oauth=None):
    """Anonymous by default. Public-data OAuth app and code search are separate opt-ins."""
    public = PublicREST(allow_public_read=allow_public_read)
    if search_authorization is not None:
        check(discovery_get is None)
        discovery_get = CodeSearchREST(search_authorization)
    check(discovery_get is None or callable(discovery_get))
    check(type(observe_accepted) is bool)
    if public_oauth is not None:
        from .scale import PublicAppREST, ServiceDirectory, ServiceObservedDirectory
        check(search_authorization is None or public_oauth is not search_authorization)
        cls = ServiceObservedDirectory if observe_accepted else ServiceDirectory
        return App(cls(path, PublicAppREST(public_oauth), search=discovery_get))
    if observe_accepted:
        from .observed import ObservedDirectory
        return App(ObservedDirectory(path, public, search=discovery_get))
    return App(Directory(path, public, search=discovery_get))
