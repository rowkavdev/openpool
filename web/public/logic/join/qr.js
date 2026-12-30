"use strict";
(() => {
  // The invitation URL is ASCII, even for the longest accepted slug and origin.
  // One QR profile covers all of them offline. Version 10-L has four data
  // blocks of 68, 68, 69 and 69 bytes, each followed by 18 correction bytes.
  function drawQR(canvas, url) {
    const data = new TextEncoder().encode(url);
    if (data.length > 271) throw new RangeError("Invitation too long");
    const words = new Uint8Array(274);
    let pos = 0;
    function put(value, count) {
      for (let i = count - 1; i >= 0; i--, pos++)
        words[pos >> 3] |= (value >> i & 1) << (7 - pos % 8);
    }
    put(4, 4); // Byte mode
    put(data.length, 16);
    for (const value of data) put(value, 8);
    put(0, 4);
    for (let pad = 0; pos < words.length * 8; pad++) put(pad % 2 ? 17 : 236, 8);

    // Reed-Solomon parity in the QR field.
    function multiply(x, y) {
      let product = 0;
      while (y) {
        if (y & 1) product ^= x;
        y >>= 1;
        x = (x << 1) ^ (x & 128 ? 0x11d : 0);
      }
      return product;
    }
    const generator = [1];
    for (let root = 1; generator.length <= 18; root = multiply(root, 2)) {
      generator.push(0);
      for (let j = generator.length - 1; j > 0; j--) generator[j] ^= multiply(generator[j - 1], root);
    }
    const blocks = [words.slice(0,68), words.slice(68,136), words.slice(136,205), words.slice(205)];
    const parity = blocks.map(block => {
      const rem = new Uint8Array(18);
      for (const byte of block) {
        const factor = byte ^ rem[0];
        rem.copyWithin(0, 1);
        rem[17] = 0;
        for (let i = 0; i < 18; i++) rem[i] ^= multiply(generator[i+1], factor);
      }
      return rem;
    });
    const stream = [];
    for (const group of [blocks, parity])
      for (let i = 0; i < group[3].length; i++)
        for (const block of group) if (i < block.length) stream.push(block[i]);

    const size = 57;
    const grid = Array.from({length:size}, () => Array(size).fill(null));
    function target(x, y, radius) {
      for (let i = -radius; i <= radius; i++) for (let j = -radius; j <= radius; j++) {
        const d = Math.max(Math.abs(i), Math.abs(j));
        if (grid[y+j] && x+i >= 0 && x+i < size)
          grid[y+j][x+i] = radius === 4 ? d !== 2 && d !== 4 : d !== 1;
      }
    }
    target(3,3,4); target(53,3,4); target(3,53,4);
    for (const x of [6,28,50]) for (const y of [6,28,50])
      if (grid[y][x] === null) target(x,y,2);
    for (let i = 8; i < 49; i++) {
      grid[6][i] ??= i % 2 === 0;
      grid[i][6] ??= i % 2 === 0;
    }
    // Fixed version and format bits (level L, checkerboard mask 0).
    for (let i = 0; i < 18; i++) {
      const a = 46 + i % 3, b = Math.floor(i / 3);
      grid[a][b] = grid[b][a] = (0x0a4d3 >> i) & 1;
    }
    for (let i = 0; i < 15; i++) {
      const bit = (0x77c4 >> i) & 1;
      grid[i < 6 ? i : i < 8 ? i+1 : 42+i][8] = bit;
      grid[8][i < 8 ? 56-i : i === 8 ? 7 : 14-i] = bit;
    }
    grid[49][8] = 1;
    let bit = 0, up = true;
    for (let right = size-1; right > 0; right -= 2) {
      if (right === 6) right--;
      for (let row = 0; row < size; row++) {
        const y = up ? size-1-row : row;
        for (const x of [right, right-1]) {
          if (grid[y][x] !== null) continue;
          const value = (stream[bit >> 3] >> (7 - bit % 8)) & 1;
          grid[y][x] = value ^ ((x + y) % 2 === 0);
          bit++;
        }
      }
      up = !up;
    }
    // Four modules of clear space on each side.
    canvas.width = canvas.height = (size + 8) * 8;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "black";
    grid.forEach((row,y) => row.forEach((dark,x) => {
      if (dark) ctx.fillRect((x+4)*8, (y+4)*8, 8, 8);
    }));
  }
  window.PoolQR = Object.freeze({draw:drawQR});
})();
