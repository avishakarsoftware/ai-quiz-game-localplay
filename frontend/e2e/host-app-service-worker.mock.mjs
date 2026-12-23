// Standalone local Chromium qualification of the exact inline script in built HTML.
// No candidate writes, app execution, real app worker, backend or external network.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';

const args = process.argv.slice(2);
if (!args.includes('--run-local-browser')) throw new Error('Explicit --run-local-browser required.');
function value(key) { const i = args.indexOf(key); if (i < 0 || !args[i + 1]) throw new Error('Missing '+key); return args[i+1]; }
const indexPath = path.resolve(value('--index'));
const expectedHash = value('--index-sha256');
const sessionPolicy = value('--expect-session-only');
assert(['register','skip'].includes(sessionPolicy));
const output = path.resolve(value('--out'));
assert(output.startsWith('/private/tmp/') && !fs.existsSync(output), 'Use a fresh private /tmp result file.');
const require = createRequire(path.resolve(value('--deps-package')));
const { chromium } = require('@playwright/test');
const html = fs.readFileSync(indexPath);
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
assert.equal(sha(html), expectedHash, 'Input index changed.');
const inline = [...html.toString().matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)]
  .map(match => match[1]).filter(script => script.includes('navigator.serviceWorker.register'));
assert.equal(inline.length, 1, 'Expected exactly one inline SW registration script.');
const worker = "self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()));self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));";
const requests = [];
const server = http.createServer((req,res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  requests.push(url.pathname);
  res.setHeader('Cache-Control','no-store');
  if (url.pathname.endsWith('/sw.js')) {
    res.writeHead(200, {'Content-Type':'application/javascript','Service-Worker-Allowed':'/'}); res.end(worker); return;
  }
  if (url.pathname === '/guard-frame') {
    res.writeHead(200, {'Content-Type':'text/html'}); res.end('<!doctype html><iframe src="/join"></iframe>'); return;
  }
  if (['/','/join','/join/ROOM42','/organizer','/revelry/games'].includes(url.pathname)) {
    res.writeHead(200, {'Content-Type':'text/html'}); res.end(html); return;
  }
  // Keep built index bytes unmodified. Deliberately empty the referenced app
  // modules/styles so the real inline script is isolated from application APIs.
  if (url.pathname.endsWith('.js')) { res.writeHead(200,{'Content-Type':'application/javascript'}); res.end(''); return; }
  if (url.pathname.endsWith('.css')) { res.writeHead(200,{'Content-Type':'text/css'}); res.end(''); return; }
  if (/manifest(?:\.json|\.webmanifest)$/.test(url.pathname)) { res.writeHead(200,{'Content-Type':'application/manifest+json'}); res.end('{}'); return; }
  res.writeHead(204); res.end();
});
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
const origin = 'http://127.0.0.1:'+server.address().port;
const browser = await chromium.launch({headless:true});
const cases = [];
const external = [];
async function newContext() {
  const context = await browser.newContext({serviceWorkers:'allow'});
  await context.route('**/*', route => {
    if (new URL(route.request().url()).origin !== origin) { external.push(route.request().url()); return route.abort('blockedbyclient'); }
    return route.continue();
  });
  await context.addInitScript(() => {
    window.__swGuardCalls = [];
    window.__swGuardErrors = [];
    if (!('serviceWorker' in navigator)) throw new Error('Real service-worker API unavailable.');
    const native = navigator.serviceWorker.register.bind(navigator.serviceWorker);
    Object.defineProperty(navigator.serviceWorker,'register',{configurable:true,value:(...args)=>{
      window.__swGuardCalls.push(String(args[0]));
      return native(...args).catch(error=>{window.__swGuardErrors.push(String(error));throw error;});
    }});
  });
  return context;
}
async function inspect(frame, expected) {
  const calls = await frame.evaluate(() => window.__swGuardCalls);
  assert.equal(calls.length, expected, 'Unexpected SW registration count at '+frame.url());
  if (expected) {
    await frame.waitForFunction(async () => (await navigator.serviceWorker.getRegistrations()).some(reg=>Boolean(reg.active)),null,{timeout:5000});
    assert.deepEqual(await frame.evaluate(()=>window.__swGuardErrors),[]);
    assert.equal(new URL(calls[0]).origin,origin);
    assert(new URL(calls[0]).pathname.endsWith('/sw.js'));
  } else {
    assert.equal(await frame.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length),0);
  }
  return calls.map(url=>new URL(url).pathname);
}
try {
  const table = [
    ['/join',1], ['/join?party_id=party-only',1],
    ['/join?session_id=managed-one',sessionPolicy==='skip'?0:1],
    ['/join?session_id=',sessionPolicy==='skip'?0:1],
    ['/join?embed=1',0], ['/join?launch_token=fixture-only',0],
    ['/join?party_games_token=fixture-only',0], ['/join?authoring_token=fixture-only',0],
    ['/revelry/games',0],
  ];
  for (const [route,expected] of table) {
    const context = await newContext();
    try { const page=await context.newPage();await page.goto(origin+route,{waitUntil:'load'});cases.push({route,register_paths:await inspect(page,expected),passed:true}); }
    finally { await context.close(); }
  }
  {
    const context=await newContext();
    try {
      const page=await context.newPage();
      await page.goto(origin+'/join?session_id=managed-one&launch_token=fixture-only',{waitUntil:'load'});
      await inspect(page,0);
      await page.evaluate(()=>{const url=new URL(location.href);url.searchParams.delete('launch_token');history.replaceState({},'',url.pathname+url.search);});
      await page.reload({waitUntil:'load'});
      cases.push({route:'actual reload after launch-token consumption',register_paths:await inspect(page,sessionPolicy==='skip'?0:1),passed:true});
    } finally {await context.close();}
  }
  {
    const context=await newContext();
    try {
      const page=await context.newPage();await page.goto(origin+'/guard-frame',{waitUntil:'load'});
      const child=page.frames().find(frame=>frame.parentFrame());assert(child,'Expected real child frame.');
      cases.push({route:'framed /join',register_paths:await inspect(child,0),passed:true});
    } finally {await context.close();}
  }
  assert.deepEqual(external,[],'External request attempts occurred.');
  fs.writeFileSync(output,JSON.stringify({index:indexPath,index_sha256:sha(html),inline_sha256:sha(inline[0]),session_only_policy:sessionPolicy,cases,passed:cases.length,external_attempts:external,scope:'Built HTML bytes are served verbatim; app assets are intentionally empty; real Chromium/native registration with a harmless local worker. Inline guard only, not React/full-app, existing worker/cache upgrade, native, hosted, or serving-source qualification.'},null,2)+'\n',{flag:'wx',mode:0o600});
  process.stdout.write(JSON.stringify({passed:cases.length,result:output,index_sha256:sha(html)})+'\n');
} finally {
  await browser.close();
  await new Promise(resolve=>server.close(resolve));
}
