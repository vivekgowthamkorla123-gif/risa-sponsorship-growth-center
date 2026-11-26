// Minimal, dependency-free .xlsx reader (Node only; uses built-in zlib).
// Reads every worksheet into an array of row objects keyed by the header row.
// Dates are stored by Excel as serial numbers in IST wall-clock time; the
// dataset normaliser (public/engine.js -> normalizeDataset) converts them.
'use strict';
const zlib = require('zlib');

function readZip(buf) {
  // Find End Of Central Directory record
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 70000); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not a valid .xlsx (zip) file');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = {};
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('Corrupt zip directory');
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOff = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nameLen).toString('utf8');
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const start = localOff + 30 + lNameLen + lExtraLen;
    const raw = buf.slice(start, start + csize);
    files[name] = method === 0 ? raw : zlib.inflateRawSync(raw);
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

function decode(s) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&amp;/g, '&');
}
function textOf(xml) {
  // concatenate all <t> runs
  let out = ''; const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g; let m;
  while ((m = re.exec(xml))) out += decode(m[1]);
  return out;
}
function colIndex(ref) {
  const letters = ref.replace(/[0-9]/g, ''); let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function parseXlsx(buf) {
  const files = readZip(buf);
  const get = (n) => (files[n] ? files[n].toString('utf8') : null);
  const shared = [];
  const ss = get('xl/sharedStrings.xml');
  if (ss) { const re = /<si>([\s\S]*?)<\/si>/g; let m; while ((m = re.exec(ss))) shared.push(textOf(m[1])); }
  const wb = get('xl/workbook.xml');
  const rels = get('xl/_rels/workbook.xml.rels') || '';
  const relMap = {};
  rels.replace(/<Relationship\b[^>]*>/g, (tag) => {
    const id = (tag.match(/Id="([^"]+)"/) || [])[1];
    const target = (tag.match(/Target="([^"]+)"/) || [])[1];
    if (id && target) relMap[id] = target.replace(/^\/?xl\//, '').replace(/^\//, '');
    return tag;
  });
  const sheets = {};
  const sheetTags = wb.match(/<sheet\b[^>]*>/g) || [];
  for (const tag of sheetTags) {
    const name = decode((tag.match(/name="([^"]+)"/) || [])[1] || '');
    const rid = (tag.match(/r:id="([^"]+)"/) || [])[1];
    const path = 'xl/' + relMap[rid];
    const xml = get(path);
    if (!xml) continue;
    const rows = [];
    const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g; let rm;
    while ((rm = rowRe.exec(xml))) {
      const cells = [];
      const cRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g; let cm;
      while ((cm = cRe.exec(rm[1]))) {
        const attrs = cm[1]; const inner = cm[2] || '';
        const ref = (attrs.match(/r="([A-Z]+\d+)"/) || [])[1];
        const t = (attrs.match(/t="([^"]+)"/) || [])[1];
        const vm = inner.match(/<v>([\s\S]*?)<\/v>/);
        let val = null;
        if (t === 's') val = vm ? shared[+vm[1]] : null;
        else if (t === 'inlineStr') val = textOf(inner);
        else if (t === 'str') val = vm ? decode(vm[1]) : null;
        else if (t === 'b') val = vm ? vm[1] === '1' : null;
        else if (vm) { const num = Number(vm[1]); val = Number.isNaN(num) ? decode(vm[1]) : num; }
        const idx = ref ? colIndex(ref) : cells.length;
        cells[idx] = val;
      }
      rows.push(cells);
    }
    if (!rows.length) { sheets[name] = []; continue; }
    const header = rows[0].map((h) => (h == null ? null : String(h).trim()));
    const objs = [];
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i]; if (!r || r.every((v) => v == null || v === '')) continue;
      const o = {}; header.forEach((h, j) => { if (h) o[h] = r[j] === undefined ? null : r[j]; });
      objs.push(o);
    }
    sheets[name] = objs;
  }
  return sheets;
}

module.exports = { parseXlsx };
