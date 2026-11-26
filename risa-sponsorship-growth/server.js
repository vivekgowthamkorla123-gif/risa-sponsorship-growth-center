// Local development server — zero dependencies.  Run:  node server.js   then open http://localhost:3000
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');

// tiny .env loader (no dotenv dependency)
const envFile = path.join(__dirname, '.env');
if (fs.existsSync(envFile)) {
  fs.readFileSync(envFile, 'utf8').split(/\r?\n/).forEach((line) => {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/); if (!m || line.trim().startsWith('#')) return;
    process.env[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, ''); // .env wins over stale shell/VS Code variables
  });
}
const { handle } = require('./lib/router');
const store = require('./lib/store');

const PUB = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.pdf': 'application/pdf' };

const server = http.createServer((req, res) => {
  if (req.url.startsWith('/api/') || req.url === '/api') return handle(req, res);
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  const file = path.normalize(path.join(PUB, p));
  if (!file.startsWith(PUB)) { res.statusCode = 403; return res.end('Forbidden'); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.statusCode = 404; return res.end('Not found'); }
    res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
    res.end(buf);
  });
});
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Sponsorship Growth Center running at http://localhost:${PORT}`);
  console.log(`Storage: ${store.backend} | Gemini: ${process.env.GEMINI_API_KEY ? 'configured' : 'NOT configured (set GEMINI_API_KEY in .env)'}`);
});
