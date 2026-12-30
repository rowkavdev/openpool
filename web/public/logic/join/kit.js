"use strict";

(() => {
  // Keep this byte-for-byte identical to the JSON download.
  const rule = '{"openpool":1,"labels":["openpool"]}\n';
  const instructions = `OpenPool setup

Extract into an empty folder. Never overwrite existing files or rules.
If .github/openpool.json exists, stop and review its policy first.

1. In your public repository, create the GitHub label "openpool" if missing.
   Color 87ABFF. Description "Open to a reviewed contribution through OpenPool."
   If the label has a different purpose, stop before adding the file.
2. Review .github/openpool.json and the optional visitor form in
   .github/ISSUE_TEMPLATE/openpool-request.yml. Copy only missing files
   to the same paths and merge your changes into the default branch.
3. After review, add "openpool" by hand to any open, unlocked,
   unassigned issue. Keep it off forms and automatic rules.
   Remove it to stop new checks.
`;

  // Stored ZIP as in cards/invitation.js, with fixed ASCII paths and DOS epoch.
  function zip() {
    const form = window.PoolForm?.template?.();
    if (typeof form !== "string" || !form.trim()) throw new Error("Issue form unavailable.");

    const utf8 = new TextEncoder();
    const entries = [
      [".github/openpool.json", rule],
      [".github/ISSUE_TEMPLATE/openpool-request.yml", form],
      ["OPENPOOL.txt", instructions]
    ].map(([path, text]) => [utf8.encode(path), utf8.encode(text)]);

    const central = entries.reduce((size, [name, data]) => size + 30 + name.length + data.length, 0);
    const end = entries.reduce((size, [name]) => size + 46 + name.length, central);
    const bytes = new Uint8Array(end + 22);
    const view = new DataView(bytes.buffer);
    const u16 = (at, value) => view.setUint16(at, value, true);
    const u32 = (at, value) => view.setUint32(at, value, true);
    let local = 0, directory = central;
    for (const [name, data] of entries) {
      let crc = -1;
      for (const byte of data) {
        crc ^= byte;
        for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
      }

      u32(local, 0x04034b50);
      u32(directory, 0x02014b50);
      u16(directory + 4, 20);
      u32(directory + 42, local);
      // Common fields begin at the version needed to extract.
      for (const h of [local + 4, directory + 6]) {
        u16(h, 20);
        u16(h + 8, 0x21);
        u32(h + 10, ~crc);
        u32(h + 14, data.length);
        u32(h + 18, data.length);
        u16(h + 22, name.length);
      }
      bytes.set(name, local + 30);
      bytes.set(data, local + 30 + name.length);
      bytes.set(name, directory + 46);
      local += 30 + name.length + data.length;
      directory += 46 + name.length;
    }
    u32(end, 0x06054b50);
    u16(end + 8, entries.length);
    u16(end + 10, entries.length);
    u32(end + 12, end - central);
    u32(end + 16, central);
    return bytes;
  }

  window.PoolKit = Object.freeze({zip});
})();
