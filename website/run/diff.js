(() => {
  "use strict";

  function requireThat(ok, message) {
    if (!ok) throw new TypeError(message);
  }

  // Inspect own data properties only. No coercion or caller-provided accessors.
  function fields(record, names) {
    const plain = record && typeof record === "object" && !Array.isArray(record);
    const proto = plain && Object.getPrototypeOf(record);
    requireThat(plain && (!proto || !Object.getPrototypeOf(proto)) &&
      Reflect.ownKeys(record).length === names.length, "Expected a plain README repair record.");
    return names.map(name => {
      const d = Object.getOwnPropertyDescriptor(record, name);
      requireThat(d?.enumerable && Object.hasOwn(d, "value"), "Missing or invalid repair field.");
      return d.value;
    });
  }

  function documentLines(text, limit) {
    requireThat(typeof text === "string" && text.length > 0 && text.length <= limit &&
      !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ud800-\udfff]|\r(?!\n)/u.test(text),
      "Expected valid UTF-8 README text.");
    let bytes = 0;
    for (const char of text) {
      const n = char.codePointAt(0);
      bytes += n < 128 ? 1 : n < 2048 ? 2 : n < 65536 ? 3 : 4;
    }
    requireThat(bytes <= limit, "README exceeds the repair limit.");
    // Each line owns its terminator, if present.
    return text.match(/[^\n]*\n|[^\n]+$/g);
  }

  function target(from, to) {
    const plain = /^(?:\.\/)?[a-z0-9_-]+(?:\/[a-z0-9_-]+)*(?:\.md)?$/i;
    for (const s of [from, to]) {
      if (typeof s !== "string" || s.length > (s.startsWith("./") ? 242 : 240) || !plain.test(s)) return false;
    }
    return from !== to && to.toLowerCase() === from.toLowerCase() + (/\.md$/i.test(from) ? "" : ".md");
  }

  // Veto only. The two standalone scripts keep this scan private. A marker
  // that ends a list can start a new fence instead of closing the old one.
  function exampleGuard() {
    const columns = [], item = /(?:[-+*]|\d{1,9}[.)])(?=[ \t])/y;
    let fence = "", base = 0, raw = false, reference = false;
    return line => {
      let pos = 0, col = 0;
      function spaces() {
        while (line[pos] === " " || line[pos] === "\t") {
          col += line[pos++] === " " ? 1 : 4 - col % 4;
        }
      }
      spaces();
      if (pos === line.length) {
        raw = reference = false;
        return true;
      }
      if (fence) {
        if (col >= base) {
          const tail = col <= base + 3 && /^(\x60+|~+)[ \t]*$/.exec(line.slice(pos));
          if (tail && tail[1].startsWith(fence)) fence = "";
          return true;
        }
        fence = ""; // Dedent leaves the enclosing item. Reconsider this line.
      }
      if (raw) return true;
      while (columns.length && col < columns.at(-1)) columns.pop();
      if (col >= (columns.at(-1) || 0) + 4) return true;
      for (;;) {
        item.lastIndex = pos;
        if (!item.test(line)) break;
        col += item.lastIndex - pos;
        pos = item.lastIndex;
        const end = col;
        spaces();
        // Five or more columns after a marker introduce indented code.
        if (col - end > 4) {
          columns.push(end + 1);
          return true;
        }
        columns.push(col);
      }
      const body = line.slice(pos);
      if (/^<\/?(?:div|p|details|table|section|h[1-6]|hr|title|aside|blockquote)(?=[ \t>]|\/>|$)/i.test(body)) raw = true;
      if (/^\[[^\[\]]+\]:/.test(body)) reference = true;
      const open = /^(\x60{3,}|~{3,})/.exec(body);
      // A backtick in the info string disqualifies a backtick opener.
      if (open && (open[1][0] === "~" || !body.includes("\x60", open[1].length))) {
        fence = open[1];
        base = columns.at(-1) || 0;
      }
      return raw || reference || !!fence;
    };
  }

  // Reject obvious literals. The caller still needs PoolRepair's Markdown
  // and tree checks; a diff record alone cannot establish file existence.
  function literal(lines, end) {
    let close, ticks = 0;
    let htmlBlock = false, spacedBreak = false;
    for (let i = 0; i <= end; i++) {
      const raw = lines[i].replace(/\r?\n$/, "").replace(/^\uFEFF/, "");
      const s = raw.trim();
      if (close) {
        if (i === end) return true;
        if (close(s, raw)) close = null;
        continue;
      }
      // Block HTML continues past a closing tag to the next blank line.
      if (/^[ \t]*$/.test(raw)) {
        spacedBreak = htmlBlock && !!raw;
        htmlBlock = false;
      }
      htmlBlock ||= /^ {0,3}<\/?(?:div|p|details|table|section|h[1-6]|hr)(?=[ \t>]|\/>|$)/i.test(raw);
      const fence = !htmlBlock && /^([ \t]*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+)*)(`{3,}|~{3,}|:{3,}|\${2,})/.exec(raw);
      const tag = /<(pre|script|style|textarea|code|div|details|table|section|a|p)(?=\s|>|$)/i.exec(s)?.[1];
      if (i === 0 && (s === "---" || s === "+++")) close = t => t === s || t === "...";
      else if (fence) {
        const [, prefix, marker] = fence;
        if (marker[0] === "$" && raw.slice(fence[0].length).trimEnd().endsWith(marker)) continue;
        const indent = /^ {0,3}$/.test(prefix) ? null : prefix.replace(/[^ \t]/g, " ");
        close = (_, line) => {
          const tail = /^([ \t]*)(`+|~+|:+|\$+)[ \t]*$/.exec(line);
          return tail && tail[2].startsWith(marker) &&
            (indent === null ? /^ {0,3}$/.test(tail[1]) : tail[1] === indent);
        };
      }
      else if (s.lastIndexOf("<!--") > s.lastIndexOf("-->")) close = t => t.includes("-->");
      else if (s.includes("<![CDATA[") && !s.includes("]]>")) close = t => t.includes("]]>");
      else if (tag) {
        const endTag = new RegExp("</"+tag+"\\s*>", "i");
        if (!endTag.test(s)) close = t => endTag.test(t);
        else if (i === end) return true;
      }
      else if (i === end) return htmlBlock || spacedBreak || !!ticks || /^(?: {4}| *\t)|[<>{}\\]|\p{Bidi_Control}/u.test(lines[i]);
      else if (!s) ticks = 0;
      else for (const mark of s.match(/\x60+/g) || []) {
        if (!ticks || ticks === mark.length) ticks = ticks ? 0 : mark.length;
      }
    }
    return !!close;
  }

  // Locate the actual mismatch, not the first occurrence of a repeated path.
  function verifyLine(line, next, edits) {
    // Mask complete code spans, retaining UTF-16 offsets even around emoji.
    const masked = line.split("");
    let opener;
    for (const run of line.matchAll(/\x60+/g)) {
      if (!opener) opener = run;
      else if (run[0] === opener[0]) {
        masked.fill("\0", opener.index, run.index+run[0].length);
        opener = null;
      }
    }
    const visible = masked.join("").replace(/\[!\[[^\[\]]*\]\([^()[\]]*\)\]\([^()[\]]*\)|\[[^\[\]]+\]\[[^\[\]]*\](?!\()/g,
      token => "\0".repeat(token.length));
    requireThat(!opener && !visible.includes("$") && !/[\[\]]/.test(visible.replace(/\[[^\[\]]*\]\([^()[\]]*\)/g, "")),
      "Uncertain link context.");
    let a = 0, b = 0;
    for (const {from, to} of edits) {
      const start = a;
      while (a < line.length && line[a] === next[b]) { a++; b++; }
      let common = 0;
      while (from[common] === to[common]) common++;
      a -= common;
      b -= common;
      const label = /\[([^\[\]\r\n]+)\]\(([ \t]*)$/.exec(visible.slice(0, a));
      const tail = /^([ \t]*)\)/.exec(line.slice(a+from.length));
      requireThat(a >= start && line.startsWith(from, a) && next.startsWith(to, b) &&
        label && label[1].trim() && (!label[1].includes("\0") ||
          /^`[A-Za-z0-9_./-]+`$/.test(line.slice(label.index+1, label.index+1+label[1].length))) &&
        (!label.index || /[\s()|*~_]/.test(visible[label.index-1])) &&
        tail && label[2].length+from.length+tail[1].length <= 256,
        "Expected only the declared inline link targets.");
      a += from.length;
      b += to.length;
    }
    return line.slice(a) === next.slice(b);
  }

  function create(change) {
    const [before, after, edits, skipped] = fields(change, ["before","after","edits","skipped"]);
    const count = Array.isArray(edits) && Object.getOwnPropertyDescriptor(edits, "length")?.value;
    requireThat(Number.isInteger(count) && count >= 1 && count <= 10 &&
      Reflect.ownKeys(edits).length === count+1 &&
      Number.isSafeInteger(skipped) && skipped >= 0 && skipped <= 65536, "Invalid repair counts.");
    const old = documentLines(before, 65536), next = documentLines(after, 65536 + 3*count);
    requireThat(before !== after && old.length === next.length, "Expected only inline link changes.");

    const changes = new Map(), targets = new Map();
    for (let i = 0; i < count; i++) {
      const d = Object.getOwnPropertyDescriptor(edits, i);
      const [line, from, to] = fields(d?.enumerable && d.value, ["line","from","to"]);
      requireThat(Number.isInteger(line) && line >= 1 && line <= old.length && target(from, to),
        "Invalid README target or line number.");
      const key = to.replace(/^\.\//, "").toLowerCase(), dest = to.replace(/^\.\//, "");
      requireThat(!targets.has(key) || targets.get(key) === dest, "Conflicting link replacements.");
      targets.set(key, dest);
      if (!changes.has(line-1)) changes.set(line-1, []);
      changes.get(line-1).push({from, to});
    }

    const ranges = [];
    const inExample = exampleGuard();
    for (let i = 0; i < old.length; i++) {
      const group = changes.get(i);
      const raw = old[i].replace(/\r?\n$/, "");
      const example = inExample(i ? raw : raw.replace(/^\uFEFF/, ""));
      requireThat(group ? !example && !literal(old, i) && verifyLine(old[i], next[i], group) : old[i] === next[i],
        "README differs outside the declared edits.");
      if (!group) continue;
      const start = Math.max(0, i-3), end = Math.min(old.length, i+4);
      const last = ranges.at(-1);
      if (last && start <= last.end) last.end = end;
      else ranges.push({start, end});
    }

    let patch = "diff --git a/README.md b/README.md\n--- a/README.md\n+++ b/README.md\n";
    function emit(prefix, line) {
      patch += prefix + line;
      if (!line.endsWith("\n")) patch += "\n\\ No newline at end of file\n";
    }
    for (const {start, end} of ranges) {
      const span = (start+1) + "," + (end-start);
      patch += "@@ -" + span + " +" + span + " @@\n";
      for (let i = start; i < end;) {
        if (!changes.has(i)) emit(" ", old[i++]);
        else {
          const first = i;
          while (i < end && changes.has(i)) emit("-", old[i++]);
          for (let j = first; j < i; j++) emit("+", next[j]);
        }
      }
    }
    return patch;
  }

  window.PoolDiff = Object.freeze({create});
})();
