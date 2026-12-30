"use strict";

// Advisory only. The caller binds the source and invalidates earlier readings on failure.
window.PoolBudget = (() => {
  const minutes = [10080, 300];
  const labels = ["Weekly", "Session"];
  const format = "Paste only the redacted OpenPool Codex windows JSON. Remove extra or repeated fields.";
  const order = "Supply the weekly window first, followed by a five-hour session only if present.";
  const amounts = "Choose one whole point amount per window, from zero up to the unused percentage.";
  const time = "Check the clock and use whole epoch seconds for the observation and resets.";

  // Expose only our own errors, never raw JSON, field names or exception messages.
  // Looking up an exception by identity avoids reading a caller-supplied object.
  const hints = new WeakMap();
  class Hold {
    constructor(message) { hints.set(this, message); }
  }
  function safe(error) {
    return new TypeError(hints.get(error) ?? format);
  }
  function whole(n) {
    return Number.isSafeInteger(n) && n >= 0 && !Object.is(n, -0);
  }
  function field(obj, key, hint) {
    const entry = Object.getOwnPropertyDescriptor(obj, key);
    if (!entry?.enumerable || !Object.hasOwn(entry, "value")) throw new Hold(hint);
    return entry.value;
  }
  function record(obj, names) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj) ||
        Reflect.ownKeys(obj).length !== names.length) throw new Hold(format);
    return Object.fromEntries(names.map(k => [k, field(obj, k, format)]));
  }
  function list(input, n, hint) {
    if (!Array.isArray(input) || input.length !== n || Reflect.ownKeys(input).length !== n + 1)
      throw new Hold(hint);
    return Array.from({length:n}, (_, i) => field(input, i, hint));
  }
  function freeze(data) {
    data.windows.forEach(Object.freeze);
    Object.freeze(data.windows);
    return Object.freeze(data);
  }

  // Plans can span many readings, but only a fresh reading can release a suggestion.
  function validate(value, now, isPlan = false) {
    const data = record(value, isPlan ? ["observedAt","windows"] : ["openpool","kind","observedAt","windows"]);
    if (!isPlan && (data.openpool !== 1 || data.kind !== "codex-windows")) throw new Hold(format);
    const {observedAt: at, windows} = data;
    if (!whole(now) || !whole(at) || at > now) throw new Hold(time);
    if (!isPlan && now - at >= 120) throw new Hold("Reading expired. Get a new reading less than two minutes old.");
    if (!Array.isArray(windows) || ![1, 2].includes(windows.length)) throw new Hold(order);
    const keys = isPlan ? ["minutes","start","ceiling","resetAt"] : ["minutes","used","resetAt"];
    data.windows = list(windows, windows.length, order).map((raw, i) => {
      const row = record(raw, keys);
      if (row.minutes !== minutes[i]) throw new Hold(order);
      if (!whole(row.resetAt)) throw new Hold(time);
      if (row.resetAt <= now) throw new Hold(labels[i] + " reset reached. Start again with a new reading.");
      // Allow one minute for a rounded reset, measured from the observation, not the paste.
      if (row.resetAt - at > row.minutes * 60 + 60)
        throw new Hold(labels[i] + " reset is too far ahead. Check the time and get a new reading.");
      if (isPlan) {
        if (!whole(row.start) || !whole(row.ceiling) || row.start > row.ceiling || row.ceiling > 100)
          throw new Hold("Start a new budget with valid ceilings.");
      } else if (!whole(row.used) || row.used > 100) {
        throw new Hold("Use whole percentages from 0 to 100 for each reading.");
      }
      return row;
    });
    return data;
  }

  function parse(text, now) {
    try {
      if (typeof text !== "string") throw new Hold(format);
      if (text.length > 2048) throw new Hold("Use just the redacted Codex windows, up to 2,048 characters.");
      const data = JSON.parse(text);
      // All allowed names and literals are plain ASCII without spaces. A round trip
      // catches duplicate fields, escaped aliases and decimals rounded by JSON.parse.
      if (JSON.stringify(data) !== text.replace(/[ \r\n\t]/g, "")) throw new Hold(format);
      return freeze(validate(data, now));
    } catch (error) { throw safe(error); }
  }

  function begin(reading, offered, now) {
    try {
      const data = validate(reading, now);
      const points = list(offered, data.windows.length, amounts);
      const windows = data.windows.map(({minutes, used, resetAt}, i) => {
        if (!whole(points[i]) || points[i] > 100 - used) throw new Hold(amounts);
        return {minutes, start:used, ceiling:used + points[i], resetAt};
      });
      return freeze({observedAt:data.observedAt, windows});
    } catch (error) { throw safe(error); }
  }

  function check(plan, reading, now) {
    try {
      const budget = validate(plan, now, true);
      const fresh = validate(reading, now);
      if (fresh.observedAt < budget.observedAt) throw new Hold("Get a reading taken since the budget began.");
      if (fresh.windows.length !== budget.windows.length)
        throw new Hold("The available windows changed. Review a new budget.");
      const left = budget.windows.map((row, i) => {
        const {used, resetAt} = fresh.windows[i];
        if (resetAt !== row.resetAt) throw new Hold(labels[i] + " reset changed. Review a new budget.");
        if (used < row.start) throw new Hold(labels[i] + " use fell. Check the source and start again.");
        return Math.max(0, row.ceiling - used);
      });
      const i = left.indexOf(0);
      if (i === -1) return {ok:true, reason:"", left};
      const row = budget.windows[i];
      const reason = row.start === row.ceiling ? " budget paused at zero points." : " ceiling reached.";
      return {ok:false, reason:labels[i] + reason, left};
    } catch (error) { return {ok:false, reason:safe(error).message, left:[]}; }
  }

  return Object.freeze({parse, begin, check});
})();
