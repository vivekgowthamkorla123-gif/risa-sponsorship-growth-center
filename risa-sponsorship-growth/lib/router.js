// HTTP API shared by the local server (server.js) and the Vercel function (api/index.js).
'use strict';
const store = require('./store');
const E = require('../public/engine');
const A = require('./actions');
const C = require('./chat');
const { parseXlsx } = require('./xlsx');
const seed = require('../data/seed.json');

async function loadState() { const records = await store.readAll(); return { state: E.buildState(seed, records), records }; }

async function readBody(req) {
  if (req.body !== undefined && req.body !== null) return typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body;
  return new Promise((resolve, reject) => {
    let data = ''; req.on('data', (c) => { data += c; if (data.length > 8e6) reject(Object.assign(new Error('Body too large'), { status: 413 })); });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(Object.assign(new Error('Invalid JSON'), { status: 400 })); } });
    req.on('error', reject);
  });
}
function send(res, status, obj) {
  res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(obj));
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  let route = url.searchParams.get('route') || url.pathname.replace(/^\/api\/?/, '');
  route = route.replace(/^index\/?/, '').replace(/\/$/, '');
  try {
    if (req.method === 'GET' && route === 'health') return send(res, 200, { ok: true, storage: store.backend, llm: C.configured() ? 'gemini' : 'not-configured', model: C.MODEL });
    if (req.method === 'GET' && route === 'state') {
      const records = await store.readAll();
      return send(res, 200, { seed, records, storage: store.backend, llm: C.configured() ? 'gemini' : 'not-configured', model: C.MODEL });
    }
    if (req.method === 'POST' && route === 'action') {
      const body = await readBody(req);
      const { state } = await loadState();
      const snap = E.snapshot(state, body.as_of);
      const actions = Array.isArray(body.actions) ? body.actions : [body.action];
      const all = []; const summaries = [];
      for (const act of actions) { const p = A.plan(state, snap, act, body.actor === 'copilot' ? 'copilot (confirmed by user)' : 'user'); all.push(...p.records); summaries.push(p.summary); }
      await store.append(all);
      return send(res, 200, { ok: true, summaries });
    }
    if (req.method === 'POST' && route === 'import') {
      const body = await readBody(req);
      let sheets;
      if (body.base64) sheets = parseXlsx(Buffer.from(body.base64, 'base64'));
      else if (body.sheets) sheets = body.sheets;
      else return send(res, 400, { error: 'Send {base64} of an .xlsx file or {sheets:{name:[rows]}}' });
      const ds = E.normalizeDataset(sheets, { name: body.filename || 'Imported dataset', source: 'import', reset_app_layer: !!body.reset_app_layer });
      const required = ['brands', 'campaigns', 'interactions', 'qualification_history', 'opportunities', 'opportunity_history'];
      const missing = required.filter((t) => !ds[t] || !ds[t].length);
      if (missing.length) return send(res, 400, { error: `Missing required sheets: ${missing.join(', ')}. Sheet names must match the original dataset.`, ignored: ds.meta.ignored_sheets });
      if (!ds.event) return send(res, 400, { error: 'Missing Event sheet (needs history_start, history_end, event_starts_at).' });
      await store.append([{ collection: 'dataset', rec_id: 'dataset', data: ds }, { collection: 'audit', data: { at: new Date().toISOString(), actor: 'user', action: 'import_dataset', summary: `Imported ${ds.meta.name}: ${required.map((t) => `${ds[t].length} ${t}`).join(', ')}` } }]);
      return send(res, 200, { ok: true, counts: Object.fromEntries(Object.entries(ds).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.length])), ignored: ds.meta.ignored_sheets });
    }
    if (req.method === 'POST' && route === 'reset') {
      const body = await readBody(req);
      if (body.scope === 'dataset') await store.clear(['dataset']); else await store.clear();
      return send(res, 200, { ok: true });
    }
    if (req.method === 'GET' && route === 'llm-test') {
      const { state } = await loadState();
      return send(res, 200, await C.diagnose(state));
    }
    if (req.method === 'POST' && route === 'chat') {
      const body = await readBody(req);
      const { state } = await loadState();
      const t0 = Date.now();
      const q = String(((body.messages || []).slice(-1)[0] || {}).content || '').slice(0, 80);
      try {
        const out = await C.chat(state, { messages: body.messages, asOf: body.as_of });
        console.log(`[chat] ${Date.now() - t0}ms · ${out.model} · tools: ${out.trace.map((x) => x.tool + (x.ok ? '' : '✗')).join(', ') || 'none'} · "${q}"`);
        return send(res, 200, out);
      } catch (e) {
        console.error(`[chat] ERROR after ${Date.now() - t0}ms (${e.status || ''}): ${e.message} · "${q}"`);
        throw e;
      }
    }
    return send(res, 404, { error: `No route ${req.method} /api/${route}` });
  } catch (err) {
    return send(res, err.status && err.status < 600 ? err.status : 500, { error: err.message });
  }
}

module.exports = { handle, loadState };
