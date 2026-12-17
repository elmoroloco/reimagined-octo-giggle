/**
 * Generador QR SVG ligero y 100% local (ISO/IEC 18004, Modo Byte, ECC Nivel L, Versiones 1..12)
 * No envía ningún dato ni código de sala a servidores externos.
 */
(function (global) {
  // Capacidad total de codewords y ECC codewords por bloque (Nivel L, Versiones 1..12)
  const VERSIONS = [
    null,
    { total: 26, ecPerBlock: 7, blocks1: 1, data1: 19, blocks2: 0, data2: 0, align: [] },
    { total: 44, ecPerBlock: 10, blocks1: 1, data1: 34, blocks2: 0, data2: 0, align: [6, 18] },
    { total: 70, ecPerBlock: 15, blocks1: 1, data1: 55, blocks2: 0, data2: 0, align: [6, 22] },
    { total: 100, ecPerBlock: 20, blocks1: 1, data1: 80, blocks2: 0, data2: 0, align: [6, 26] },
    { total: 134, ecPerBlock: 26, blocks1: 1, data1: 108, blocks2: 0, data2: 0, align: [6, 30] },
    { total: 172, ecPerBlock: 18, blocks1: 2, data1: 68, blocks2: 0, data2: 0, align: [6, 34] },
    { total: 196, ecPerBlock: 20, blocks1: 2, data1: 78, blocks2: 0, data2: 0, align: [6, 22, 38] },
    { total: 242, ecPerBlock: 24, blocks1: 2, data1: 97, blocks2: 0, data2: 0, align: [6, 24, 42] },
    { total: 292, ecPerBlock: 30, blocks1: 2, data1: 116, blocks2: 0, data2: 0, align: [6, 26, 46] },
    { total: 346, ecPerBlock: 18, blocks1: 2, data1: 68, blocks2: 2, data2: 69, align: [6, 28, 50] },
    { total: 404, ecPerBlock: 20, blocks1: 4, data1: 81, blocks2: 0, data2: 0, align: [6, 30, 54] },
    { total: 466, ecPerBlock: 24, blocks1: 2, data1: 92, blocks2: 2, data2: 93, align: [6, 32, 58] }
  ];

  // Tablas GF(256) con polinomio primitivo 0x11d
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  (function initGF() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  })();

  function gfMul(a, b) {
    return a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]];
  }

  function rsGeneratorPoly(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsEncode(data, ecLen) {
    const gen = rsGeneratorPoly(ecLen);
    const rem = new Uint8Array(ecLen);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ rem[0];
      for (let j = 0; j < ecLen - 1; j++) rem[j] = rem[j + 1];
      rem[ecLen - 1] = 0;
      for (let j = 0; j < ecLen; j++) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
    return rem;
  }

  function encodeData(text) {
    const bytes = new TextEncoder().encode(text);
    let ver = 1;
    while (ver < VERSIONS.length) {
      const info = VERSIONS[ver];
      const dataCap = info.blocks1 * info.data1 + info.blocks2 * info.data2;
      const countBits = ver <= 9 ? 8 : 16;
      const neededBits = 4 + countBits + bytes.length * 8;
      if (Math.ceil(neededBits / 8) <= dataCap) break;
      ver++;
    }
    if (ver >= VERSIONS.length) throw new Error('Texto demasiado largo para QR local');

    const info = VERSIONS[ver];
    const dataCap = info.blocks1 * info.data1 + info.blocks2 * info.data2;
    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    };

    pushBits(0b0100, 4); // Modo Byte
    pushBits(bytes.length, ver <= 9 ? 8 : 16);
    for (const b of bytes) pushBits(b, 8);

    const maxBits = dataCap * 8;
    pushBits(0, Math.min(4, maxBits - bits.length));
    while (bits.length % 8 !== 0) bits.push(0);

    const dataBytes = [];
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      dataBytes.push(b);
    }
    let padIdx = 0;
    const pads = [0xec, 0x11];
    while (dataBytes.length < dataCap) {
      dataBytes.push(pads[padIdx % 2]);
      padIdx++;
    }

    const blocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (let i = 0; i < info.blocks1; i++) {
      const slice = dataBytes.slice(offset, offset + info.data1);
      offset += info.data1;
      blocks.push(slice);
      ecBlocks.push(rsEncode(slice, info.ecPerBlock));
    }
    for (let i = 0; i < info.blocks2; i++) {
      const slice = dataBytes.slice(offset, offset + info.data2);
      offset += info.data2;
      blocks.push(slice);
      ecBlocks.push(rsEncode(slice, info.ecPerBlock));
    }

    const finalBytes = [];
    const maxDataLen = Math.max(info.data1, info.data2);
    for (let i = 0; i < maxDataLen; i++) {
      for (let b = 0; b < blocks.length; b++) {
        if (i < blocks[b].length) finalBytes.push(blocks[b][i]);
      }
    }
    for (let i = 0; i < info.ecPerBlock; i++) {
      for (let b = 0; b < ecBlocks.length; b++) {
        finalBytes.push(ecBlocks[b][i]);
      }
    }
    return { ver, finalBytes };
  }

  function buildMatrix(ver, codewords) {
    const size = ver * 4 + 17;
    const modules = Array.from({ length: size }, () => new Array(size).fill(false));
    const isFunc = Array.from({ length: size }, () => new Array(size).fill(false));

    const setFunc = (r, c, dark) => {
      if (r >= 0 && r < size && c >= 0 && c < size) {
        modules[r][c] = dark;
        isFunc[r][c] = true;
      }
    };

    const drawFinder = (r, c) => {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          const inWhite = dr >= 1 && dr <= 5 && dc >= 1 && dc <= 5;
          const inInner = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
          setFunc(r + dr, c + dc, inOuter && (!inWhite || inInner));
        }
      }
    };

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      setFunc(6, i, i % 2 === 0);
      setFunc(i, 6, i % 2 === 0);
    }

    // Alignment patterns
    const align = VERSIONS[ver].align;
    for (let i = 0; i < align.length; i++) {
      for (let j = 0; j < align.length; j++) {
        if ((i === 0 && j === 0) || (i === 0 && j === align.length - 1) || (i === align.length - 1 && j === 0)) {
          continue;
        }
        const cr = align[i], cc = align[j];
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            setFunc(cr + dr, cc + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
          }
        }
      }
    }

    // Reserve format info & dark module
    for (let i = 0; i <= 8; i++) {
      if (i !== 6) {
        setFunc(8, i, false);
        setFunc(i, 8, false);
      }
    }
    for (let i = 0; i < 8; i++) {
      setFunc(8, size - 1 - i, false);
      setFunc(size - 1 - i, 8, false);
    }
    setFunc(size - 8, 8, true);

    // Version info for ver >= 7
    if (ver >= 7) {
      let rem = ver;
      for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
      const bits = (ver << 12) | rem;
      for (let i = 0; i < 18; i++) {
        const bit = ((bits >>> i) & 1) !== 0;
        const a = size - 11 + (i % 3);
        const b = Math.floor(i / 3);
        setFunc(b, a, bit);
        setFunc(a, b, bit);
      }
    }

    // Colocar bits de datos en zigzag
    let bitIdx = 0;
    const totalBits = codewords.length * 8;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) {
        for (let j = 0; j < 2; j++) {
          const c = right - j;
          const upward = ((right + 1) & 2) === 0;
          const r = upward ? size - 1 - vert : vert;
          if (!isFunc[r][c] && bitIdx < totalBits) {
            const dark = ((codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1) !== 0;
            modules[r][c] = dark;
            bitIdx++;
          }
        }
      }
    }

    // Mask 0 ((r + c) % 2 === 0) + Format bits para Nivel L (01) y Mask 000
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFunc[r][c] && (r + c) % 2 === 0) {
          modules[r][c] = !modules[r][c];
        }
      }
    }

    // Calcular bits de formato BCH(15,5) para ECC=01 (L), Mask=000 -> data = 0b01000 = 8
    const fmtData = (0b01 << 3) | 0;
    let rem = fmtData;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const fmtBits = ((fmtData << 10) | rem) ^ 0x5412;

    const getBit = (i) => ((fmtBits >>> i) & 1) !== 0;
    for (let i = 0; i <= 5; i++) setFunc(8, i, getBit(i));
    setFunc(8, 7, getBit(6));
    setFunc(8, 8, getBit(7));
    setFunc(7, 8, getBit(8));
    for (let i = 9; i < 15; i++) setFunc(14 - i, 8, getBit(i));

    for (let i = 0; i < 8; i++) setFunc(8, size - 1 - i, getBit(i));
    for (let i = 8; i < 15; i++) setFunc(size - 15 + i, 8, getBit(i));
    setFunc(size - 8, 8, true);

    return modules;
  }

  function renderQRToSVG(text, pixelSize = 190) {
    try {
      const { ver, finalBytes } = encodeData(text);
      const matrix = buildMatrix(ver, finalBytes);
      const n = matrix.length;
      const border = 3;
      const view = n + border * 2;
      let path = '';
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          if (matrix[r][c]) {
            path += `M${c + border},${r + border}h1v1h-1z`;
          }
        }
      }
      return `<svg xmlns="http://www.w3.org/2000/svg" width="${pixelSize}" height="${pixelSize}" viewBox="0 0 ${view} ${view}" shape-rendering="crispEdges" style="border-radius:12px;background:#ffffff;display:block;margin:0 auto;">
        <rect width="100%" height="100%" fill="#ffffff"/>
        <path d="${path}" fill="#0f172a"/>
      </svg>`;
    } catch (err) {
      return `<div class="qr-fallback">Código demasiado largo para QR (${err.message})</div>`;
    }
  }

  global.QRMini = { renderQRToSVG };
})(window);
