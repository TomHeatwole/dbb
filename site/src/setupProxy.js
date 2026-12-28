// CRA src/setupProxy.js — used instead of the package.json "proxy" field.
// Only forward /api to the local API so SPA routes like /auth/callback are
// never swallowed. When port 3001 is down, return JSON instead of the
// webpack-dev-server "Proxy error: ..." plaintext that breaks res.json().

const path = require('path');
const { createProxyMiddleware } = require('http-proxy-middleware');

const API_TARGET = 'http://127.0.0.1:3001';

module.exports = function setupProxy(app) {
  // Standalone /games UI lives in public/games and must not fall through to the
  // Hwang Dynasty SPA. CRA serves /games/index.html, but /games itself needs this.
  app.get(['/games', '/games/', '/games/:gameId', '/games/:gameId/'], (req, res, next) => {
    if (req.params.gameId && /\./.test(req.params.gameId)) return next();
    const file = req.params.gameId === 'ransom' ? 'ransom.html' : 'index.html';
    res.sendFile(path.join(__dirname, '..', 'public', 'games', file));
  });

  app.use(
    '/api',
    createProxyMiddleware({
      target: API_TARGET,
      changeOrigin: true,
      onError(err, req, res) {
        if (res.headersSent) return;
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          error: 'Local API is not running. Start it with npm run api --prefix site',
          details: err.message,
        }));
      },
    })
  );

  app.use(
    ['/sop-static.txt', '/SOP-static.txt'],
    createProxyMiddleware({
      target: API_TARGET,
      changeOrigin: true,
      onError(err, req, res) {
        if (res.headersSent) return;
        res.writeHead(502, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'private, no-store, no-cache, must-revalidate',
        });
        res.end(`Local API is not running. Start it with npm run api --prefix site\n${err.message}\n`);
      },
    })
  );
};
