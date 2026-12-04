// Real Chromium Browser UI & Responsive Layout Tests (320px..1440px + Lenovo Tab P12 Portrait 800x1280 & Landscape 1280x800)
import http from 'http';
import fs from 'fs';
import path from 'path';
import assert from 'assert';
import { chromium } from 'playwright';

const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.css': 'text/css' };
const server = http.createServer((req, res) => {
  const rel = (req.url || '/').split('?')[0];
  const fp = path.join(process.cwd(), rel === '/' ? 'index.html' : rel);
  if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) { res.writeHead(404); res.end('Not found'); return; }
  res.writeHead(200, { 'content-type': MIME[path.extname(fp)] || 'application/octet-stream' });
  fs.createReadStream(fp).pipe(res);
});

fs.mkdirSync('test-screenshots', { recursive: true });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const baseUrl = `http://127.0.0.1:${server.address().port}/`;

const browser = await chromium.launch();
const viewports = [
  { name: 'mobile-320', width: 320, height: 640 },
  { name: 'mobile-360', width: 360, height: 740 },
  { name: 'mobile-390', width: 390, height: 844 },
  { name: 'mobile-430', width: 430, height: 932 },
  { name: 'mobile-540', width: 540, height: 960 },
  { name: 'mobile-600', width: 600, height: 960 },
  { name: 'tablet-760', width: 760, height: 1024 },
  { name: 'lenovo-p12-portrait-800x1280', width: 800, height: 1280 },
  { name: 'tablet-900', width: 900, height: 1200 },
  { name: 'tablet-1024', width: 1024, height: 768 },
  { name: 'tablet-1180', width: 1180, height: 820 },
  { name: 'lenovo-p12-landscape-1280x800', width: 1280, height: 800 },
  { name: 'desktop-1440', width: 1440, height: 900 },
];

const pageErrors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on('pageerror', e => pageErrors.push(e.message));
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('h2', { timeout: 10000 });
  await page.screenshot({ path: 'test-screenshots/01-login-1280x800.png', fullPage: true });

  // Enter Demo Mode & verify key screens + screenshots
  await page.click('text=Try Demo Mode');
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'test-screenshots/02-owner-dashboard-1280x800.png', fullPage: true });

  for (const [slug, tabCode] of [
    ['03-inventory', "goTab('items')"],
    ['04-purchase', "goTab('purchases','direct')"],
    ['05-billing', "goTab('bills')"],
    ['06-bank-recon', "goTab('bankRecon')"],
    ['07-subscription', "goTab('subscription')"],
  ]) {
    await page.evaluate(tabCode);
    await page.waitForTimeout(250);
    await page.screenshot({ path: `test-screenshots/${slug}-1280x800.png`, fullPage: false });
  }

  // Test all 13 viewport profiles for zero horizontal document overflow
  for (const vp of viewports) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.waitForTimeout(150);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    console.log(`viewport ${vp.name} (${vp.width}x${vp.height}): overflow=${overflow}px`);
    assert.ok(overflow <= 2, `Horizontal overflow ${overflow}px at ${vp.name}`);
    if (vp.name.includes('lenovo-p12-portrait')) {
      await page.screenshot({ path: 'test-screenshots/08-lenovo-p12-portrait-800x1280.png', fullPage: false });
    }
  }
  assert.strictEqual(pageErrors.length, 0, 'Uncaught page errors: ' + pageErrors.join('; '));
  console.log(`\nALL ${viewports.length} browser viewport tests passed with 0 page errors!`);
} finally {
  await browser.close();
  server.close();
}
