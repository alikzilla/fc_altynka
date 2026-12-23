const { chromium } = require('playwright'); const http = require('http'); const fs = require('fs'); const path = require('path');
// Рабочая папка: scene.html, этот скрипт и node_modules/three (npm i three@0.170) рядом.
const root = process.argv[2] ?? __dirname;
const srv = http.createServer((q, r) => { const f = path.join(root, decodeURIComponent(q.url.split('?')[0])); fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': f.endsWith('.js') ? 'text/javascript' : 'text/html' }); r.end(d); }); }).listen(8099);
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage(); p.on('console', m => console.log(m.text())); p.on('pageerror', e => console.log('ERR', e.message));
  await p.goto('http://localhost:8099/scene.html'); await p.waitForFunction(() => window.ready, null, { timeout: 30000 });
  for (const n of await p.evaluate(() => window.names)) { const url = await p.evaluate(n => window.render(n), n); fs.writeFileSync(`${root}/out/${n}.png`, Buffer.from(url.split(',')[1], 'base64')); console.log('ok', n); }
  await b.close(); srv.close();
})();
