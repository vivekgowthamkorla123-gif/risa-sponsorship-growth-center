// Storage adapter. Two back-ends, same interface:
//   - Supabase (production / Vercel): set SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY
//   - Local JSON file (development): data/local-store.json  (default when Supabase env is absent)
// Records are append-only rows: { id, collection, rec_id, data, created_at }.
// The engine replays them on top of the source dataset (history tables append,
// entity tables upsert), so every edit is auditable and "Reset" simply clears them.
'use strict';
const fs = require('fs');
const path = require('path');

const SB_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY || '';
const useSupabase = !!(SB_URL && SB_KEY && !/YOUR-PROJECT|your-service-role/i.test(SB_URL + SB_KEY));
const FILE = process.env.LOCAL_STORE_FILE || path.join(__dirname, '..', 'data', 'local-store.json');

let memCache = null; // used when the file system is read-only (e.g. Vercel without Supabase)

function sbHeaders(extra) {
  return Object.assign({ apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json' }, extra || {});
}

async function readAll() {
  if (useSupabase) {
    const out = []; const page = 1000;
    for (let offset = 0; ; offset += page) {
      const r = await fetch(`${SB_URL}/rest/v1/records?select=id,collection,rec_id,data,created_at&order=id.asc&limit=${page}&offset=${offset}`, { headers: sbHeaders() });
      if (!r.ok) throw new Error(`Supabase read failed (${r.status}): ${await r.text()}`);
      const rows = await r.json(); out.push(...rows);
      if (rows.length < page) break;
    }
    return out;
  }
  if (memCache) return memCache;
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) { return []; }
}

async function append(items) {
  const now = new Date().toISOString();
  const rows = items.map((x) => ({ collection: x.collection, rec_id: x.rec_id || null, data: x.data, created_at: now }));
  if (useSupabase) {
    const r = await fetch(`${SB_URL}/rest/v1/records`, { method: 'POST', headers: sbHeaders({ Prefer: 'return=minimal' }), body: JSON.stringify(rows) });
    if (!r.ok) throw new Error(`Supabase write failed (${r.status}): ${await r.text()}`);
    return rows.length;
  }
  const all = await readAll();
  let id = all.length ? all[all.length - 1].id : 0;
  rows.forEach((r) => all.push(Object.assign({ id: ++id }, r)));
  try { fs.writeFileSync(FILE, JSON.stringify(all)); } catch (e) { memCache = all; }
  return rows.length;
}

async function clear(collections) {
  if (useSupabase) {
    const filter = collections && collections.length ? `collection=in.(${collections.map(encodeURIComponent).join(',')})` : 'id=gte.0';
    const r = await fetch(`${SB_URL}/rest/v1/records?${filter}`, { method: 'DELETE', headers: sbHeaders({ Prefer: 'return=minimal' }) });
    if (!r.ok) throw new Error(`Supabase delete failed (${r.status}): ${await r.text()}`);
    return true;
  }
  let all = await readAll();
  all = collections && collections.length ? all.filter((r) => !collections.includes(r.collection)) : [];
  try { fs.writeFileSync(FILE, JSON.stringify(all)); } catch (e) { memCache = all; }
  return true;
}

module.exports = { readAll, append, clear, backend: useSupabase ? 'supabase' : 'local-file' };
