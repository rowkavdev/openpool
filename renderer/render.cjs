"use strict";

// Adapted from GH Stats. See LICENSE and src/assets/fonts/OFL.txt.
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const FONT_FILES = ["NotoSans-Regular.ttf", "NotoSans-Bold.ttf"].map((name) =>
  join(__dirname, "src", "assets", "fonts", name)
);

function escapeXml(str) {
  return str.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}
function sanitizeUsername(username) {
  const clean = username.trim();
  if (/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$/.test(clean)) {
    return clean;
  }
  return null;
}
function formatNumber(num) {
  return num.toLocaleString("en-US");
}

// src/lib/releases/model.ts
function repository(value) {
  const [owner, name, ...tail] = value.split("/");
  return !tail.length && !!owner && sanitizeUsername(owner) === owner && !!name && /^[A-Za-z0-9._-]{1,100}$/.test(name) && name !== "." && name !== "..";
}
// src/lib/openpool/model.ts
const sizes = {
  badge: [256, 40],
  compact: [420, 156],
  wide: [720, 168],
  poster: [640, 360]
};
const palettes = ["light", "dark", "midnight", "mono"];
const counters = ["available", "claimed", "merged", "contributors", "projects"];
const byteLimit = 4096;
function subject(kind, slug) {
  if (kind === "repo" && repository(slug)) return { kind, slug };
  if (kind === "contributor" && sanitizeUsername(slug) === slug) return { kind, slug };
  return null;
}
function options(layout, theme, format) {
  if (!Object.hasOwn(sizes, layout) || !palettes.includes(theme) || format !== "svg" && format !== "png")
    return null;
  return { layout, theme, format };
}
function parseMetrics(bytes) {
  if (bytes.length > byteLimit) throw Error("Oversize record");
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const m = JSON.parse(text);
  if (/"\s*:\s*(?:-|[0-9]+[.eE])/.test(text) || !m || typeof m !== "object" || Array.isArray(m) || m.schema !== 1 || Object.keys(m).length !== 9 || text.match(/"\s*:/g)?.length !== 9 || typeof m.slug !== "string" || !subject(m.kind, m.slug) || typeof m.asOf !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(m.asOf) || new Date(m.asOf).toISOString() !== m.asOf.slice(0, -1) + ".000Z")
    throw Error("Invalid record");
  for (const key of counters) {
    const n = m[key];
    if (n !== null && (!Number.isSafeInteger(n) || n < 0)) throw Error("Invalid count");
  }
  const repo = m.kind === "repo";
  if (repo ? m.projects !== null : m.claimed !== null || m.available !== null || m.contributors !== null)
    throw Error("Wrong kind");
  const distinct = repo ? m.contributors : m.projects;
  if (distinct !== null && m.merged !== null && (distinct > m.merged || distinct === 0 && m.merged !== 0))
    throw Error("Inconsistent counts");
  return m;
}

function rasteriseSvg(svg, width) {
  const { Resvg } = require("@resvg/resvg-js");
  const resvg = new Resvg(svg, {
    fitTo: { mode: "width", value: width },
    font: {
      loadSystemFonts: false,
      fontFiles: FONT_FILES,
      defaultFontFamily: "Noto Sans",
      sansSerifFamily: "Noto Sans"
    }
  });
  return resvg.render();
}

const colors = {
  light: { bg: "#ffffff", text: "#1f2328", quiet: "#59636e", border: "#d0d7de", accent: "#0969da" },
  dark: { bg: "#0d1117", text: "#f0f6fc", quiet: "#9da7b1", border: "#30363d", accent: "#58a6ff" },
  midnight: { bg: "#151926", text: "#f1f2f8", quiet: "#a6aec3", border: "#343b50", accent: "#b6b7ed" },
  mono: { bg: "#f7f7f6", text: "#202020", quiet: "#595959", border: "#d0d0ce", accent: "#202020" }
};
function display(n) {
  return n === null ? "Unknown" : formatNumber(n);
}
function short(n) {
  if (n === null || n < 1e4) return display(n);
  for (const [power, suffix] of [
    [15, "Q"],
    [12, "T"],
    [9, "B"],
    [6, "M"],
    [3, "k"]
  ]) {
    const unit = 10 ** power;
    if (n >= unit) return Math.floor(n / unit) + suffix + (n % unit ? "+" : "");
  }
  return display(n);
}
// Advance estimates for the identifier alphabet, in hundredths of an em.
// Rounded up for Noto Sans, Segoe UI and Arial, with room for font substitution.
// Text stays selectable. The accessible name always contains the full identifier.
function widthEm(value) {
  let sum = 0;
  for (const c of value) {
    if ("ijl.".includes(c)) sum += 33;
    else if ("If-".includes(c)) sum += 42;
    else if ("rt/".includes(c)) sum += 47;
    else if ("cszvy_J0123456789".includes(c)) sum += 60;
    else if ("MWm@…".includes(c)) sum += 104;
    else if (c === "w") sum += 89;
    else if ("abdeghknopquxEFLPSTVXYZ".includes(c)) sum += 69;
    else sum += 84;
  }
  return sum / 100;
}

function fit(value, space, size, minimum) {
  const width = widthEm(value);
  if (width * minimum <= space) {
    return { text: value, size: Math.min(size, Math.floor(space / width)) };
  }
  // Preserve the two ends, especially version numbers and suffixes.
  for (let n = value.length - 2; n >= 3; n--) {
    const tail = Math.floor(n * 0.42);
    const text = value.slice(0, n - tail) + "…" + value.slice(-tail);
    if (widthEm(text) * minimum <= space) return { text, size: minimum };
  }
  return { text: "…", size: minimum };
}

function renderCard(m, { layout, theme }) {
  const [width, height] = sizes[layout], c = colors[theme], repo = m.kind === "repo";
  const name = repo ? m.slug : "@" + m.slug;
  const summary = repo ? `Candidate issues ${display(m.available)}, claimed ${display(m.claimed)}, merged PRs ${display(m.merged)}, contributors ${display(m.contributors)}. Candidate labels do not grant permission.` : `Merged PRs ${display(m.merged)}, projects ${display(m.projects)}.`;
  const description = `${name}. ${summary} Snapshot ${m.asOf}.`;
  const date = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC"
  }).format(new Date(m.asOf));
  const t = (x, y, size, value, fill = c.text, weight = 700, anchor = "start") => `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}" fill="${fill}">${escapeXml(value)}</text>`;
  const rule = (x, y, w, h = 1) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${c.border}"/>`;
  const label = (x, y, size, value, anchor = "start") => t(x, y, size, value, c.quiet, 400, anchor);
  const title = (x, y, value, space, size, min) => {
    const fitted = fit(value, space, size, min);
    return t(x, y, fitted.size, fitted.text);
  };
  // When a repository needs two lines, move the owner beside the brand and
  // let the repository name use the entire row below. Never cut across the slash.
  const split = repo && widthEm(name) * (layout === "compact" ? 19 : layout === "wide" ? 21 : 30) >
    (layout === "compact" ? 280 : layout === "wide" ? 548 : 570);
  const [owner, project] = name.split("/");
  const ownerLine = (x, y, size, space) =>
    label(x, y, size, fit(owner, space - size, size, size).text + "/");
  const number = (x, y, n, size, primary, anchor = "start") => n === null ? label(x, y, Math.min(18, size * 0.56), "Unknown", anchor) : t(x, y, size, short(n), primary ? c.accent : c.text, 700, anchor);
  const metric = (x, y, n, caption, primary = false, size = 32) => number(x, y, n, size, primary) + label(x, y + (size > 40 ? 46 : size > 32 ? 32 : 27), size > 40 ? 21 : 16, caption);
  const main2 = repo ? m.available : m.merged;
  const second = repo ? m.merged : m.projects;
  const empty = [m.merged, m.available, m.claimed, m.contributors, m.projects].every((n) => n === null);
  const note = "Public metrics unavailable";
  let body = "";
  switch (layout) {
    case "badge": {
      const units = repo ? main2 === 1 ? "candidate issue" : "candidate issues" : main2 === 1 ? "merged PR" : "merged PRs";
      const message = main2 === null ? repo ? "Issues unknown" : "PRs unknown" : short(main2) + " " + units;
      body = t(49, 25, 15, "OpenPool", c.text, 700, "middle") + rule(97, 9, 1, 22) + t(176, 25, message.length > 19 ? 12 : 14, message, c.accent, 700, "middle");
      break;
    }
    case "compact": {
      body = split
        ? ownerLine(22, 20, 13, 280) + label(398, 20, 13, "OpenPool", "end") +
          title(22, 44, project, 376, 20, 17)
        : title(22, 39, name, 280, 22, 19) + label(398, 37, 14, "OpenPool", "end");
      body += rule(22, 57, 376);
      if (main2 === null && second === null) body += label(22, 109, 17, note);
      else
        body += metric(22, 103, main2, repo ? "Candidate issues" : "Merged PRs", true) + metric(221, 103, second, repo ? "Merged PRs" : "Projects");
      break;
    }
    case "wide": {
      if (repo) {
        body = split
          ? ownerLine(28, 22, 14, 548) + label(692, 22, 14, "OpenPool", "end") +
            title(28, 50, project, 664, 23, 20)
          : title(28, 45, name, 548, 25, 21) + label(692, 43, 16, "OpenPool", "end");
        body += rule(28, 64, 664);
        body += empty ? label(28, 121, 19, note) : metric(28, 115, m.available, "Candidate issues", true) + metric(212, 115, m.claimed, "Claimed issues") + metric(390, 115, m.merged, "Merged PRs") + metric(557, 115, m.contributors, "Contributors");
      } else {
        body = title(30, 81, name, 282, 29, 22) + label(30, 112, 16, "OpenPool contributor") + rule(334, 36, 1, 96);
        body += empty ? label(368, 91, 19, note) : metric(375, 88, m.merged, "Merged PRs", true, 38) + metric(554, 88, m.projects, "Projects", false, 38);
      }
      break;
    }
    case "poster": {
      body = split
        ? ownerLine(34, 43, 17, 369) + label(606, 43, 17, "OpenPool repository", "end") +
          title(34, 93, project, 570, 36, 28)
        : label(34, 43, 17, repo ? "OpenPool repository" : "OpenPool contributor") +
          title(34, 93, name, 570, 36, 30);
      body += rule(34, 119, 572);
      if (empty) body += label(34, 213, 23, note);
      else if (repo) {
        const rows = [
          ["Candidate issues", m.available],
          ["Claimed issues", m.claimed],
          ["Merged PRs", m.merged],
          ["Contributors", m.contributors]
        ];
        for (const [i, [caption, n]] of rows.entries()) {
          const y = 162 + i * 43;
          body += t(34, y, 21, caption, c.text, 400) + number(606, y, n, 23, i === 0, "end");
        }
      } else {
        body += metric(34, 222, m.merged, "Merged PRs", true, 62) + metric(333, 222, m.projects, "Projects", false, 62);
      }
      body += label(34, 333, 15, "As of " + date + " UTC");
      break;
    }
  }
  const radius = layout === "badge" ? 7 : 12;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml("OpenPool \xB7 " + description)}"><title>${escapeXml("OpenPool \xB7 " + name)}</title><desc>${escapeXml(description)}</desc><rect x=".5" y=".5" width="${width - 1}" height="${height - 1}" rx="${radius}" fill="${c.bg}" stroke="${c.border}"/><g font-family="Noto Sans, Segoe UI, Arial, sans-serif" font-variant="tabular-nums">${body}</g></svg>`;
}

// src/lib/openpool/image.ts
function renderImage(m, opts) {
  const svg = renderCard(m, opts);
  if (opts.format === "svg") return Buffer.from(svg);
  if (!FONT_FILES.every((path) => existsSync(path))) throw Error("Missing font");
  const [w, h] = sizes[opts.layout];
  const image = rasteriseSvg(svg, w);
  if (image.width !== w || image.height !== h) throw Error("Image bounds");
  return image.asPng();
}

// scripts/openpool.ts
async function main() {
  const args = process.argv.slice(2);
  const batch = args[0] === "--batch-v1";
  const styles = batch ? args.slice(1) : [args.join(":")];
  if (!batch && args.length !== 3) throw Error();
  if (batch && (styles.length < 2 || styles.length > 6 || new Set(styles).size !== styles.length)) throw Error();
  const jobs = styles.map(style => {
    const parts = style.split(":");
    const opts = parts.length === 3 && options(...parts);
    if (!opts) throw Error();
    return opts;
  });
  if (jobs.some(job => job.format !== jobs[0].format)) throw Error();
  const chunks = [];
  let length = 0;
  for await (const chunk of process.stdin) {
    length += chunk.length;
    if (length > byteLimit) throw Error();
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  const record = parseMetrics(bytes);
  if (!batch) return process.stdout.write(renderImage(record, jobs[0]));
  const { createHash } = require("node:crypto");
  for (const [i, job] of jobs.entries()) {
    const image = renderImage(record, job);
    if (!image.length || image.length > 1024 * 1024) throw Error();
    const header = Buffer.alloc(36);
    header.writeUInt32BE(image.length);
    createHash("sha256").update(bytes).update("\0" + styles[i] + "\0").update(image).digest().copy(header, 4);
    process.stdout.write(header);
    process.stdout.write(image);
  }
}
main().catch(() => {
  process.stderr.write("Expected one OpenPool v1 record on stdin and layout theme format arguments.\n");
  process.exitCode = 1;
});
