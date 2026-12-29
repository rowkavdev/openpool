"""Import a final, host-selected usage object into the local token ledger."""
from collections.abc import Mapping

from . import usage as ledger


# Only named counters cross into the ledger. Values of ignored fields are never read.
_RESPONSE = {
    "input_tokens": None, "output_tokens": None, "total_tokens": None,
    "input_tokens_details": {
        "cached_tokens": None, "cache_write_tokens": None,
        "cache_write_tokens_details": {"ttl_12h_tokens": None, "ttl_30m_tokens": None},
    },
    "output_tokens_details": {"reasoning_tokens": None},
}
_TURN = dict.fromkeys(("input_tokens", "output_tokens", "cached_input_tokens",
                       "cache_write_input_tokens", "reasoning_output_tokens"))
_MESSAGE = dict.fromkeys(("input_tokens", "output_tokens", "cache_creation_input_tokens",
                          "cache_read_input_tokens"))
_MESSAGE_EXTRAS = frozenset({"cache_creation", "inference_geo", "output_tokens_details",
                             "server_tool_use", "service_tier", "speed"})


def _fields(obj):
    if isinstance(obj, Mapping):
        return obj.keys(), obj.__getitem__
    # Honour explicit fields on Pydantic v2 and v1. Defaults can look like measured zeros.
    names = getattr(obj, "model_fields_set", None)
    if names is None:
        names = getattr(obj, "__fields_set__", None)
    if names is None:
        names = object.__getattribute__(obj, "__dict__").keys()
    return names, lambda key: getattr(obj, key)


def _select(obj, spec, ignored=frozenset()):
    names, read = _fields(obj)
    if len(names) > len(spec) + len(ignored):
        raise ValueError
    if any(type(k) is not str or (k not in spec and k not in ignored) for k in names):
        raise ValueError
    selected = {}
    for key, nested in spec.items():
        if key in names:
            value = read(key)
            if value is not None and nested is not None:
                value = _select(value, nested)
            selected[key] = value
    return selected


def _counters(source, usage):
    # A failing accessor may include private context in its exception.
    try:
        if source == "openai-responses":
            return _select(usage, _RESPONSE)
        if source == "anthropic-messages":
            return _select(usage, _MESSAGE, _MESSAGE_EXTRAS)
        if source == "codex-cli" and isinstance(usage, Mapping):
            turn = _select(usage, _TURN)
            # Two bare counts alone could be incomplete Messages input excluding cache.
            if turn.keys() - {"input_tokens", "output_tokens"}:
                return turn
    except Exception:
        pass
    raise ledger.UsageError("invalid_usage")


def check_attempt(path, *, source, run_id, model, issue, effort=None):
    """Reject an invalid binding or an already recorded ID before a new attempt.

    This read is not a reservation. Serialize registration at the host. Redeliver
    final counters using record_response directly with the original attempt ID.
    """
    if type(source) is not str or source not in ("openai-responses", "anthropic-messages", "codex-cli"):
        raise ledger.UsageError("invalid_usage")
    ledger._attempt_meta(dict(source=source, run_id=run_id, model=model, issue=issue, effort=effort))
    with ledger._ledger(path, False) as db:
        if db.execute("SELECT 1 FROM runs WHERE run_id=?", (run_id,)).fetchone():
            raise ledger.UsageError("attempt_reused")


def record_response(path, *, source, usage, run_id, ended_at, model, issue, effort=None):
    """Record one final usage observation in an existing ledger. Reuse the same metadata on delivery retries.

    Pass only Responses or Messages .usage, or a Codex turn.completed usage mapping.
    The trusted host supplies the source, observed UTC time and stable local ID.
    Returns 'recorded' or 'duplicate'. Any failure must be handled by the host.
    """
    if type(source) is not str:
        raise ledger.UsageError("invalid_usage")
    envelope = dict(source=source, usage=_counters(source, usage), run_id=run_id,
                    ended_at=ended_at, model=model, issue=issue, effort=effort)
    return ledger.record(path, envelope, create=False)
