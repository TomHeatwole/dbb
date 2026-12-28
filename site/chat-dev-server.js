// Standalone dev API server for local development.
// Delegates POST /api/chat to api/chat.js (the same handler used by Vercel).
// Run alongside `npm start` using: npm run api --prefix site

const fs = require('fs');
const path = require('path');
const http = require('http');
const { URL } = require('url');

// Load .env.local (best-effort)
try {
  const envContent = fs.readFileSync(path.join(__dirname, '.env.local'), 'utf8');
  for (const line of envContent.split('\n')) {
    const match = line.match(/^([^#=\s][^=]*)=(.*)$/);
    if (match) {
      const key = match[1].trim();
      const val = match[2].trim().replace(/^['"]|['"]$/g, '');
      if (!process.env[key]) process.env[key] = val;
    }
  }
} catch (_) {}

const PORT = 3001;

// Shim Express-style res methods onto Node's ServerResponse so api/chat.js works unchanged
function shimResponse(res) {
  res.status = function(code) { this.statusCode = code; return this; };
  res.json   = function(data) {
    this.setHeader('Content-Type', 'application/json');
    this.end(JSON.stringify(data));
  };
  return res;
}

const server = http.createServer(async (req, res) => {
  shimResponse(res);

  const pathname = (req.url || '').split('?')[0];

  const postHandlers = {
    '/api/chat': './api/chat.mjs',
    '/api/search': './api/search.mjs',
    '/api/exchange': './api/exchange.mjs',
    '/api/onboard': './api/auth.mjs',
    '/api/auth': './api/auth.mjs',
    '/api/playoff-hproj': './api/auth.mjs',
    '/api/games': './api/auth.mjs',
    '/api/tts': './api/auth.mjs',
  };

  const getHandlers = {
    '/api/fanduel-sop': './api/fanduel-sop.mjs',
    '/api/ncaaf-drives': './api/ncaaf-drives.mjs',
    '/api/rawarb': './api/rawarb.mjs',
    '/api/rawarb-deep': './api/rawarb.mjs',
    '/api/tdarb': './api/rawarb.mjs',
    '/api/pl-corners': './api/pl-corners.mjs',
    '/api/mls-corners': './api/pl-corners.mjs',
    '/api/dk-corners': './lib/dk-corners.mjs',
    '/api/kalshi-corners': './lib/kalshi-corners.mjs',
    '/api/draftkings-goal-method': './api/fanduel-sop.mjs',
    '/api/kalshi-sop': './api/fanduel-sop.mjs',
    '/api/sop-static': './lib/sop-static.mjs',
    '/sop-static.txt': './lib/sop-static.mjs',
    '/SOP-static.txt': './lib/sop-static.mjs',
    '/api/exchange': './api/exchange.mjs',
    '/api/me': './api/auth.mjs',
    '/api/auth': './api/auth.mjs',
    '/api/playoff-hproj': './api/auth.mjs',
    '/api/games': './api/auth.mjs',
    '/api/tts': './api/auth.mjs',
    '/api/track-drives': './api/ncaaf-drives.mjs',
    '/api/track-sop2': './api/fanduel-sop.mjs',
    '/api/track-corners': './api/pl-corners.mjs',
  };

  const handlerName =
  req.method === 'POST' ? postHandlers[pathname]
    : req.method === 'GET' ? getHandlers[pathname]
      : null;

  if (handlerName && (req.method === 'GET' || req.method === 'POST')) {
    const runHandler = async (body) => {
      try {
        req.body = body;
        const parsed = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
        req.query = Object.fromEntries(parsed.searchParams);
        if (pathname === '/api/mls-corners' && !req.query.league) {
          req.query.league = 'mls';
        }
        if (pathname === '/api/rawarb-deep' && !req.query.deep) {
          req.query.deep = '1';
        }
        if (pathname === '/api/tdarb' && !req.query.tdarb) {
          req.query.tdarb = '1';
        }
        if (pathname === '/api/draftkings-goal-method' && !req.query.source) {
          req.query.source = 'dk';
        }
        if (pathname === '/api/kalshi-sop' && !req.query.source) {
          req.query.source = 'kalshi';
        }
        if (pathname === '/api/track-drives') {
          req.query.track = '1';
        }
        if (pathname === '/api/track-sop2') {
          req.query.track = '1';
          if (!req.query.soccer) req.query.soccer = 'all';
        }
        if (pathname === '/api/track-corners') {
          req.query.track = '1';
        }
        if (pathname === '/api/playoff-hproj') {
          req.query.playoffHproj = '1';
        }
        if (pathname === '/api/games') {
          req.query.games = '1';
        }
        if (pathname === '/api/tts') {
          req.query.tts = '1';
        }
        const { default: handler } = await import(`${handlerName}?v=${Date.now()}`);
        await handler(req, res);
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('Handler error:', err);
        res.status(500).json({ error: err.message });
      }
    };

    if (req.method === 'POST') {
      const MAX_BODY = 4 * 1024 * 1024;
      let body = '';
      let size = 0;
      let tooLarge = false;
      req.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_BODY) {
          if (!tooLarge) {
            tooLarge = true;
            res.status(413).json({ error: 'Request too large.' });
          }
          return;
        }
        body += chunk;
      });
      req.on('end', async () => {
        if (tooLarge) return;
        try {
          await runHandler(JSON.parse(body));
        } catch {
          res.status(400).json({ error: 'Invalid JSON' });
        }
      });
      return;
    }

    await runHandler(undefined);
    return;
  }

  res.status(404).json({ error: 'Not found' });
});

// eslint-disable-next-line no-console
server.listen(PORT, () => console.log(`Chat dev server running on http://localhost:${PORT}`));
