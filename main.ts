// Fastest top-10 word frequency (Node, stdlib only).
// Reads the single /input/<id>.in (or $MAKEFUN_INPUT_DIR), writes /output/<id>.out.
//
// Hot path: a single-pass byte scan packs each word of <=11 letters exactly
// into two 5-bit-per-letter integers (first 5 letters, next 6, each with a
// sentinel bit) and counts it in a custom open-addressing hash table over
// typed arrays -- no string is allocated per token, and the packed key is
// the word itself, so hash collisions only cost probes, never correctness.
// Words of <=3 letters index a direct count array by their packed code.
// Words over 11 letters fall back to a Map keyed by the exact string slice.
// If a sample shows very long words on average, the native regex scan plus
// a string Map beats scanning every byte in JS, so that path is taken.
// The best ten are kept by count descending, then word ascending, decoding
// only candidates whose count can reach the current 10th place.
const fs = require('node:fs');
const path = require('node:path');

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const name = fs.readdirSync(inDir).find((f) => f.endsWith('.in'));
const buf = fs.readFileSync(path.join(inDir, name));
const n = buf.length;

const top = [];
function consider(w, c) {
  if (top.length === 10) {
    const last = top[9];
    if (c < last[1] || (c === last[1] && w >= last[0])) return;
  }
  let j = top.length;
  while (j > 0 && (top[j - 1][1] < c || (top[j - 1][1] === c && top[j - 1][0] > w))) j--;
  top.splice(j, 0, [w, c]);
  if (top.length > 10) top.length = 10;
}
function dec(x) {
  const ch = [];
  while (x > 1) { ch.push(String.fromCharCode(96 + (x & 31))); x >>= 5; }
  return ch.reverse().join('');
}

// Sample the head: long-word texts are counted faster natively.
let longish = false;
{
  const lim = n < 16384 ? n : 16384;
  let words = 0, letters = 0, inw = 0;
  for (let i = 0; i < lim; i++) {
    const b = buf[i];
    if (b >= 97 && b <= 122) { letters++; if (!inw) { words++; inw = 1; } }
    else inw = 0;
  }
  longish = words > 0 && letters > words * 14;
}

if (longish) {
  const m = new Map();
  const words = buf.toString('latin1').match(/[a-z]+/g) || [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    m.set(w, (m.get(w) || 0) + 1);
  }
  for (const [w, c] of m) consider(w, c);
} else {
  let cap = 1 << 14;
  while (cap < n / 16) cap <<= 1;
  let k1 = new Int32Array(cap);
  let k2 = new Int32Array(cap);
  let cnts = new Int32Array(cap);
  let mask = cap - 1;
  let occ = new Int32Array(1 << 16);
  let nocc = 0;
  const direct = new Int32Array(1 << 16); // packed codes of <=3-letter words
  let docc = new Int32Array(1 << 12);
  let ndocc = 0;
  const long = new Map();

  const grow = () => {
    const ok1 = k1, ok2 = k2, oc = cnts;
    cap <<= 1; mask = cap - 1;
    k1 = new Int32Array(cap); k2 = new Int32Array(cap); cnts = new Int32Array(cap);
    for (let j = 0; j < nocc; j++) {
      const s = occ[j], a = ok1[s], b2 = ok2[s];
      let h = (Math.imul(a, 2654435761) ^ Math.imul(b2, 2246822519)) & mask;
      while (cnts[h]) h = (h + 1) & mask;
      k1[h] = a; k2[h] = b2; cnts[h] = oc[s]; occ[j] = h;
    }
  };

  let i = 0;
  while (i < n) {
    let b = buf[i];
    if (b < 97 || b > 122) { i++; continue; }
    const st = i;
    let a = 1, b2 = 1, len = 0;
    while (len < 5 && i < n) { b = buf[i]; if (b < 97 || b > 122) break; a = (a << 5) | (b - 96); len++; i++; }
    if (len === 5) {
      while (len < 11 && i < n) { b = buf[i]; if (b < 97 || b > 122) break; b2 = (b2 << 5) | (b - 96); len++; i++; }
      if (len === 11) while (i < n) { b = buf[i]; if (b < 97 || b > 122) break; len++; i++; }
    }
    if (len <= 3) {
      if (direct[a]++ === 0) {
        if (ndocc === docc.length) { const no = new Int32Array(docc.length * 2); no.set(docc); docc = no; }
        docc[ndocc++] = a;
      }
    } else if (len <= 11) {
      if (nocc > cap * 0.7) grow();
      let h = (Math.imul(a, 2654435761) ^ Math.imul(b2, 2246822519)) & mask;
      for (;;) {
        if (cnts[h] === 0) {
          k1[h] = a; k2[h] = b2; cnts[h] = 1;
          if (nocc === occ.length) { const no = new Int32Array(occ.length * 2); no.set(occ); occ = no; }
          occ[nocc++] = h;
          break;
        }
        if (k1[h] === a && k2[h] === b2) { cnts[h]++; break; }
        h = (h + 1) & mask;
      }
    } else {
      const w = buf.toString('latin1', st, i);
      long.set(w, (long.get(w) || 0) + 1);
    }
  }

  for (let j = 0; j < nocc; j++) {
    const h = occ[j], c = cnts[h];
    if (top.length === 10 && c < top[9][1]) continue;
    consider(dec(k1[h]) + (k2[h] > 1 ? dec(k2[h]) : ''), c);
  }
  for (let j = 0; j < ndocc; j++) {
    const a = docc[j], c = direct[a];
    if (top.length === 10 && c < top[9][1]) continue;
    consider(dec(a), c);
  }
  for (const [w, c] of long) consider(w, c);
}

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(
  path.join(outDir, name.slice(0, -3) + '.out'),
  top.map(([w, c]) => w + ' ' + c).join('\n') + (top.length ? '\n' : '')
);
