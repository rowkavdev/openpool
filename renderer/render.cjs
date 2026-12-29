process.chdir(__dirname);
"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// src/lib/sanitize.ts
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
var calendar = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC"
});

// src/lib/openpool/model.ts
var sizes = {
  badge: [256, 40],
  compact: [420, 156],
  wide: [720, 168],
  poster: [640, 360]
};
var palettes = ["light", "dark", "midnight", "mono"];
var counters = ["available", "claimed", "merged", "contributors", "projects"];
var byteLimit = 4096;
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

// src/lib/svg-to-png.ts
var import_node_path = __toESM(require("node:path"));
var import_resvg_js = require("@resvg/resvg-js");
var FONT_DIR = import_node_path.default.join(process.cwd(), "src", "assets", "fonts");
var FONT_FILES = ["NotoSans-Regular.ttf", "NotoSans-Bold.ttf"].map((name) => import_node_path.default.join(FONT_DIR, name));
function rasteriseSvg(svg, width) {
  const resvg = new import_resvg_js.Resvg(svg, {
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
var MAX_PNG_BYTES = 8 * 1024 * 1024;

// src/lib/openpool/image.ts
var import_node_fs = require("node:fs");
var import_node_path2 = __toESM(require("node:path"));

// src/lib/themes/configs/index.ts
var THEME_DEFINITIONS = [
  {
    key: "default",
    showIn: ["visual_builder", "hero"],
    name: "Default",
    bg: "#0d1117",
    text: "#c9d1d9",
    title: "#58a6ff",
    icon: "#58a6ff",
    border: "#30363d"
  },
  {
    key: "light",
    showIn: ["visual_builder"],
    name: "Light",
    bg: "#ffffff",
    text: "#24292f",
    title: "#0969da",
    icon: "#0969da",
    border: "#d0d7de"
  },
  {
    key: "radical",
    showIn: ["visual_builder", "hero"],
    name: "Radical",
    bg: "#141321",
    text: "#a9fef7",
    title: "#fe428e",
    icon: "#f8d847",
    border: "#fe428e"
  },
  {
    key: "tokyonight",
    showIn: ["visual_builder", "hero"],
    name: "Tokyo Night",
    bg: "#1a1b27",
    text: "#70a5fd",
    title: "#bf91f3",
    icon: "#38bdae",
    border: "#70a5fd"
  },
  {
    key: "dracula",
    showIn: ["visual_builder", "hero"],
    name: "Dracula",
    bg: "#282a36",
    text: "#f8f8f2",
    title: "#ff79c6",
    icon: "#bd93f9",
    border: "#6272a4"
  },
  {
    key: "nord",
    showIn: ["visual_builder"],
    name: "Nord",
    bg: "#2e3440",
    text: "#d8dee9",
    title: "#88c0d0",
    icon: "#88c0d0",
    border: "#4c566a"
  },
  {
    key: "gruvbox",
    showIn: ["visual_builder"],
    name: "Gruvbox",
    bg: "#282828",
    text: "#ebdbb2",
    title: "#fabd2f",
    icon: "#fe8019",
    border: "#3c3836"
  },
  {
    key: "catppuccin",
    showIn: ["visual_builder", "hero"],
    name: "Catppuccin",
    bg: "#1e1e2e",
    text: "#cdd6f4",
    title: "#cba6f7",
    icon: "#f5c2e7",
    border: "#313244"
  },
  {
    key: "ocean",
    showIn: ["visual_builder", "hero"],
    name: "Ocean",
    bg: "#0b1929",
    text: "#a3c4e0",
    title: "#00bfff",
    icon: "#00e5ff",
    border: "#1a3a5c"
  },
  {
    key: "sunset",
    showIn: ["visual_builder", "hero"],
    name: "Sunset",
    bg: "#1a1025",
    text: "#e8d5c4",
    title: "#ff6b6b",
    icon: "#ffa07a",
    border: "#4a2040"
  },
  {
    key: "forest",
    showIn: ["visual_builder", "hero"],
    name: "Forest",
    bg: "#0d1f0d",
    text: "#b5cea8",
    title: "#4ec9b0",
    icon: "#6a9955",
    border: "#1e3a1e"
  },
  {
    key: "midnight",
    showIn: ["visual_builder"],
    name: "Midnight",
    bg: "#020024",
    text: "#eaeaea",
    title: "#00d4ff",
    icon: "#0099ff",
    border: "#090979"
  },
  {
    key: "nightowl",
    showIn: ["visual_builder", "hero"],
    name: "Night Owl",
    bg: "#011627",
    text: "#d6deeb",
    title: "#7fdbca",
    icon: "#c792ea",
    border: "#1d3b53"
  },
  {
    key: "solarized",
    showIn: ["visual_builder", "hero"],
    name: "Solarized",
    bg: "#002b36",
    text: "#839496",
    title: "#2aa198",
    icon: "#b58900",
    border: "#073642"
  },
  {
    key: "ayu",
    showIn: ["visual_builder", "hero"],
    name: "Ayu",
    bg: "#0d1017",
    text: "#bfbdb6",
    title: "#e6b450",
    icon: "#ff8f40",
    border: "#1b1f29"
  },
  {
    key: "rosepine",
    showIn: ["visual_builder", "hero"],
    name: "Ros\xE9 Pine",
    bg: "#191724",
    text: "#e0def4",
    title: "#ebbcba",
    icon: "#c4a7e7",
    border: "#26233a"
  },
  {
    key: "kanagawa",
    showIn: ["visual_builder", "hero"],
    name: "Kanagawa",
    bg: "#1F1F28",
    text: "#DCD7BA",
    title: "#7E9CD8",
    icon: "#E6C384",
    border: "#2A2A37"
  },
  {
    key: "palenight",
    showIn: ["visual_builder", "hero"],
    name: "Material Palenight",
    bg: "#292D3E",
    text: "#A6ACCD",
    title: "#82AAFF",
    icon: "#C792EA",
    border: "#2b2a3e"
  },
  {
    key: "midnight_sakura",
    showIn: ["visual_builder", "hero"],
    name: "Midnight Sakura",
    bg: "#111827",
    text: "#F4F4F5",
    title: "#FF6FAE",
    icon: "#7EF9C6",
    border: "#2A3650"
  },
  {
    key: "sakura",
    showIn: ["visual_builder", "hero"],
    name: "Sakura",
    bg: "#FFF7FA",
    text: "#4A3F45",
    title: "#E75480",
    icon: "#F78FB3",
    border: "#F4C6D7"
  }
];

// src/lib/themes/configs/registry.ts
var themes = Object.fromEntries(
  THEME_DEFINITIONS.map((definition) => [definition.key, Object.fromEntries(
    Object.entries(definition).filter(([key]) => key !== "key" && key !== "showIn")
  )])
);
function themesFor(surface) {
  return THEME_DEFINITIONS.filter((t) => t.showIn.includes(surface));
}
var THEMES = themesFor("visual_builder").map(({ key, name }) => ({
  key,
  name
}));
var HERO_THEMES = themesFor("hero").map(
  ({ key, bg, title, text, icon, border }) => ({
    key,
    bg,
    title,
    text,
    icon,
    border
  })
);

// src/lib/themes/themes.ts
function resolveTheme(themeName, overrides) {
  const base = Object.hasOwn(themes, themeName) ? themes[themeName] : themes.default;
  return {
    ...base,
    bg: overrides.bg ? `#${overrides.bg}` : base.bg,
    text: overrides.text ? `#${overrides.text}` : base.text,
    title: overrides.title_color ? `#${overrides.title_color}` : base.title,
    icon: overrides.icon_color ? `#${overrides.icon_color}` : base.icon,
    border: overrides.border_color ? `#${overrides.border_color}` : base.border
  };
}

// src/lib/openpool/card.ts
var light = resolveTheme("light", {});
var dark = resolveTheme("default", {});
var colors = {
  light: { bg: light.bg, text: "#1f2328", quiet: "#59636e", border: light.border, accent: light.title },
  dark: { bg: dark.bg, text: "#f0f6fc", quiet: "#9da7b1", border: dark.border, accent: dark.title },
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
function fit(value, space, size) {
  const w = (s) => Array.from(s).reduce(
    (sum, ch) => sum + (/[MWmw@…]/.test(ch) ? 1.1 : /[A-Z]/.test(ch) ? 0.87 : /[il/.]/.test(ch) ? 0.47 : 0.74) * size,
    0
  );
  if (w(value) <= space) return value;
  for (let i = value.length - 2; i > 1; i--) {
    const line = value.slice(0, Math.ceil(i * 0.58)) + "\u2026" + value.slice(-Math.floor(i * 0.42));
    if (w(line) <= space) return line;
  }
  return "\u2026";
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
  const heading = (x, y, size, space) => t(x, y, size, fit(name, space, size));
  const label = (x, y, size, value, anchor = "start") => t(x, y, size, value, c.quiet, 400, anchor);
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
      body = heading(22, 39, 22, 280) + label(398, 37, 14, "OpenPool", "end") + rule(22, 57, 376);
      if (main2 === null && second === null) body += label(22, 109, 17, note);
      else
        body += metric(22, 103, main2, repo ? "Candidate issues" : "Merged PRs", true) + metric(221, 103, second, repo ? "Merged PRs" : "Projects");
      break;
    }
    case "wide": {
      if (repo) {
        body = heading(28, 45, 25, 548) + label(692, 43, 16, "OpenPool", "end") + rule(28, 64, 664);
        body += empty ? label(28, 121, 19, note) : metric(28, 115, m.available, "Candidate issues", true) + metric(212, 115, m.claimed, "Claimed issues") + metric(390, 115, m.merged, "Merged PRs") + metric(557, 115, m.contributors, "Contributors");
      } else {
        body = heading(30, 81, 29, 282) + label(30, 112, 16, "OpenPool contributor") + rule(334, 36, 1, 96);
        body += empty ? label(368, 91, 19, note) : metric(375, 88, m.merged, "Merged PRs", true, 38) + metric(554, 88, m.projects, "Projects", false, 38);
      }
      break;
    }
    case "poster": {
      body = label(34, 43, 17, repo ? "OpenPool repository" : "OpenPool contributor") + heading(34, 93, 36, 570) + rule(34, 119, 572);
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
  for (const weight of ["Regular", "Bold"]) {
    if (!(0, import_node_fs.existsSync)(import_node_path2.default.join(process.cwd(), "src", "assets", "fonts", "NotoSans-" + weight + ".ttf")))
      throw Error("Missing font");
  }
  const [w, h] = sizes[opts.layout];
  const image = rasteriseSvg(svg, w);
  if (image.width !== w || image.height !== h) throw Error("Image bounds");
  return image.asPng();
}

// scripts/openpool.ts
async function main() {
  const [layout, theme, format] = process.argv.slice(2);
  const opts = options(layout, theme, format);
  if (process.argv.length !== 5 || !opts) throw Error();
  const chunks = [];
  let length = 0;
  for await (const chunk of process.stdin) {
    length += chunk.length;
    if (length > byteLimit) throw Error();
    chunks.push(chunk);
  }
  const record = parseMetrics(Buffer.concat(chunks));
  process.stdout.write(renderImage(record, opts));
}
main().catch(() => {
  process.stderr.write("Expected one OpenPool v1 record on stdin and layout theme format arguments.\n");
  process.exitCode = 1;
});
