// Weighs every page on a phone and a laptop: bytes at the load event (first view), and in total after scrolling to the end.
// Usage: node qa/weigh.mjs [baseURL]   (start the site first: node qa/serve.mjs)
// Budgets come from qa/budgets.json. Exit code 1 when a page is over budget.
import { chromium } from '@playwright/test';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const base = process.argv[2] || 'http://localhost:5174';
const budgets = JSON.parse(readFileSync(new URL('./budgets.json', import.meta.url)));
const devices = {
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 },
  laptop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 },
};

const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
const rows = [];
let over = 0;
const only = process.env.PAGES ? process.env.PAGES.split(',') : budgets.pages;
for (const name of only) {
  for (const [dev, opts] of Object.entries(devices)) {
    const ctx = await browser.newContext(opts);
    const page = await ctx.newPage();
    await page.addInitScript(() => {
      window.__cls = 0;
      let start = -Infinity, previous = -Infinity, session = 0;
      new PerformanceObserver(({ getEntries }) => {
        for (const { startTime, value, hadRecentInput } of getEntries()) {
          if (hadRecentInput) continue;
          if (startTime - previous >= 1000 || startTime - start >= 5000) {
            start = startTime;
            session = 0;
          }
          previous = startTime;
          session += value;
          window.__cls = Math.max(window.__cls, session);
        }
      }).observe({ type: 'layout-shift', buffered: true });
    });
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Page.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    // Bytes on the wire per request: loadingFinished gives the exact compressed size; a clip that is
    // cut off mid-download only has its dataReceived chunks.
    const req = {};
    const at = () => Object.values(req).reduce((a, r) => a + r.bytes, 0);
    cdp.on('Network.responseReceived', (e) => { req[e.requestId] = { type: e.type, url: e.response.url, bytes: 0, chunks: 0 }; });
    cdp.on('Network.dataReceived', (e) => {
      const r = req[e.requestId]; if (!r) return;
      r.chunks += e.encodedDataLength || 0; r.bytes = Math.max(r.bytes, r.chunks);
    });
    cdp.on('Network.loadingFinished', (e) => { const r = req[e.requestId]; if (r) r.bytes = e.encodedDataLength; });
    // First view = everything the page needs to show itself (bytes at the load event). Clips start after
    // load by design, so they count in the total, not here.
    // Snapshot inside the load event itself, before clips.js starts any clip.
    let first = 0;
    cdp.once('Page.loadEventFired', () => { first = at(); });
    const url = `${base}/${name}.html`;
    const response = await page.goto(url, { waitUntil: 'load' });
    if (!response?.ok()) {
      await browser.close();
      throw new Error(`Could not measure ${url}: HTTP ${response?.status() ?? 'no response'}`);
    }
    await page.waitForTimeout(2500);
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    for (let y = 0; y < height; y += opts.viewport.height * 0.8) {
      await page.evaluate((v) => window.scrollTo(0, v), y);
      await page.waitForTimeout(400);
    }
    await page.waitForTimeout(2500);
    const total = at();
    const byType = {};
    for (const r of Object.values(req)) byType[r.type] = (byType[r.type] || 0) + r.bytes;
    const heaviest = Object.values(req).sort((a, b) => b.bytes - a.bytes).slice(0, 5)
      .map((r) => `${Math.round(r.bytes / 1024)} KB ${r.url.split('/').slice(-2).join('/').slice(0, 60)}`);
    const cls = await page.evaluate(() => window.__cls);
    const b = budgets.limitsKB[name] || budgets.limitsKB.default;
    const ok = first / 1024 <= budgets.firstViewKB && total / 1024 <= b && cls <= budgets.maxCLS;
    if (!ok) over++;
    rows.push({ page: name, device: dev, firstKB: Math.round(first / 1024), totalKB: Math.round(total / 1024), budgetKB: b,
      cls: +cls.toFixed(3), ok, heaviest, byTypeKB: Object.fromEntries(Object.entries(byType).map(([k, v]) => [k, Math.round(v / 1024)])) });
    await ctx.close();
  }
}
await browser.close();
mkdirSync('qa/out', { recursive: true });
writeFileSync('qa/out/weights.json', JSON.stringify(rows, null, 2));
console.log('page'.padEnd(20), 'device'.padEnd(7), 'first'.padStart(7), 'total'.padStart(7), 'budget'.padStart(7), '   CLS', ' ok');
for (const r of rows) {
  console.log(r.page.padEnd(20), r.device.padEnd(7), String(r.firstKB).padStart(7), String(r.totalKB).padStart(7), String(r.budgetKB).padStart(7), String(r.cls).padStart(6), r.ok ? ' ok' : ' OVER');
}
console.log(`\nFirst view budget ${budgets.firstViewKB} KB on every page. ${over} page/device rows over budget.`);
process.exit(over ? 1 : 0);
