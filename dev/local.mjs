// Local run: real Postgres engine (PGlite) over a socket, the real API
// handlers, the real static frontend, then screenshots with Chrome.
// This is a dev harness only. Production runs on Vercel with Neon Postgres.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3100;

const db = await PGlite.create({ dataDir: 'memory://' });
const server = new PGLiteSocketServer({ db, port: 5432, host: '127.0.0.1' });
await server.start();
process.env.DATABASE_URL = 'postgres://postgres:postgres@127.0.0.1:5432/postgres';
console.log('pglite socket up on 5432');

const { ensureSchema } = await import(path.join(ROOT, 'lib/db.js'));
await ensureSchema();

// seed: demo parent, two children, ten days of practice
const crypto = await import('node:crypto');
const { q, one } = await import(path.join(ROOT, 'lib/db.js'));
const { LETTERS, updateStrength } = await import(path.join(ROOT, 'lib/engine.js'));

function hashPassword(password, salt) {
  return new Promise((res, rej) =>
    crypto.scrypt(password, salt, 64, (e, k) => (e ? rej(e) : res(k.toString('hex')))));
}

const salt = crypto.randomBytes(16).toString('hex');
const pw = `${salt}:${await hashPassword('demo1234', salt)}`;
await q('DELETE FROM users WHERE email = $1', ['demo@huroofi.app']);
const user = await one(
  'INSERT INTO users (email, name, password_hash) VALUES ($1,$2,$3) RETURNING id',
  ['demo@huroofi.app', 'فاطمة', pw]);

for (const k of [{ name: 'يوسف', age: 7, avatar: '🐯', level: 0.74 },
                 { name: 'ملك', age: 5, avatar: '🦊', level: 0.4 }]) {
  const child = await one(
    'INSERT INTO children (user_id, name, age, avatar) VALUES ($1,$2,$3,$4) RETURNING id',
    [user.id, k.name, k.age, k.avatar]);

  const touched = LETTERS.slice(0, Math.round(LETTERS.length * (0.45 + k.level * 0.5)));
  for (const item of touched) {
    let strength = 0, attempts = 0, correct = 0;
    const rounds = 2 + Math.floor(Math.random() * 6);
    for (let i = 0; i < rounds; i++) {
      const right = Math.random() < k.level;
      strength = updateStrength(strength, right).strength;
      attempts++; if (right) correct++;
    }
    const due = new Date(Date.now() + (strength >= 0.8 ? 3 : 0.2) * 86400000);
    await q(
      `INSERT INTO mastery (child_id, letter, strength, attempts, correct, last_seen, next_due)
       VALUES ($1,$2,$3,$4,$5, now() - ($6 || ' days')::interval, $7)`,
      [child.id, item.l, strength, attempts, correct, String(Math.floor(Math.random() * 8) + 1), due]);
  }

  for (let d = 9; d >= 0; d--) {
    if (d > 0 && Math.random() < 0.22) continue;
    const total = 8 + Math.floor(Math.random() * 5);
    let correct = 0;
    for (let i = 0; i < total; i++) {
      const right = Math.random() < k.level;
      if (right) correct++;
      const letter = touched[Math.floor(Math.random() * touched.length)].l;
      await q(
        `INSERT INTO attempts (child_id, letter, chosen, correct, latency_ms, created_at)
         VALUES ($1,$2,$3,$4,$5, now() - ($6 || ' days')::interval - ($7 || ' minutes')::interval)`,
        [child.id, letter, right ? letter : 'ض', right, 1800 + Math.floor(Math.random() * 5000),
         String(d), String(i * 2)]);
    }
    await q(
      `INSERT INTO practice_sessions (child_id, started_at, ended_at, total, correct)
       VALUES ($1, now() - ($2 || ' days')::interval - interval '6 minutes',
               now() - ($2 || ' days')::interval, $3, $4)`,
      [child.id, String(d), total, correct]);
  }
}
console.log('seeded');

const handler = (await import(path.join(ROOT, 'api/[...path].js'))).default;

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml' };

const web = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/')) {
    const parts = url.pathname.replace(/^\/api\//, '').split('/').filter(Boolean);
    req.query = { path: parts.length > 1 ? parts : parts[0] };
    return handler(req, res);
  }
  let file = url.pathname === '/' ? '/index.html' : url.pathname;
  const full = path.join(ROOT, decodeURIComponent(file));
  if (!full.startsWith(ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.statusCode = 404; res.end('not found'); return;
  }
  res.setHeader('Content-Type', MIME[path.extname(full)] || 'application/octet-stream');
  fs.createReadStream(full).pipe(res);
});
await new Promise((r) => web.listen(PORT, '127.0.0.1', r));
console.log('web on', PORT);

// screenshots
const puppeteer = (await import('puppeteer-core')).default;
const OUT = '/downloads/huroofi';
fs.mkdirSync(OUT, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: 'new',
  args: ['--no-sandbox', '--hide-scrollbars', '--force-device-scale-factor=2'],
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const page = await browser.newPage();
await page.setViewport({ width: 430, height: 932, deviceScaleFactor: 2 }); // phone, where a parent opens it
page.on('pageerror', (e) => console.log('PAGEERR', e.message));

await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'networkidle2' });
await wait(600);
await page.screenshot({ path: `${OUT}/01-signin.png` });

await page.type('#email', 'demo@huroofi.app');
await page.type('#password', 'demo1234');
await Promise.all([
  page.click('#signinForm button[type=submit]'),
  page.waitForFunction(() => location.hash.includes('dashboard'), { timeout: 15000 }),
]);
await wait(1200);
await page.screenshot({ path: `${OUT}/02-dashboard.png` });

// practice: start a round and answer two questions
await page.evaluate(() => { location.hash = '#/practice/1'; });
await page.waitForSelector('.choices .choice', { timeout: 15000 });
await wait(700);
await page.screenshot({ path: `${OUT}/03-practice.png` });
await page.click('.choices .choice');
await wait(450);
await page.screenshot({ path: `${OUT}/04-practice-feedback.png` });
await wait(1800);
// finish the round
await page.evaluate(() => { location.hash = '#/practice/1'; });
await wait(1500);
for (let i = 0; i < 3; i++) {
  const btn = await page.$('.choices .choice');
  if (!btn) break;
  await btn.click();
  await wait(1900);
}

// progress view
await page.evaluate(() => { location.hash = '#/child/1'; });
await page.waitForSelector('.letters', { timeout: 15000 });
await wait(900);
await page.screenshot({ path: `${OUT}/05-progress.png` });

await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1.5 });
await page.evaluate(() => { location.hash = '#/dashboard'; });
await wait(1200);
await page.screenshot({ path: `${OUT}/06-dashboard-desktop.png` });

// ---- Plus / upsell checks ----
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
await page.evaluate(() => { location.hash = '#/dashboard'; });
await wait(1200);
const cardLine = await page.$eval('#plusLine', (el) => el.textContent).catch(() => null);
console.log('CARD_LINE', cardLine);
await page.screenshot({ path: `${OUT}/07-plus-card.png` });

// report while free -> upsell sheet
await page.evaluate(() => { location.hash = '#/report/1'; });
await wait(1600);
const sheet = await page.$eval('#upsell', (el) => el.innerText).catch(() => null);
console.log('UPSELL_SHEET', sheet ? sheet.replace(/\n/g, ' | ') : 'MISSING');
await page.screenshot({ path: `${OUT}/08-upsell-sheet.png` });
await page.evaluate(() => {
  const b = [...document.querySelectorAll('#upsell button')].find((x) => x.textContent.includes('مش دلوقتي'));
  if (b) b.click();
});
await wait(400);
const offFlag = await page.evaluate(() => localStorage.getItem('hrf_plus_off'));
console.log('DISMISS_FLAG', offFlag);

// plus page
await page.evaluate(() => { location.hash = '#/plus'; });
await wait(1200);
const plusTxt = await page.evaluate(() => document.body.innerText.slice(0, 400).replace(/\n+/g, ' | '));
console.log('PLUS_PAGE', plusTxt);
await page.screenshot({ path: `${OUT}/09-plus-page.png` });
console.log('shots done');
await browser.close();
await new Promise((r) => web.close(r));
await server.stop();
process.exit(0);
