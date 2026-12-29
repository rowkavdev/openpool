"""Local accounting for an independently verified, single-turn CLI completion."""
from agentkit import guard, usage


def _selected(raw, verified_single_turn):
    if verified_single_turn is not True:
        return None
    try:
        event = usage.decode(raw)
    except usage.UsageError:
        return None
    if event.keys() != {"type", "usage"} or event["type"] != "turn.completed":
        return None
    counters = event["usage"]
    if type(counters) is not dict or type(counters.get("cached_input_tokens")) is not int:
        return None
    # The registered codex-cli adapter checks the remaining fields, types and subset bounds.
    return counters


def finish(path, *, run_id, ended_at, completion, verified_single_turn):
    """Settle one protected codex-cli registration from the original final event bytes.

    The host must independently verify the sole complete turn of a fresh invocation.
    Preserve its original binding and completion timestamp on retries. No stream reads.
    """
    counters = _selected(completion, verified_single_turn)
    # Invalid finals must reach the guard too. A malformed redelivery of a settled
    # attempt restores a hold until a verified exact receipt is supplied.
    status = guard.deliver(path, run_id=run_id, counters=counters, ended_at=ended_at)
    total = counters["input_tokens"] + counters["output_tokens"]
    return {
        "status": status,
        "added": total if status == "recorded" else 0,
        "counts": {
            "input": counters["input_tokens"], "output": counters["output_tokens"],
            "total": total, "cached": counters["cached_input_tokens"],
            "cache_write": counters.get("cache_write_input_tokens"),
            "reasoning": counters.get("reasoning_output_tokens"),
        },
    }
