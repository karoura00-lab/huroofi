// حروفي API — one serverless router. Every route requires a session cookie
// except signup/signin, and every child-scoped query is filtered by the
// signed-in user's id, so one account can never read another's rows.
import crypto from 'node:crypto';
import { q, one, ensureSchema } from '../lib/db.js';
import { chooseLetter, buildQuestion, itemFor, updateStrength, LETTERS } from '../lib/engine.js';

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
    `SELECT u.id, u.email, u.name, s.expires_at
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

  try {
    await ensureSchema();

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
      const rows = await q('SELECT letter, strength::float, next_due FROM mastery WHERE child_id = $1', [child.id]);
      const letter = chooseLetter(rows);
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
