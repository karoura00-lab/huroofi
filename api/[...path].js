// حروفي API — one serverless router. Every route requires a session cookie
// except signup/signin, and every child-scoped query is filtered by the
// signed-in user's id, so one account can never read another's rows.
import crypto from 'node:crypto';
import { q, one, ensureSchema } from '../lib/db.js';
import { googleConfigured, authUrl, exchangeCode, redirectUri, GOOGLE_STATE_COOKIE } from '../lib/google.js';
import { chooseLetter, buildQuestion, itemFor, updateStrength, LETTERS } from '../lib/engine.js';
import { adminConfigured, checkPassword, isAdmin, adminCookieValue, ADMIN_COOKIE, COOKIE_ATTRS } from '../lib/admin.js';
import { PLUS_DEFAULTS, PLUS_FEATURES, DURATIONS, premiumActive, plusConfig } from '../lib/plus.js';

const COOKIE = 'hrf_session';
const MAX_AGE = 60 * 60 * 24 * 30;

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function fail(res, status, message, field) {
  json(res, status, { error: message, field: field || null });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (c) => {
      raw += c;
      if (raw.length > 20000) reject(new Error('too large'));
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new Error('bad json')); }
    });
    req.on('error', reject);
  });
}

function parseCookies(header) {
  const out = {};
  (header || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function hashPassword(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, key) => {
      if (err) reject(err);
      else resolve(key.toString('hex'));
    });
  });
}

function safeEqual(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

async function currentUser(req) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (!token) return null;
  const row = await one(
    `SELECT u.id, u.email, u.name, u.premium, u.premium_until, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [hashToken(token)]
  );
  return row || null;
}

async function ownedChild(userId, childId) {
  const id = Number(childId);
  if (!Number.isInteger(id) || id <= 0) return null;
  return one('SELECT id, name, age, avatar FROM children WHERE id = $1 AND user_id = $2', [id, userId]);
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/;

export default async function handler(req, res) {
  // Derive the route from the URL itself: Vercel's catch-all param name is not
  // stable across runtimes, and a wrong guess silently 404s every route.
  const rawPath = String(req.url || '').split('?')[0];
  const route = rawPath.replace(/^\/api\/?/, '').replace(/\/$/, '');
  const method = req.method || 'GET';
  const url = new URL(req.url || '/', 'http://localhost');

  try {
    await ensureSchema();

    // ------------------------------------------------- دخول موحّد من الـhub
    if (route === 'auth/sso' && method === 'GET') {
      const ssoToken = String(url.searchParams.get('t') || '');
      const nextPath = String(url.searchParams.get('next') || '/');
      if (!ssoToken) return fail(res, 400, 'التوكن ناقص');
      const hub = process.env.HUB_URL || 'https://karoura-apps.vercel.app';
      let info = null;
      try {
        const r = await fetch(`${hub}/api/sso/consume`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ t: ssoToken }),
        });
        if (r.ok) info = await r.json();
      } catch (e) {}
      if (!info || !info.email) return fail(res, 401, 'اللينك ده مش صالح — ادخل من صفحة الحساب تاني');
      const ssoEmail = String(info.email).toLowerCase();
      let ssoUser = await one('SELECT id, email, name FROM users WHERE lower(email) = $1', [ssoEmail]);
      if (!ssoUser) {
        ssoUser = await one(
          `INSERT INTO users (email, name, password_hash) VALUES ($1,$2,NULL)
           ON CONFLICT (email) DO UPDATE SET name = users.name
           RETURNING id, email, name`,
          [ssoEmail, String(info.name || ssoEmail.split('@')[0]).slice(0, 80)]
        );
      }
      const ssoSession = crypto.randomBytes(32).toString('hex');
      const ssoExpires = new Date(Date.now() + MAX_AGE * 1000);
      await q('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1,$2,$3)',
        [hashToken(ssoSession), ssoUser.id, ssoExpires]);
      res.setHeader('Set-Cookie',
        `${COOKIE}=${ssoSession}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
      const safeNext = nextPath.startsWith('/') && !nextPath.startsWith('//') ? nextPath : '/';
      res.statusCode = 302;
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Location', safeNext);
      return res.end();
    }


    // ------------------------------------------------- الدخول بحساب جوجل
    if (route === 'auth/google/start' && method === 'GET') {
      if (!googleConfigured()) return fail(res, 503, 'الدخول بجوجل مش مظبوط');
      const state = crypto.randomBytes(16).toString('hex');
      const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
      res.setHeader('Set-Cookie', `${GOOGLE_STATE_COOKIE}=${state}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${secure}`);
      res.statusCode = 302;
      res.setHeader('Location', authUrl(redirectUri(req), state));
      return res.end();
    }

    if (route === 'auth/google/callback' && method === 'GET') {
      if (!googleConfigured()) return fail(res, 503, 'الدخول بجوجل مش مظبوط');
      if (url.searchParams.get('error')) {
        res.statusCode = 302;
        res.setHeader('Location', '/?google=cancelled');
        return res.end();
      }
      const state = String(url.searchParams.get('state') || '');
      const saved = parseCookies(req.headers.cookie)[GOOGLE_STATE_COOKIE] || '';
      if (!state || state !== saved) return fail(res, 400, 'الطلب ده انتهت صلاحيته، جرّب تدخل تاني');
      const code = String(url.searchParams.get('code') || '');
      if (!code) return fail(res, 400, 'جوجل مارجّعش كود');
      let info;
      try {
        info = await exchangeCode(code, redirectUri(req));
      } catch {
        return fail(res, 502, 'جوجل مردّش، جرّب تاني');
      }
      if (!info.sub || !info.email || !info.emailVerified) return fail(res, 400, 'الإيميل ده مش متأكد عند جوجل');
      let user = await one('SELECT id, email, name FROM users WHERE google_sub = $1', [info.sub]);
      if (!user) {
        const byEmail = await one('SELECT id, email, name FROM users WHERE lower(email) = $1', [info.email]);
        if (byEmail) {
          await q('UPDATE users SET google_sub = $1 WHERE id = $2', [info.sub, byEmail.id]);
          user = byEmail;
        } else {
          user = await one(
            `INSERT INTO users (email, name, password_hash, google_sub) VALUES ($1,$2,NULL,$3)
             ON CONFLICT (email) DO UPDATE SET google_sub = EXCLUDED.google_sub
             RETURNING id, email, name`,
            [info.email, info.name || info.email.split('@')[0], info.sub]
          );
        }
      }
      const token = crypto.randomBytes(32).toString('hex');
      const expires = new Date(Date.now() + MAX_AGE * 1000);
      await q('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1,$2,$3)',
        [hashToken(token), user.id, expires]);
      const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
      res.setHeader('Set-Cookie', [
        `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE}${secure}`,
        `${GOOGLE_STATE_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
      ]);
      res.statusCode = 302;
      res.setHeader('Location', '/#/dashboard');
      return res.end();
    }


    // ------------------------------------------------------------------ أدمن
    if (route === 'admin/login' && method === 'POST') {
      const body = await readBody(req);
      if (!adminConfigured()) return fail(res, 503, 'صفحة الأدمن مش مظبوطة');
      if (!checkPassword(body.password)) return fail(res, 401, 'الباسورد غلط');
      res.setHeader('Set-Cookie', `${ADMIN_COOKIE}=${adminCookieValue()}; ${COOKIE_ATTRS}`);
      return json(res, 200, { ok: true });
    }

    if (route === 'admin/logout' && method === 'POST') {
      res.setHeader('Set-Cookie', `${ADMIN_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
      return json(res, 200, { ok: true });
    }

    if (route === 'admin/users' && method === 'GET') {
      if (!isAdmin(req.headers.cookie)) return fail(res, 401, 'ادخل بكلمة السر الأول');
      const rows = await q(
        `SELECT u.id, u.email, u.name, u.created_at, u.premium, u.premium_until,
                (SELECT COUNT(*)::int FROM children c WHERE c.user_id = u.id) AS children,
                (SELECT COUNT(*)::int FROM attempts a JOIN children c ON c.id = a.child_id WHERE c.user_id = u.id) AS attempts
           FROM users u ORDER BY u.created_at DESC LIMIT 500`);
      return json(res, 200, {
        totals: {
          users: rows.length,
          premium: rows.filter((r) => premiumActive(r)).length,
          children: rows.reduce((a, r) => a + r.children, 0),
          attempts: rows.reduce((a, r) => a + r.attempts, 0),
        },
        users: rows.map((r) => ({
          id: Number(r.id), email: r.email, name: r.name, created_at: r.created_at,
          children: r.children, attempts: r.attempts,
          premium: premiumActive(r), premiumUntil: r.premium_until,
        })),
      });
    }

    if (route === 'admin/plus' && method === 'GET') {
      if (!isAdmin(req.headers.cookie)) return fail(res, 401, 'ادخل بكلمة السر الأول');
      const status = ['pending', 'active', 'rejected', 'all'].includes(String(url.searchParams.get('status')))
        ? String(url.searchParams.get('status')) : 'pending';
      const rows = await q(
        `SELECT p.id, p.email, p.amount, p.reference, p.receipt IS NOT NULL AS has_receipt, p.status,
                p.sender_name, p.sender_phone,
                p.duration, p.created_at, p.decided_at, u.premium, u.premium_until
           FROM plus_requests p JOIN users u ON u.id = p.user_id
          ${status === 'all' ? '' : 'WHERE p.status = $1'}
          ORDER BY p.created_at DESC LIMIT 200`, status === 'all' ? [] : [status]);
      const counts = await q(`SELECT status, COUNT(*)::int AS n FROM plus_requests GROUP BY status`);
      return json(res, 200, {
        status,
        counts: counts.reduce((a, r) => ({ ...a, [r.status]: r.n }), {}),
        requests: rows.map((r) => ({
          id: Number(r.id), email: r.email, amount: Number(r.amount),
          reference: r.reference, hasReceipt: !!r.has_receipt, status: r.status,
          senderName: r.sender_name, senderPhone: r.sender_phone,
          duration: r.duration, createdAt: r.created_at, decidedAt: r.decided_at,
          premium: premiumActive(r), premiumUntil: r.premium_until,
        })),
      });
    }

    if (route === 'admin/plus/receipt' && method === 'GET') {
      if (!isAdmin(req.headers.cookie)) return fail(res, 401, 'ادخل بكلمة السر الأول');
      const row = await one('SELECT receipt FROM plus_requests WHERE id = $1', [Number(url.searchParams.get('id'))]);
      if (!row || !row.receipt) return fail(res, 404, 'مفيش صورة');
      const m = /^data:(image\/[a-z]+);base64,(.*)$/.exec(row.receipt);
      if (!m) return fail(res, 404, 'صورة غير صالحة');
      res.statusCode = 200;
      res.setHeader('Content-Type', m[1]);
      res.setHeader('Cache-Control', 'no-store');
      return res.end(Buffer.from(m[2], 'base64'));
    }

    if (route === 'admin/plus/decide' && method === 'POST') {
      if (!isAdmin(req.headers.cookie)) return fail(res, 401, 'ادخل بكلمة السر الأول');
      const b = await readBody(req);
      const id = Number(b.id);
      const action = b.action === 'activate' ? 'activate' : b.action === 'reject' ? 'reject' : null;
      if (!id || !action) return fail(res, 400, 'طلب غير مكتمل');
      const duration = Object.prototype.hasOwnProperty.call(DURATIONS, String(b.duration)) ? String(b.duration) : 'month';
      const row = await one('SELECT id, user_id FROM plus_requests WHERE id = $1', [id]);
      if (!row) return fail(res, 404, 'الطلب مش موجود');
      if (action === 'activate') {
        const interval = DURATIONS[duration];
        if (interval) {
          await q(`UPDATE users SET premium = true, premium_since = COALESCE(premium_since, now()),
                    premium_until = GREATEST(COALESCE(premium_until, now()), now()) + interval '${interval}'
                    WHERE id = $1`, [row.user_id]);
        } else {
          await q(`UPDATE users SET premium = true, premium_since = COALESCE(premium_since, now()), premium_until = NULL WHERE id = $1`, [row.user_id]);
        }
        await q(`UPDATE plus_requests SET status = 'active', duration = $2, decided_at = now() WHERE id = $1`, [id, duration]);
      } else {
        await q(`UPDATE plus_requests SET status = 'rejected', decided_at = now() WHERE id = $1`, [id]);
      }
      const u2 = await one('SELECT premium, premium_until FROM users WHERE id = $1', [row.user_id]);
      return json(res, 200, { ok: true, id, status: action === 'activate' ? 'active' : 'rejected', premium: premiumActive(u2), premiumUntil: u2.premium_until });
    }

    if (route === 'admin/settings' && method === 'GET') {
      if (!isAdmin(req.headers.cookie)) return fail(res, 401, 'ادخل بكلمة السر الأول');
      return json(res, 200, { plus: await plusConfig(q) });
    }

    if (route === 'admin/settings' && method === 'POST') {
      if (!isAdmin(req.headers.cookie)) return fail(res, 401, 'ادخل بكلمة السر الأول');
      const b = await readBody(req);
      const price = Number(b.price);
      if (!Number.isFinite(price) || price < 0 || price > 100000) return fail(res, 400, 'السعر مش منطقي');
      const payUrl = String(b.payUrl || '').trim();
      if (payUrl && !/^https?:\/\//.test(payUrl)) return fail(res, 400, 'لينك الدفع لازم يبدأ بـ http');
      await q(`INSERT INTO app_settings (key, value) VALUES ('plus_price', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [String(Math.round(price))]);
      if (payUrl) await q(`INSERT INTO app_settings (key, value) VALUES ('plus_pay_url', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [payUrl]);
      return json(res, 200, { ok: true, plus: await plusConfig(q) });
    }

    if (route === 'signup' && method === 'POST') {
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const name = String(body.name || '').trim();
      const password = String(body.password || '');
      if (!EMAIL_RE.test(email)) return fail(res, 400, 'اكتب إيميل صحيح', 'email');
      if (name.length < 2) return fail(res, 400, 'اكتب اسمك', 'name');
      if (password.length < 8) return fail(res, 400, 'الباسورد لازم ٨ حروف على الأقل', 'password');
      const exists = await one('SELECT id FROM users WHERE email = $1', [email]);
      if (exists) return fail(res, 409, 'الإيميل ده متسجل قبل كده', 'email');
      const salt = crypto.randomBytes(16).toString('hex');
      const passwordHash = `${salt}:${await hashPassword(password, salt)}`;
      const user = await one(
        'INSERT INTO users (email, name, password_hash) VALUES ($1,$2,$3) RETURNING id, email, name',
        [email, name, passwordHash]
      );
      const token = crypto.randomBytes(32).toString('hex');
      const expires = new Date(Date.now() + MAX_AGE * 1000);
      await q('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1,$2,$3)',
        [hashToken(token), user.id, expires]);
      res.setHeader('Set-Cookie',
        `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
      return json(res, 201, { user: { id: Number(user.id), email: user.email, name: user.name } });
    }

    if (route === 'signin' && method === 'POST') {
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const user = await one('SELECT id, email, name, password_hash FROM users WHERE email = $1', [email]);
      if (!user) return fail(res, 401, 'الإيميل أو الباسورد غلط');
      if (!user.password_hash) return fail(res, 401, 'الإيميل ده متسجل بجوجل — ادخل بجوجل');
      const [salt, stored] = String(user.password_hash).split(':');
      const attempt = await hashPassword(password, salt);
      if (!safeEqual(attempt, stored)) return fail(res, 401, 'الإيميل أو الباسورد غلط');
      const token = crypto.randomBytes(32).toString('hex');
      const expires = new Date(Date.now() + MAX_AGE * 1000);
      await q('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1,$2,$3)',
        [hashToken(token), user.id, expires]);
      res.setHeader('Set-Cookie',
        `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
      return json(res, 200, { user: { id: Number(user.id), email: user.email, name: user.name } });
    }

    const user = await currentUser(req);

    if (route === 'signout' && method === 'POST') {
      const token = parseCookies(req.headers.cookie)[COOKIE];
      if (token) await q('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
      res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
      return json(res, 200, { ok: true });
    }

    if (!user) return fail(res, 401, 'لازم تسجل الدخول الأول');

    if (route === 'me' && method === 'GET') {
      return json(res, 200, { user: { id: Number(user.id), email: user.email, name: user.name } });
    }

    // ------------------------------------------------------------------ بلس
    if (route === 'plus/state' && method === 'GET') {
      const cfg = await plusConfig(q);
      const premium = premiumActive(user);
      const last = await one(`SELECT status, created_at FROM plus_requests WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`, [user.id]);
      const today = await one(
        `SELECT COUNT(*)::int AS n FROM attempts a JOIN children c ON c.id = a.child_id
          WHERE c.user_id = $1 AND a.created_at >= date_trunc('day', now() AT TIME ZONE 'Africa/Cairo')`, [user.id]);
      return json(res, 200, {
        premium, premiumUntil: user.premium_until, price: cfg.price, payUrl: cfg.payUrl, payHandle: cfg.payHandle,
        features: PLUS_FEATURES, freeLetters: cfg.freeLetters, freeAnswersPerDay: cfg.freeAnswersPerDay,
        answersToday: today.n, answersLeft: premium ? null : Math.max(0, cfg.freeAnswersPerDay - today.n),
        lastRequest: last ? { status: last.status, createdAt: last.created_at } : null,
      });
    }

    if (route === 'plus/request' && method === 'POST') {
      const b = await readBody(req);
      if (premiumActive(user)) return fail(res, 409, 'حسابك بلس بالفعل');
      const reference = String(b.reference || '').trim().slice(0, 60) || null;
      const senderName = String(b.senderName || '').trim().slice(0, 80);
      const senderPhone = String(b.senderPhone || '').replace(/[^0-9+]/g, '').slice(0, 20);
      if (senderName.length < 3) return fail(res, 400, 'اكتب الاسم اللي حوّلت بيه', 'senderName');
      if (senderPhone.replace(/\D/g, '').length < 8) return fail(res, 400, 'اكتب رقم الموبايل اللي حوّلت منه', 'senderPhone');
      const receipt = typeof b.receipt === 'string' && /^data:image\/(png|jpe?g|webp);base64,/.test(b.receipt) && b.receipt.length < 1500000 ? b.receipt : null;
      if (!reference && !receipt) return fail(res, 400, 'اكتب رقم عملية التحويل أو ارفع صورة الإيصال');
      const open = await one(`SELECT id FROM plus_requests WHERE user_id = $1 AND status = 'pending'`, [user.id]);
      if (open) return fail(res, 409, 'عندك طلب مستني المراجعة، مش محتاج تبعت تاني');
      const cfg = await plusConfig(q);
      const row = await one(
        `INSERT INTO plus_requests (user_id, email, amount, reference, receipt, sender_name, sender_phone)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         RETURNING id, status, created_at`, [user.id, user.email, cfg.price, reference, receipt, senderName, senderPhone]);
      return json(res, 201, { request: { id: Number(row.id), status: row.status, createdAt: row.created_at } });
    }

    // تقرير الطفل — من مميزات بلس
    const reportRoute = route.match(/^report\/(\d+)$/);
    if (reportRoute && method === 'GET') {
      const child = await ownedChild(user.id, reportRoute[1]);
      if (!child) return fail(res, 404, 'الطفل ده مش موجود');
      if (!premiumActive(user)) return json(res, 402, { error: 'تقرير الطفل من مميزات بلس', field: null, plus: true });
      const rows = await q('SELECT letter, strength::float AS strength FROM mastery WHERE child_id = $1', [child.id]);
      const week = await one(
        `SELECT COUNT(*)::int AS n, COALESCE(AVG(CASE WHEN correct THEN 1 ELSE 0 END), 0)::float AS acc
           FROM attempts WHERE child_id = $1 AND created_at > now() - interval '7 days'`, [child.id]);
      const mastered = rows.filter((r) => r.strength >= 0.8).map((r) => r.letter);
      const weak = rows.filter((r) => r.strength < 0.5).sort((a, b) => a.strength - b.strength).slice(0, 5).map((r) => r.letter);
      return json(res, 200, {
        child: { id: Number(child.id), name: child.name, avatar: child.avatar },
        mastered, weak, touched: rows.length, total: LETTERS.length,
        week: { attempts: week.n, accuracy: Math.round((week.acc || 0) * 100) },
      });
    }


    if (route === 'letters' && method === 'GET') {
      return json(res, 200, { letters: LETTERS.map((x) => x.l) });
    }

    if (route === 'children' && method === 'GET') {
      const rows = await q(
        `SELECT c.id, c.name, c.age, c.avatar,
                COALESCE(AVG(m.strength), 0)::float AS avg_strength,
                COUNT(m.letter) FILTER (WHERE m.strength >= 0.8)::int AS mastered,
                COUNT(m.letter)::int AS touched
           FROM children c LEFT JOIN mastery m ON m.child_id = c.id
          WHERE c.user_id = $1
          GROUP BY c.id ORDER BY c.created_at ASC`,
        [user.id]
      );
      return json(res, 200, {
        children: rows.map((r) => ({
          id: Number(r.id), name: r.name, age: r.age, avatar: r.avatar,
          avgStrength: Number(r.avg_strength), mastered: r.mastered, touched: r.touched,
        })),
      });
    }

    if (route === 'children' && method === 'POST') {
      const body = await readBody(req);
      const name = String(body.name || '').trim();
      const age = body.age === '' || body.age == null ? null : Number(body.age);
      const avatar = String(body.avatar || '🐣').slice(0, 4);
      if (name.length < 2) return fail(res, 400, 'اكتب اسم الطفل', 'name');
      if (age !== null && (!Number.isInteger(age) || age < 3 || age > 14)) {
        return fail(res, 400, 'السن لازم يكون بين ٣ و١٤', 'age');
      }
      const row = await one(
        'INSERT INTO children (user_id, name, age, avatar) VALUES ($1,$2,$3,$4) RETURNING id, name, age, avatar',
        [user.id, name, age, avatar]
      );
      return json(res, 201, { child: { id: Number(row.id), name: row.name, age: row.age, avatar: row.avatar } });
    }

    const childProgress = route.match(/^children\/(\d+)\/progress$/);
    if (childProgress && method === 'GET') {
      const child = await ownedChild(user.id, childProgress[1]);
      if (!child) return fail(res, 404, 'الطفل ده مش موجود');
      const mastery = await q(
        `SELECT letter, strength::float, attempts, correct, last_seen, next_due
           FROM mastery WHERE child_id = $1 ORDER BY letter`, [child.id]);
      const sessions = await q(
        `SELECT id, started_at, ended_at, total, correct FROM practice_sessions
          WHERE child_id = $1 ORDER BY started_at DESC LIMIT 8`, [child.id]);
      const days = await q(
        `SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day,
                COUNT(*)::int AS n, COUNT(*) FILTER (WHERE correct)::int AS ok
           FROM attempts WHERE child_id = $1 AND created_at > now() - interval '60 days'
          GROUP BY 1 ORDER BY 1 DESC LIMIT 30`, [child.id]);
      const totalAttempts = await one(
        'SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE correct)::int AS ok FROM attempts WHERE child_id = $1',
        [child.id]);

      // streak: consecutive days with at least one attempt, counting back from today
      const daySet = new Set(days.map((d) => d.day));
      let streak = 0;
      for (let i = 0; i < 60; i++) {
        const d = new Date(Date.now() - i * 86400000);
        const key = d.toISOString().slice(0, 10);
        if (daySet.has(key)) streak++;
        else if (i > 0) break;
      }

      return json(res, 200, {
        child: { id: Number(child.id), name: child.name, age: child.age, avatar: child.avatar },
        mastery: mastery.map((m) => ({
          letter: m.letter, strength: m.strength, attempts: m.attempts, correct: m.correct,
          lastSeen: m.last_seen, nextDue: m.next_due,
        })),
        sessions: sessions.map((s) => ({
          id: Number(s.id), startedAt: s.started_at, endedAt: s.ended_at,
          total: s.total, correct: s.correct,
          score: s.total ? Math.round((s.correct / s.total) * 100) : 0,
        })),
        days,
        totals: { attempts: totalAttempts?.n || 0, correct: totalAttempts?.ok || 0 },
        streak,
      });
    }

    if (route === 'practice/start' && method === 'POST') {
      const body = await readBody(req);
      const child = await ownedChild(user.id, body.childId);
      if (!child) return fail(res, 404, 'الطفل ده مش موجود');
      const cfg = await plusConfig(q);
      const premium = premiumActive(user);
      if (!premium) {
        const today = await one(
          `SELECT COUNT(*)::int AS n FROM attempts a JOIN children c ON c.id = a.child_id
            WHERE c.user_id = $1 AND a.created_at >= date_trunc('day', now() AT TIME ZONE 'Africa/Cairo')`, [user.id]);
        if (today.n >= cfg.freeAnswersPerDay) {
          return json(res, 402, { error: `خلصت إجاباتك المجانية النهاردة (${cfg.freeAnswersPerDay})`, plus: true, used: today.n, limit: cfg.freeAnswersPerDay });
        }
      }
      const rows = await q('SELECT letter, strength::float, next_due FROM mastery WHERE child_id = $1', [child.id]);
      let letter = chooseLetter(rows);
      if (!premium) {
        const allowed = new Set(LETTERS.slice(0, cfg.freeLetters).map((x) => x.l));
        if (!allowed.has(letter)) letter = LETTERS[Math.floor(Math.random() * cfg.freeLetters)].l;
      }
      const question = buildQuestion(letter);
      const itemId = crypto.randomUUID();
      await q('INSERT INTO issued_items (id, child_id, letter, prompt) VALUES ($1,$2,$3,$4)',
        [itemId, child.id, letter, question.word]);
      return json(res, 200, {
        item: { id: itemId, word: question.word, emoji: question.emoji, choices: question.choices },
      });
    }

    if (route === 'practice/answer' && method === 'POST') {
      const body = await readBody(req);
      const child = await ownedChild(user.id, body.childId);
      if (!child) return fail(res, 404, 'الطفل ده مش موجود');
      const item = await one(
        'SELECT id, letter, prompt, answered FROM issued_items WHERE id = $1 AND child_id = $2',
        [String(body.itemId || ''), child.id]
      );
      if (!item) return fail(res, 404, 'السؤال ده مش موجود');
      if (item.answered) return fail(res, 409, 'السؤال ده اتجاوب خلاص');
      const chosen = String(body.choice || '').trim().slice(0, 4);
      if (!itemFor(chosen)) return fail(res, 400, 'اختيار غير معروف');

      const correct = chosen === item.letter;
      const latency = Number.isFinite(Number(body.latencyMs)) ? Math.min(600000, Math.max(0, Number(body.latencyMs))) : null;

      await q('UPDATE issued_items SET answered = true WHERE id = $1', [item.id]);
      await q('INSERT INTO attempts (child_id, letter, chosen, correct, latency_ms) VALUES ($1,$2,$3,$4,$5)',
        [child.id, item.letter, chosen, correct, latency]);

      const prev = await one('SELECT strength::float FROM mastery WHERE child_id = $1 AND letter = $2',
        [child.id, item.letter]);
      const { strength, intervalDays } = updateStrength(prev ? prev.strength : 0, correct);
      const due = new Date(Date.now() + intervalDays * 86400000);
      await q(
        `INSERT INTO mastery (child_id, letter, strength, attempts, correct, last_seen, next_due)
         VALUES ($1,$2,$3,1,$4,now(),$5)
         ON CONFLICT (child_id, letter) DO UPDATE
           SET strength = $3,
               attempts = mastery.attempts + 1,
               correct  = mastery.correct + CASE WHEN $6 THEN 1 ELSE 0 END,
               last_seen = now(),
               next_due = $5`,
        [child.id, item.letter, strength, correct ? 1 : 0, due, correct]
      );

      const nextRows = await q('SELECT letter, strength::float, next_due FROM mastery WHERE child_id = $1', [child.id]);
      const nextLetter = chooseLetter(nextRows);
      const nextQuestion = buildQuestion(nextLetter);
      const nextId = crypto.randomUUID();
      await q('INSERT INTO issued_items (id, child_id, letter, prompt) VALUES ($1,$2,$3,$4)',
        [nextId, child.id, nextLetter, nextQuestion.word]);

      return json(res, 200, {
        correct,
        correctLetter: item.letter,
        word: item.prompt,
        strength: Number(strength.toFixed(2)),
        next: { id: nextId, word: nextQuestion.word, emoji: nextQuestion.emoji, choices: nextQuestion.choices },
      });
    }

    if (route === 'practice/finish' && method === 'POST') {
      const body = await readBody(req);
      const child = await ownedChild(user.id, body.childId);
      if (!child) return fail(res, 404, 'الطفل ده مش موجود');
      const since = new Date(Date.now() - 15 * 60000);
      const agg = await one(
        `SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE correct)::int AS ok
           FROM attempts WHERE child_id = $1 AND created_at >= $2`,
        [child.id, since]
      );
      const row = await one(
        `INSERT INTO practice_sessions (child_id, ended_at, total, correct)
         VALUES ($1, now(), $2, $3) RETURNING id, total, correct`,
        [child.id, agg?.total || 0, agg?.ok || 0]
      );
      return json(res, 200, {
        session: {
          id: Number(row.id), total: row.total, correct: row.correct,
          score: row.total ? Math.round((row.correct / row.total) * 100) : 0,
        },
      });
    }

    return fail(res, 404, 'المسار ده مش موجود');
  } catch (err) {
    const message = err && err.message ? err.message : 'خطأ غير متوقع';
    if (message === 'bad json') return fail(res, 400, 'البيانات مش مقروءة');
    console.error('api error', route, message);
    return fail(res, 500, 'حصل خطأ في السيرفر');
  }
}
