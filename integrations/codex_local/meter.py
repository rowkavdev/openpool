"""Optional in-process desktop preview. No discovery, retries or work authorisation."""
import asyncio
import json
import time
from collections.abc import Callable
from typing import NamedTuple, Protocol

from integrations.codex_meter import reading

_INIT = (b'{"method":"initialize","id":1,"params":{"clientInfo":'
         b'{"name":"openpool_meter","title":null,"version":"1"},"capabilities":null}}')
_READY = b'{"method":"initialized"}'
_READ = (b'{"method":"account/rateLimits/read","id":2,"params":'
         b'{"supportsLunaReserve":false,"excludeResetCreditDetails":false}}')
_SECONDS = 3.0


class Port(Protocol):
    """Exclusive new message lease. Enforce limits before buffering. Never log frames."""

    async def send(self, frame: bytes, *, deadline: float) -> None: ...
    async def receive(self, limit: int, *, deadline: float) -> bytes: ...
    def fresh(self) -> bool:
        """Attest this reply was freshly obtained for this read, complete and uncached."""
        ...
    def revoke(self) -> None:
        """Synchronously disable this lease only, even with I/O pending."""
        ...


class Preview(NamedTuple):
    status: str
    payload: bytes | None = None


def _result(frame, limit, expected):
    reading._require(type(frame) is bytes and len(frame) <= limit)
    reply = reading._parse(frame)
    reading._fields(reply, "id result")
    reading._require(type(reply["id"]) is int and reply["id"] == expected)
    return reply["result"]


def _discard(task):
    if not task.cancelled():
        task.exception()  # Consume even a late failure without logging provider data.


class Meter:
    """One host generation on one event loop. Discard on account, plan or window change."""

    def __init__(self, *, account_id: str, plan_type: str, session: bool,
                 active: Callable[[], bool]):
        self._account, self._plan, self._session = account_id, plan_type, session
        self._active = active
        self._task = None
        self._closed = False
        self._rows = []
        self._view = Preview("unknown")
        self._wall = self._tick = 0

    def invalidate(self):
        """Terminal. Host calls on context loss, including switch away and back."""
        self._closed = True
        self._rows = []
        self._account = None
        self._view = Preview("changed")

    def _check(self):
        if self._closed:
            raise ValueError
        try:
            reading._require(self._active() is True)
        except Exception:
            self.invalidate()
            raise
        wall, tick = time.time_ns(), time.monotonic()
        if wall < self._wall or tick < self._tick:
            self.invalidate()
            raise ValueError
        self._wall, self._tick = wall, tick
        return wall // 1_000_000_000, tick

    def current(self) -> Preview:
        """Recheck before display. A returned value is a snapshot only."""
        if self._closed:
            return self._view
        try:
            now, tick = self._check()
            if self._rows and (now >= self._reset_at or tick >= self._reset_tick):
                self.invalidate()
                self._view = Preview("reset")
            elif self._view.payload and (now >= self._start + 120 or tick >= self._begin + 120):
                self._view = Preview("stale")
        except Exception:
            self.invalidate()
        return self._view

    async def _exchange(self, port, deadline):
        def guard():
            reading._require(self._task is asyncio.current_task())
            self._check()
            if asyncio.get_running_loop().time() >= deadline:
                raise TimeoutError

        guard()
        await port.send(_INIT, deadline=deadline)
        guard()
        init = _result(await port.receive(4096, deadline=deadline), 4096, 1)
        reading._fields(init, "userAgent codexHome platformFamily platformOs")
        reading._require(all(type(v) is str and v for v in init.values()))
        guard()
        await port.send(_READY, deadline=deadline)
        guard()
        await port.send(_READ, deadline=deadline)
        guard()
        data = _result(await port.receive(65536, deadline=deadline), 65536, 2)
        guard()
        reading._require(port.fresh() is True)
        windows = reading._windows(data, self._account, self._plan, self._start)
        reading._require(data["ordinaryUsageAllowed"] is True)
        reading._require(("session" in windows) is self._session)
        return [{"minutes": mins, "used": windows[k]["used"], "resetAt": windows[k]["resetsAt"]}
                for k, mins in (("weekly", 10080), ("session", 300)) if k in windows]

    async def read_once(self, port: Port, *, confirmed: bool = False) -> Preview:
        """A single explicit click. The caller clears its previous display before awaiting."""
        if self._task is not None:
            self.invalidate()
            try:
                port.revoke()
            except Exception:
                pass
            return self._view
        self.current()
        if not self._closed:
            self._view = Preview("unavailable")
        task = None
        try:
            loop = asyncio.get_running_loop()
            deadline = loop.time() + _SECONDS
            self._start, self._begin = self._check()
            reading._integer(self._start)
            reading._require(confirmed is True and type(self._session) is bool)
            reading._require(type(self._account) is str and 1 <= len(self._account) <= 256
                             and all("!" <= c <= "~" for c in self._account))
            reading._require(type(self._plan) is str and self._plan in ("plus", "pro"))
            self._task = task = loop.create_task(self._exchange(port, deadline))
            task.add_done_callback(_discard)
            done, _ = await asyncio.wait({task}, timeout=max(0, deadline - loop.time()))
            if not done or loop.time() >= deadline:
                raise TimeoutError
            reading._require(not task.cancelled())
            rows = task.result()
            self._check()
            if self._rows and any(a["resetAt"] != b["resetAt"] or a["used"] > b["used"]
                                  for a, b in zip(self._rows, rows, strict=True)):
                self.invalidate()
            else:
                self._reset_at = min(row["resetAt"] for row in rows)
                reset_tick = self._begin + (self._reset_at - self._start)
                self._reset_tick = min(self._reset_tick, reset_tick) if self._rows else reset_tick
                self._rows = rows
                payload = dict(openpool=1, kind="codex-windows", observedAt=self._start, windows=rows)
                self._view = Preview("ok", json.dumps(payload, separators=(",", ":")).encode("ascii"))
        except TimeoutError:
            self._view = Preview("timeout")
        except Exception:
            if not self._closed:
                self._view = Preview("unavailable")
        finally:
            if task and not task.done():
                task.cancel()
            try:
                port.revoke()
            except Exception:
                self.invalidate()
            self._task = None
        return self.current()
