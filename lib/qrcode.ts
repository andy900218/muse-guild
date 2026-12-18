// 前端 QR code 產生（分享卡用）：純本機運算，不外送任何資料、不呼叫外部服務。
// Byte mode、錯誤修正等級 M、版本 1–6（足夠邀請連結長度）。
// 回傳模組矩陣（true=黑），呼叫端自行繪製並保留四周 quiet zone。

const EC_TABLE: Record<number, { total: number; ecPerBlock: number; blocks: number }> = {
  1: { total: 26, ecPerBlock: 10, blocks: 1 },
  2: { total: 44, ecPerBlock: 16, blocks: 1 },
  3: { total: 70, ecPerBlock: 26, blocks: 1 },
  4: { total: 100, ecPerBlock: 18, blocks: 2 },
  5: { total: 134, ecPerBlock: 24, blocks: 2 },
  6: { total: 172, ecPerBlock: 16, blocks: 4 },
};
const ALIGN: Record<number, number[]> = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34] };
const REMAINDER: Record<number, number> = { 1: 0, 2: 7, 3: 7, 4: 7, 5: 7, 6: 7 };

// GF(256) 運算（原始多項式 x^8+x^4+x^3+x^2+1）
const EXP = new Array(512).fill(0);
const LOG = new Array(256).fill(0);
{
  let x = 1;
  for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}
const gmul = (a: number, b: number) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

function rsGenerator(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= gmul(poly[j], EXP[i]);
      next[j + 1] ^= poly[j];
    }
    poly = next;
  }
  return poly; // 低次到高次，最高次係數為 1
}
function rsEncode(data: number[], ecLen: number): number[] {
  const gen = rsGenerator(ecLen);
  const res = new Array(ecLen).fill(0);
  for (const byte of data) {
    const factor = byte ^ res.shift()!;
    res.push(0);
    for (let i = 0; i < ecLen; i++) res[i] ^= gmul(gen[ecLen - 1 - i], factor);
  }
  return res;
}

export function qrModules(text: string): boolean[][] {
  const bytes = Array.from(new TextEncoder().encode(text));
  let version = 0;
  for (let v = 1; v <= 6; v++) {
    const { total, ecPerBlock, blocks } = EC_TABLE[v];
    const dataCw = total - ecPerBlock * blocks;
    if (4 + 8 + bytes.length * 8 <= dataCw * 8) { version = v; break; }
  }
  if (!version) throw new Error('QR 內容太長');
  const { total, ecPerBlock, blocks } = EC_TABLE[version];
  const dataCw = total - ecPerBlock * blocks;

  // 資料位元流：mode(0100) + 長度(8) + bytes + terminator + padding
  const bits: number[] = [];
  const push = (val: number, len: number) => { for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1); };
  push(0b0100, 4); push(bytes.length, 8);
  for (const b of bytes) push(b, 8);
  push(0, Math.min(4, dataCw * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, bit) => (a << 1) | bit, 0));
  for (let pad = 0xec; data.length < dataCw; pad ^= 0xec ^ 0x11) data.push(pad);

  // 分塊、EC、交錯
  const perBlock = dataCw / blocks;
  const dataBlocks: number[][] = [], ecBlocks: number[][] = [];
  for (let i = 0; i < blocks; i++) {
    const block = data.slice(i * perBlock, (i + 1) * perBlock);
    dataBlocks.push(block);
    ecBlocks.push(rsEncode(block, ecPerBlock));
  }
  const finalBits: number[] = [];
  const pushByte = (b: number) => { for (let i = 7; i >= 0; i--) finalBits.push((b >> i) & 1); };
  for (let i = 0; i < perBlock; i++) for (const block of dataBlocks) pushByte(block[i]);
  for (let i = 0; i < ecPerBlock; i++) for (const block of ecBlocks) pushByte(block[i]);
  for (let i = 0; i < REMAINDER[version]; i++) finalBits.push(0);

  // 矩陣與功能圖案
  const size = version * 4 + 17;
  const mod: (boolean | null)[][] = Array.from({ length: size }, () => new Array(size).fill(null));
  const set = (x: number, y: number, v: boolean) => { if (x >= 0 && x < size && y >= 0 && y < size) mod[y][x] = v; };
  const finder = (x0: number, y0: number) => {
    for (let dy = -1; dy <= 7; dy++) for (let dx = -1; dx <= 7; dx++) {
      const separator = dx === -1 || dx === 7 || dy === -1 || dy === 7;
      const edge = dx === 0 || dx === 6 || dy === 0 || dy === 6;
      const core = dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4;
      set(x0 + dx, y0 + dy, !separator && (edge || core));
    }
  };
  finder(0, 0); finder(size - 7, 0); finder(0, size - 7);
  for (let i = 8; i < size - 8; i++) { set(i, 6, i % 2 === 0); set(6, i, i % 2 === 0); }
  for (const cy of ALIGN[version]) for (const cx of ALIGN[version]) {
    if ((cx === 6 && cy === 6) || (cx === 6 && cy === size - 7) || (cx === size - 7 && cy === 6)) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++)
      set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  set(8, size - 8, true); // dark module
  // 預留 format info 位置
  for (let i = 0; i <= 8; i++) { if (mod[8][i] === null) mod[8][i] = false; if (mod[i][8] === null) mod[i][8] = false; }
  for (let i = 0; i < 8; i++) { mod[8][size - 1 - i] = false; mod[size - 1 - i][8] = false; }
  mod[size - 8][8] = true;

  // 資料填入（之字形，mask 2：x%3===0 反轉；格式位會標明 mask）
  const MASK = 2;
  let bitIdx = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (mod[y][x] === null) {
          let bit = bitIdx < finalBits.length ? finalBits[bitIdx++] === 1 : false;
          if (x % 3 === 0) bit = !bit;
          mod[y][x] = bit;
        }
      }
    }
  }

  // Format info：EC 等級 M = 00，BCH(15,5) 產生器 0x537，遮罩 0x5412
  const data5 = (0b00 << 3) | MASK;
  let rem = data5;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ (((rem >> 9) & 1) * 0x537);
  const format = ((data5 << 10) | (rem & 0x3ff)) ^ 0x5412;
  const fbit = (i: number) => ((format >> i) & 1) === 1;
  // 依序由最高位元（bit14）放到 bit0
  const seq: [number, number][] = [
    [0, 8], [1, 8], [2, 8], [3, 8], [4, 8], [5, 8], [7, 8], [8, 8], [8, 7],
    [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0],
  ];
  seq.forEach(([x, y], i) => { mod[y][x] = fbit(14 - i); });
  for (let i = 0; i < 7; i++) mod[size - 1 - i][8] = fbit(14 - i);
  for (let i = 0; i < 8; i++) mod[8][size - 8 + i] = fbit(7 - i);
  mod[size - 8][8] = true;

  return mod.map(row => row.map(v => v === true));
}
