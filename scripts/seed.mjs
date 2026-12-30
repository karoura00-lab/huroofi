// Seed the database with a demo parent, two children, ten days of practice
// history and a full mastery map, so the dashboard reads like a real account.
// Usage: DATABASE_URL=postgres://... node scripts/seed.mjs
import crypto from 'node:crypto';
import { q, one, ensureSchema } from '../lib/db.js';
import { LETTERS, updateStrength } from '../lib/engine.js';

function hashPassword(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, key) => (err ? reject(err) : resolve(key.toString('hex'))));
  });
}

const DEMO_EMAIL = 'demo@huroofi.app';
const DEMO_PASS = 'demo1234';

async function main() {
  await ensureSchema();

  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = `${salt}:${await hashPassword(DEMO_PASS, salt)}`;

  let user = await one('SELECT id FROM users WHERE email = $1', [DEMO_EMAIL]);
  if (!user) {
    user = await one(
      'INSERT INTO users (email, name, password_hash) VALUES ($1,$2,$3) RETURNING id',
      [DEMO_EMAIL, 'فاطمة', passwordHash]
    );
    console.log('created demo user');
  } else {
    console.log('demo user already exists, reseeding children');
    await q('DELETE FROM children WHERE user_id = $1', [user.id]);
  }

  const kids = [
    { name: 'يوسف', age: 7, avatar: '🐯', level: 0.72 },
    { name: 'ملك', age: 5, avatar: '🦊', level: 0.38 },
  ];

  for (const k of kids) {
    const child = await one(
      'INSERT INTO children (user_id, name, age, avatar) VALUES ($1,$2,$3,$4) RETURNING id',
      [user.id, k.name, k.age, k.avatar]
    );

    // mastery for a realistic subset of the alphabet
    const touched = LETTERS.slice(0, Math.round(LETTERS.length * (0.4 + k.level * 0.5)));
    for (const item of touched) {
      let strength = 0;
      let attempts = 0;
      let correct = 0;
      const rounds = 2 + Math.floor(Math.random() * 6);
      for (let i = 0; i < rounds; i++) {
        const right = Math.random() < k.level;
        const step = updateStrength(strength, right);
        strength = step.strength;
        attempts += 1;
        if (right) correct += 1;
      }
      const due = new Date(Date.now() + (strength >= 0.8 ? 3 : 0.2) * 86400000);
      await q(
        `INSERT INTO mastery (child_id, letter, strength, attempts, correct, last_seen, next_due)
         VALUES ($1,$2,$3,$4,$5, now() - ($6 || ' days')::interval, $7)`,
        [child.id, item.l, strength, attempts, correct, String(Math.floor(Math.random() * 9) + 1), due]
      );
    }

    // ten days of attempts and a session per day
    for (let d = 9; d >= 0; d--) {
      if (d > 0 && Math.random() < 0.25) continue; // some days off, so the streak is real
      const total = 8 + Math.floor(Math.random() * 5);
      let correct = 0;
      for (let i = 0; i < total; i++) {
        const right = Math.random() < k.level;
        if (right) correct += 1;
        const letter = LETTERS[Math.floor(Math.random() * Math.min(LETTERS.length, touched.length))].l;
        await q(
          `INSERT INTO attempts (child_id, letter, chosen, correct, latency_ms, created_at)
           VALUES ($1,$2,$3,$4,$5, now() - ($6 || ' days')::interval - ($7 || ' minutes')::interval)`,
          [child.id, letter, right ? letter : 'ض', right, 1800 + Math.floor(Math.random() * 5000), String(d), String(i * 2)]
        );
      }
      await q(
        `INSERT INTO practice_sessions (child_id, started_at, ended_at, total, correct)
         VALUES ($1, now() - ($2 || ' days')::interval - interval '6 minutes',
                 now() - ($2 || ' days')::interval, $3, $4)`,
        [child.id, String(d), total, correct]
      );
    }
    console.log('seeded child', k.name);
  }
  console.log('done. sign in with', DEMO_EMAIL, '/', DEMO_PASS);
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
