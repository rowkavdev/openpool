// A proposal only. The caller supplies README.md and regular paths at one commit.
(function () {
  "use strict";

  function invalid() {
    throw new TypeError("Expected a UTF-8 README.md and its regular file paths.");
  }

  function validate(text, paths) {
    if (typeof text !== "string" || text.length > 65536 ||
        /[\0-\x08\x0b\x0c\x0e-\x1f\x7f]|\r(?!\n)|[\ud800-\udfff]/u.test(text) ||
        !Array.isArray(paths) || paths.length > 5000) invalid();
    let bytes = 0;
    for (const char of text) {
      const n = char.codePointAt(0);
      bytes += n < 128 ? 1 : n < 2048 ? 2 : n < 65536 ? 3 : 4;
    }
    if (bytes > 65536) invalid();
    for (const path of paths) {
      if (typeof path !== "string" || !path || path.length > 4096 || path.includes("\0")) invalid();
    }
    if (!paths.includes("README.md")) invalid();
  }

  // Only plain path segments with an optional final .md. Never decode or
  // normalize a URL. Non-document files and directory names can veto edits.
  const plain = /^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*(?:\.md)?$/i;
  function index(paths) {
    const found = new Map();
    function put(key, value) {
      if (found.has(key) && found.get(key) !== value) value = null;
      found.set(key, value);
    }
    for (const path of paths) {
      if (path.length <= 240 && plain.test(path)) put(path.toLowerCase(), path);
    }
    for (const path of paths) {
      const parts = path.slice(0, 241).split("/");
      let prefix = "";
      for (const part of parts.slice(0, -1)) {
        if (!plain.test(part) || prefix.length + part.length > 240) break;
        prefix += part.toLowerCase();
        if (found.has(prefix) || found.has(prefix + ".md")) put(prefix, null);
        prefix += "/";
      }
    }
    return found;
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

  // Recognize uncomplicated, single-line links only. Any residual brackets
  // could belong to a nested label, reference definition or multi-line title.
  const link = /\[([^\[\]]*)\]\(([^()[\]]*)\)/g;
  function propose(readmeText, paths) {
    validate(readmeText, paths);
    const files = index(paths), exact = new Set(paths);
    const edits = [];
    const inExample = exampleGuard();
    let skipped = 0, fence = "", indent = null, end = null, uncertain = false;
    let htmlBlock = false;
    const lines = readmeText.split("\n");
    // The formatter also treats an indented first-line delimiter as possible
    // metadata. Keep this veto separate from the existing raw block state.
    const first = lines[0].trim();
    let possibleHeader = first === "---" || first === "+++";
    const output = lines.map((original, i) => {
      const bom = !i && original.startsWith("\uFEFF") ? 1 : 0;
      const line = original.slice(bom).replace(/\r$/, "");
      const example = inExample(line);
      if (possibleHeader && i && (line.trim() === first || line.trim() === "...")) possibleHeader = false;
      if (end) {
        if (end.test(line)) end = null;
        return original;
      }
      if (fence) {
        // An indented literal must not consume the next top-level opener.
        const close = line.match(/^([ \t]*)(`+|~+|:+|\$+)[ \t]*$/);
        if (close && close[2].startsWith(fence) &&
            (indent === null ? /^ {0,3}$/.test(close[1]) : close[1] === indent)) fence = "";
        return original;
      }
      if (!i && /^(---|\+\+\+)[ \t]*$/.test(line)) {
        end = line.startsWith("-") ? /^(---|\.\.\.)[ \t]*$/ : /^\+\+\+[ \t]*$/;
        return original;
      }
      // A block tag can close before the raw HTML block ends. Ignore even
      // fence markers in that block. Renderers differ on space-only breaks.
      if (/^[ \t]*$/.test(line)) {
        uncertain = htmlBlock && !!line;
        htmlBlock = false;
        return original;
      }
      htmlBlock ||= /^ {0,3}<\/?(?:div|p|details|table|section|h[1-6]|hr)(?=[ \t>]|\/>|$)/i.test(line);
      const open = !htmlBlock && line.match(/^([ \t]*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+)*)(`{3,}|~{3,}|:{3,}|\${2,})/);
      if (open) {
        // A list's unindented marker can begin a separate example.
        indent = /^ {0,3}$/.test(open[1]) ? null : open[1].replace(/[^ \t]/g, " ");
        fence = open[2];
        if (fence[0] === "$" && line.slice(open[0].length).trimEnd().endsWith(fence)) fence = "";
        return original;
      }
      if (line.includes("`") && /[<>]/.test(line)) uncertain = true;

      const raw = line.match(/<(pre|script|style|textarea|code|div|details|table|section|a|p)(?=[\s>]|$)/i);
      if (line.includes("<!--")) {
        if (line.lastIndexOf("<!--") > line.lastIndexOf("-->")) end = /-->/;
        return original;
      }
      if (line.includes("<![CDATA[")) {
        if (!line.includes("]]>")) end = /\]\]>/;
        return original;
      }
      if (raw) {
        const close = new RegExp("</" + raw[1] + "\\s*>", "i");
        if (!close.test(line)) end = close;
        return original;
      }
      if (/[<>{}]/.test(line)) { uncertain = true; return original; }
      if (htmlBlock || uncertain) return original;

      // Mask complete code spans without changing offsets. Refuse an open
      // span or ambiguous escape context until the next paragraph.
      let start = 0, ticks = 0, masked = "";
      for (const run of line.matchAll(/`+/g)) {
        if (!ticks) {
          masked += line.slice(start, run.index);
          start = run.index;
          ticks = run[0].length;
        } else if (run[0].length === ticks) {
          ticks = 0;
          const next = run.index + run[0].length;
          masked += "\0".repeat(next - start);
          start = next;
        }
      }
      masked += line.slice(start);
      // Hide complete linked badges and references. Preserve offsets and never
      // treat the second half of [label][ref] as an editable label.
      if (masked.includes("$")) { uncertain = true; return original; }
      masked = masked.replace(/\[!\[[^\[\]]*\]\([^()[\]]*\)\]\([^()[\]]*\)|\[[^\[\]]+\]\[[^\[\]]*\](?!\()/g,
        token => "\0".repeat(token.length));
      if (ticks || /[\[\]]/.test(masked.replace(link, "")) || (line.includes("\\") && line.includes("`"))) {
        uncertain = true;
        return original;
      }
      if (possibleHeader || example || /^(?: {4}| {0,3}\t)/.test(line) ||
          line.includes("\\") || /\p{Bidi_Control}/u.test(line)) return original;
      let result = "", cursor = 0;
      for (const match of masked.matchAll(link)) {
        const [, label, target] = match;
        if (match.index && !/[\s()|*~_]/.test(masked[match.index - 1])) continue;
        if (!label.trim() || target.includes("\0")) continue;
        if (label.includes("\0") &&
            !/^`[A-Za-z0-9_./-]+`$/.test(line.slice(match.index + 1, match.index + 1 + label.length))) continue;
        if (target.length > 256 || /[^\t\x20-\x7e]/.test(target)) continue;
        const from = target.trim();
        const dot = from.startsWith("./") ? "./" : "";
        const path = from.slice(dot.length);
        if (path.length > 240 || !plain.test(path)) continue;
        const key = path.toLowerCase();
        if (exact.has(path)) continue;
        const md = key.endsWith(".md");
        const file = !md && files.has(key) ? null : files.get(md ? key : key + ".md");
        if (!file || edits.length === 10) { skipped++; continue; }
        const to = dot + file;
        const offset = bom + match.index + label.length + 3 + target.indexOf(from);
        result += original.slice(cursor, offset) + to;
        cursor = offset + from.length;
        edits.push({line: i + 1, from, to});
      }
      return result + original.slice(cursor);
    });
    return {before: readmeText, after: output.join("\n"), edits, skipped};
  }

  window.PoolRepair = Object.freeze({propose});
})();
