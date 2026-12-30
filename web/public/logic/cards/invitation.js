// Static invitation artwork. This page never reads directory or activity data.
const Invitation = (() => {
  "use strict";

  function repository(raw) {
    if (!/^[ -~]{1,170}$/.test(raw)) return "";
    const value = raw.trim().replace(/^https:\/\/github\.com\//i, "").replace(/\/$/, "");
    if (!/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/[a-z0-9_.-]{1,100}$/i.test(value)) return "";
    if (value.split("/")[0].includes("--") || /\/(?:\.|\.\.)$|\.git$/i.test(value)) return "";
    return value.toLowerCase();
  }

  // Do not guess the trustworthiness of arbitrary hosts or do DNS lookups.
  // A publisher can add exact reviewed HTTPS home folders here, including the final slash.
  const published = new Set(["https://openpool-cyan.vercel.app/"]);
  function site(raw) {
    if (!/^[!-~]{1,220}$/.test(raw)) return "";
    const match = /^https:\/\/([a-z0-9.-]+)((?:\/[a-z0-9][a-z0-9_-]*)*)\/?$/i.exec(raw);
    if (!match) return "";
    const host = match[1].toLowerCase();
    const folder = "https://" + host + match[2] + "/";
    const pages = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:github\.io|pages\.dev)$/;
    return !host.startsWith("xn--") && (pages.test(host) || published.has(folder)) ? folder : "";
  }

  function suggestion(location) {
    if (location.protocol !== "https:" || location.username || location.password) return "";
    const suffix = /cards\/(?:index\.html)?$/;
    if (!/\/cards\/(?:index\.html)?$/.test(location.pathname)) return "";
    return site(location.origin + location.pathname.replace(suffix, ""));
  }

  const sizes = {
    standard: {w: 236, h: 44, r: 10, x: 13, s: .79, start: 46, baseline: 28, type: 16, divider: 130, second: 140, arrow: 216},
    tiny: {w: 178, h: 30, r: 7, x: 9, s: .59, start: 34, baseline: 19.5, type: 12, divider: 97, second: 105, arrow: 163}
  };
  const alt = (repo, check) => check ? "Check " + repo + " on OpenPool" : "Explore " + repo + " on GitHub";
  const family = "Arial, sans-serif";

  function displayName(name, size) {
    const ctx = document.createElement("canvas").getContext("2d");
    ctx.font = "bold " + size.type + "px " + family;
    const fits = value => ctx.measureText("Explore " + value).width <= size.arrow - size.start - 19;
    if (fits(name)) return name;
    for (let length = Math.min(22, name.length - 1); length > 1; length--) {
      const tail = Math.floor(length / 3) || 1;
      const compact = name.slice(0, length - tail) + "…" + name.slice(-tail);
      if (fits(compact)) return compact;
    }
    return "project";
  }

  // Draw the same primitives in both formats. No remote fonts, styles or linked images.
  function artwork(model, tone) {
    const size = sizes[model.size];
    const {w, h, r, x, s, start, baseline, type, divider, second, arrow} = size;
    const dark = tone === "dark";
    const solid = model.look === "solid";
    const project = model.look === "project";
    const blue = dark ? "#adc3ff" : "#1749df";
    const paper = dark ? "#1a1e26" : "#ffffff";
    const ink = dark ? "#f5f7ff" : "#14161a";
    const foreground = solid ? (dark ? "#101934" : "#ffffff") : ink;
    const accent = solid ? foreground : blue;
    const background = solid ? blue : paper;
    const outline = solid ? background : (dark ? "#727f99" : "#9da9be");
    const radius = project ? h / 2 - .5 : r;
    const title = alt(model.repo, model.check);
    const ns = "http://www.w3.org/2000/svg";
    const element = (tag, attrs) => {
      const el = document.createElementNS(ns, tag);
      for (const [key,value] of Object.entries(attrs)) el.setAttribute(key, value);
      return el;
    };
    const svg = element("svg", {width:w, height:h, viewBox:`0 0 ${w} ${h}`, role:"img", "aria-label":title});
    const label = element("title", {});
    label.textContent = title;
    svg.append(label, element("rect", {x:.5, y:.5, width:w-1, height:h-1, rx:radius,
      fill:background, stroke:outline}));

    const mark = element("g", {transform:`translate(${x} ${h/2-16*s}) scale(${s})`});
    const arcs = "M3 16a13.5 13.5 0 0 0 27 0M9.9 16a6.6 6.6 0 0 0 13.2 0";
    mark.append(element("path", {d:arcs, fill:"none", stroke:accent, "stroke-width":4, "stroke-linecap":"round"}),
      element("circle", {cx:16.5,cy:7,r:4.5,fill:accent}));
    svg.append(mark);
    const words = project
      ? [[start, "Explore " + displayName(model.repo.split("/")[1], size)]]
      : [[start, "OpenPool"], [second, "Explore"]];
    for (const [left,word] of words) {
      const text = element("text", {x:left,y:baseline,fill:foreground,"font-family":family,
        "font-size":type,"font-weight":700});
      text.textContent = word;
      svg.append(text);
    }
    const line = dark ? "#64718b" : "#b6c2d7";
    if (!project) svg.append(element("rect", {x:divider,y:h/4,width:1,height:h/2,
      fill:solid ? foreground : line,opacity:solid ? .5 : 1}));
    const a = h === 44 ? 5 : 3.5;
    const pointer = `M${arrow-a} ${h/2+a}l${2*a} ${-2*a}m${-2*a} 0h${2*a}v${2*a}`;
    const weight = h === 44 ? 2 : 1.6;
    svg.append(element("path", {d:pointer,stroke:accent,"stroke-width":weight,
      "stroke-linecap":"round","stroke-linejoin":"round",fill:"none"}));

    function png() {
      const canvas = document.createElement("canvas");
      canvas.width = 3*w;
      canvas.height = 3*h;
      const ctx = canvas.getContext("2d");
      ctx.scale(3,3);
      ctx.beginPath();
      ctx.roundRect(.5,.5,w-1,h-1,radius);
      ctx.fillStyle = background;
      ctx.strokeStyle = outline;
      ctx.fill();
      ctx.stroke();
      ctx.save();
      ctx.translate(x,h/2-16*s);
      ctx.scale(s,s);
      ctx.lineCap = "round";
      ctx.strokeStyle = ctx.fillStyle = accent;
      ctx.lineWidth = 4;
      ctx.stroke(new Path2D(arcs));
      ctx.beginPath();
      ctx.arc(16.5,7,4.5,0,2*Math.PI);
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = foreground;
      ctx.font = "bold " + type + "px " + family;
      for (const [left,word] of words) ctx.fillText(word,left,baseline);
      if (!project) {
        ctx.fillStyle = solid ? foreground : line;
        ctx.globalAlpha = solid ? .5 : 1;
        ctx.fillRect(divider,h/4,1,h/2);
        ctx.globalAlpha = 1;
      }
      ctx.lineCap = ctx.lineJoin = "round";
      ctx.lineWidth = weight;
      ctx.strokeStyle = accent;
      ctx.stroke(new Path2D(pointer));
      return new Promise((resolve,reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(), "image/png"));
    }

    return { svg, png, vector: () => new Blob([new XMLSerializer().serializeToString(svg)], {type:"image/svg+xml"}) };
  }

  function snippets({repo, check, destination, size, theme}) {
    const {w,h} = sizes[size];
    const title = alt(repo,check);
    const folder = "./openpool-invite/";
    const auto = theme === "auto";
    const first = theme === "dark" ? "dark" : "light";
    const picture = ext => {
      const src = folder + first + ext;
      const image = `<img src="${src}" width="${w}" height="${h}" alt="${title}">`;
      const tag = auto ? `<picture>
    <source media="(prefers-color-scheme: dark)" srcset="${folder}dark${ext}">
    ${image}
  </picture>` : image;
      return `<a href="${destination}">
  ${tag}
</a>`;
    };
    return {
      markdown:auto ? picture(".svg") : `[![${title}](${folder}${first}.svg)](${destination})`,
      html:picture("@3x.png"),
      text:`Interested in contributing to ${repo}? ${check ? "Check the project on OpenPool" : "Explore the project on GitHub"}: ${destination}`
    };
  }

  // A small, uncompressed ZIP with fixed ASCII paths and a deterministic DOS epoch.
  function pack(entries) {
    const encoder = new TextEncoder();
    const parts = [], directory = [];
    let offset = 0, length = 0;
    const header = (bytes, fields) => {
      const data = new Uint8Array(bytes);
      const view = new DataView(data.buffer);
      for (const [index, value, wide] of fields) {
        if (wide) view.setUint32(index, value, true);
        else view.setUint16(index, value, true);
      }
      return data;
    };
    for (const [file,bytes] of entries) {
      const name = encoder.encode("openpool-invite/" + file);
      let crc = -1;
      for (const byte of bytes) {
        crc ^= byte;
        for (let i=0; i<8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
      }
      const common = [[4,20],[12,33],[14,~crc,true],[18,bytes.length,true],[22,bytes.length,true],[26,name.length]];
      parts.push(header(30,[[0,0x04034b50,true],...common]), name, bytes);
      directory.push(header(46,[[0,0x02014b50,true],[4,20],...common.map(([i,v,b])=>[i+2,v,b]),[42,offset,true]]), name);
      offset += 30 + name.length + bytes.length;
      length += 46 + name.length;
    }
    const end = header(22,[[0,0x06054b50,true],[8,entries.length],[10,entries.length],[12,length,true],[16,offset,true]]);
    return new Blob([...parts,...directory,end], {type:"application/zip"});
  }

  return {repository, site, suggestion, sizes, artwork, snippets, pack};
})();
