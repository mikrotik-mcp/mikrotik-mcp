// Minimal, zero-dependency QR Code (ISO/IEC 18004) SVG generator (Byte mode, EC Level L, versions 1..20).
(() => {
  const EC_CODEWORDS_L = [
    0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28,
  ];
  const NUM_BLOCKS_L = [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8];
  const ALIGN_POS = [
    [],
    [],
    [6, 18],
    [6, 22],
    [6, 26],
    [6, 30],
    [6, 34],
    [6, 22, 38],
    [6, 24, 42],
    [6, 26, 46],
    [6, 28, 50],
    [6, 30, 54],
    [6, 32, 58],
    [6, 34, 62],
    [6, 26, 46, 66],
    [6, 26, 48, 70],
    [6, 26, 50, 74],
    [6, 30, 54, 78],
    [6, 30, 56, 82],
    [6, 30, 58, 86],
    [6, 34, 62, 90],
  ];

  function totalCodewords(ver) {
    const size = ver * 4 + 17;
    let bits = size * size - 192 - 31;
    if (ver >= 2) {
      const a = ALIGN_POS[ver].length;
      bits -= (a * a - 3) * 25;
      bits -= (a - 2) * 10;
    }
    bits -= (size - 16) * 2;
    if (ver >= 7) bits -= 36;
    return bits >> 3;
  }

  function dataCodewords(ver) {
    return totalCodewords(ver) - EC_CODEWORDS_L[ver] * NUM_BLOCKS_L[ver];
  }

  function gfMul(x, y) {
    let z = 0;
    for (let i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >> 7) * 0x11d);
      z ^= ((y >> i) & 1) * x;
    }
    return z;
  }

  function rsDivisor(degree) {
    const res = new Uint8Array(degree);
    res[degree - 1] = 1;
    let root = 1;
    for (let i = 0; i < degree; i++) {
      for (let j = 0; j < degree; j++) {
        res[j] = gfMul(res[j], root);
        if (j + 1 < degree) res[j] ^= res[j + 1];
      }
      root = gfMul(root, 0x02);
    }
    return res;
  }

  function rsRemainder(data, divisor) {
    const res = new Uint8Array(divisor.length);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ res[0];
      res.copyWithin(0, 1);
      res[res.length - 1] = 0;
      for (let j = 0; j < divisor.length; j++) {
        res[j] ^= gfMul(divisor[j], factor);
      }
    }
    return res;
  }

  function appendBits(arr, val, len) {
    for (let i = len - 1; i >= 0; i--) arr.push((val >> i) & 1);
  }

  function encodeQr(text) {
    const bytes = new TextEncoder().encode(text);
    let ver = 1;
    for (; ver <= 20; ver++) {
      const countBits = ver < 10 ? 8 : 16;
      const needed = Math.ceil((4 + countBits + bytes.length * 8) / 8);
      if (needed <= dataCodewords(ver)) break;
    }
    if (ver > 20) return null;

    const capacity = dataCodewords(ver);
    const bits = [];
    appendBits(bits, 0b0100, 4);
    appendBits(bits, bytes.length, ver < 10 ? 8 : 16);
    for (const b of bytes) appendBits(bits, b, 8);
    appendBits(bits, 0, Math.min(4, capacity * 8 - bits.length));
    while (bits.length % 8 !== 0) bits.push(0);

    const data = new Uint8Array(capacity);
    for (let i = 0; i < bits.length; i++) {
      if (bits[i]) data[i >> 3] |= 1 << (7 - (i & 7));
    }
    for (let i = bits.length >> 3, pad = 0; i < capacity; i++, pad++) {
      data[i] = pad % 2 === 0 ? 0xec : 0x11;
    }

    const numBlocks = NUM_BLOCKS_L[ver];
    const ecLen = EC_CODEWORDS_L[ver];
    const rawTotal = totalCodewords(ver);
    const numShortBlocks = numBlocks - (rawTotal % numBlocks);
    const shortBlockLen = Math.floor(rawTotal / numBlocks);
    const divisor = rsDivisor(ecLen);
    const blocks = [];
    let offset = 0;
    for (let i = 0; i < numBlocks; i++) {
      const dLen = shortBlockLen - ecLen + (i < numShortBlocks ? 0 : 1);
      const dat = data.subarray(offset, offset + dLen);
      offset += dLen;
      blocks.push({ dat, ec: rsRemainder(dat, divisor) });
    }

    const codewords = [];
    const maxDataLen = shortBlockLen - ecLen + 1;
    for (let i = 0; i < maxDataLen; i++) {
      for (const blk of blocks) {
        if (i < blk.dat.length) codewords.push(blk.dat[i]);
      }
    }
    for (let i = 0; i < ecLen; i++) {
      for (const blk of blocks) codewords.push(blk.ec[i]);
    }

    const size = ver * 4 + 17;
    const mod = Array.from({ length: size }, () => new Uint8Array(size));
    const isFunc = Array.from({ length: size }, () => new Uint8Array(size));
    const setFunc = (x, y, dark) => {
      if (x >= 0 && x < size && y >= 0 && y < size) {
        mod[y][x] = dark ? 1 : 0;
        isFunc[y][x] = 1;
      }
    };

    for (let i = 0; i < size; i++) {
      setFunc(6, i, i % 2 === 0);
      setFunc(i, 6, i % 2 === 0);
    }

    const drawFinder = (cx, cy) => {
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          const dist = Math.max(Math.abs(dx), Math.abs(dy));
          setFunc(cx + dx, cy + dy, dist !== 2 && dist !== 4);
        }
      }
    };
    drawFinder(3, 3);
    drawFinder(size - 4, 3);
    drawFinder(3, size - 4);

    const align = ALIGN_POS[ver];
    for (let i = 0; i < align.length; i++) {
      for (let j = 0; j < align.length; j++) {
        if (
          (i === 0 && j === 0) ||
          (i === 0 && j === align.length - 1) ||
          (i === align.length - 1 && j === 0)
        )
          continue;
        const cx = align[i];
        const cy = align[j];
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            setFunc(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
          }
        }
      }
    }

    const drawFormat = (mask) => {
      const formatData = (0b01 << 3) | mask;
      let rem = formatData;
      for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >> 9) * 0x537);
      const formatBits = ((formatData << 10) | rem) ^ 0x5412;
      for (let i = 0; i <= 5; i++) setFunc(8, i, ((formatBits >> i) & 1) !== 0);
      setFunc(8, 7, ((formatBits >> 6) & 1) !== 0);
      setFunc(8, 8, ((formatBits >> 7) & 1) !== 0);
      setFunc(7, 8, ((formatBits >> 8) & 1) !== 0);
      for (let i = 9; i < 15; i++) setFunc(14 - i, 8, ((formatBits >> i) & 1) !== 0);
      for (let i = 0; i < 8; i++) setFunc(size - 1 - i, 8, ((formatBits >> i) & 1) !== 0);
      for (let i = 8; i < 15; i++) setFunc(8, size - 15 + i, ((formatBits >> i) & 1) !== 0);
      setFunc(8, size - 8, true);
    };
    drawFormat(0);

    if (ver >= 7) {
      let rem = ver;
      for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >> 11) * 0x1f25);
      const vBits = (ver << 12) | rem;
      for (let i = 0; i < 18; i++) {
        const dark = ((vBits >> i) & 1) !== 0;
        const a = size - 11 + (i % 3);
        const b = Math.floor(i / 3);
        setFunc(a, b, dark);
        setFunc(b, a, dark);
      }
    }

    let bitIdx = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) {
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          const upward = ((right + 1) & 2) === 0;
          const y = upward ? size - 1 - vert : vert;
          if (!isFunc[y][x] && bitIdx < codewords.length * 8) {
            mod[y][x] = (codewords[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
            bitIdx++;
          }
        }
      }
    }

    const maskFns = [
      (x, y) => (x + y) % 2 === 0,
      (x, y) => y % 2 === 0,
      (x, y) => x % 3 === 0,
      (x, y) => (x + y) % 3 === 0,
      (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
      (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
      (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
      (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
    ];

    const applyMask = (m) => {
      const fn = maskFns[m];
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          if (!isFunc[y][x] && fn(x, y)) mod[y][x] ^= 1;
        }
      }
    };

    const penalty = () => {
      let score = 0;
      for (let y = 0; y < size; y++) {
        let runX = 1;
        let runY = 1;
        for (let x = 1; x < size; x++) {
          if (mod[y][x] === mod[y][x - 1]) runX++;
          else {
            if (runX >= 5) score += 3 + (runX - 5);
            runX = 1;
          }
          if (mod[x][y] === mod[x - 1][y]) runY++;
          else {
            if (runY >= 5) score += 3 + (runY - 5);
            runY = 1;
          }
        }
        if (runX >= 5) score += 3 + (runX - 5);
        if (runY >= 5) score += 3 + (runY - 5);
      }
      for (let y = 0; y < size - 1; y++) {
        for (let x = 0; x < size - 1; x++) {
          const c = mod[y][x];
          if (c === mod[y][x + 1] && c === mod[y + 1][x] && c === mod[y + 1][x + 1]) score += 3;
        }
      }
      return score;
    };

    let bestMask = 0;
    let bestScore = Infinity;
    for (let m = 0; m < 8; m++) {
      applyMask(m);
      drawFormat(m);
      const s = penalty();
      if (s < bestScore) {
        bestScore = s;
        bestMask = m;
      }
      applyMask(m);
    }
    applyMask(bestMask);
    drawFormat(bestMask);

    return { size, mod };
  }

  globalThis.renderPortalQrSvg = function renderPortalQrSvg(text, label = "QR code") {
    const qr = encodeQr(text);
    if (!qr) return null;
    const ns = "http://www.w3.org/2000/svg";
    const border = 3;
    const dim = qr.size + border * 2;
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", `0 0 ${dim} ${dim}`);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", label);
    svg.setAttribute("class", "qr-svg");
    const bg = document.createElementNS(ns, "rect");
    bg.setAttribute("width", String(dim));
    bg.setAttribute("height", String(dim));
    bg.setAttribute("fill", "#ffffff");
    svg.append(bg);
    const parts = [];
    for (let y = 0; y < qr.size; y++) {
      for (let x = 0; x < qr.size; x++) {
        if (qr.mod[y][x]) parts.push(`M${x + border},${y + border}h1v1h-1z`);
      }
    }
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", parts.join(""));
    path.setAttribute("fill", "#111111");
    svg.append(path);
    return svg;
  };
})();
