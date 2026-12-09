// 決定論的 32 ビット整数ハッシュ（SPEC 6 章）。
// Math.random の代わりにこれを使う。どの環境でも 1 ビットも変わらない。

/** 32 ビット符号なし整数を混ぜる（Murmur3 finalizer 相当）。 */
export function mix32(x: number): number {
  let h = x | 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** 複数の整数から決定論的な 32 ビット符号なし整数を作る。 */
export function hashInts(a: number, b = 0, c = 0, d = 0): number {
  let h = mix32(a ^ 0x9e3779b9);
  h = mix32((h + Math.imul(b | 0, 0x85ebca6b)) | 0);
  h = mix32((h + Math.imul(c | 0, 0xc2b2ae35)) | 0);
  h = mix32((h + Math.imul(d | 0, 0x27d4eb2f)) | 0);
  return h >>> 0;
}

/** 複数の数値から [0, 1) の決定論的浮動小数を返す。 */
export function hash01(a: number, b = 0, c = 0, d = 0): number {
  return hashInts(Math.round(a * 1024), Math.round(b * 1024), Math.round(c * 1024), Math.round(d * 1024)) / 4294967296;
}

/** 正の剰余（負数でも 0..m-1 に収まる）。 */
export function posMod(n: number, m: number): number {
  if (m <= 0) return 0;
  const r = n % m;
  return r < 0 ? r + m : r;
}
