# حروفي — Huroofi

Arabic reading practice for children 5–9, with a parent dashboard that shows progress letter by letter.

Live: https://huroofi.vercel.app

## Stack
- Frontend: static HTML/CSS/ES modules, no build step, Arabic RTL first, phone first.
- API: Vercel Node serverless functions (`api/[...path].js`), one router.
- Database: Postgres (Neon through the Vercel marketplace). Schema created idempotently on first request.
- Auth: email + password (scrypt), sessions stored in Postgres, HTTP-only SameSite cookie.
- Validation: every write validated server-side; every child-scoped query filtered by the session user's id.

## The hard part
`lib/engine.js` is a server-authoritative practice engine:
- Each answer is issued by the server (`issued_items`), so a client cannot claim a correct answer.
- Mastery per letter is a strength value that moves toward 1 on a correct answer and drops sharply on a wrong one.
- The next letter is chosen from the child's own history: unseen letters first, then letters whose review is due (spaced repetition interval grows with strength), then the weakest.
- Scores are computed from the database at the end of a session, not from client counters.

## Local
```
npm install
DATABASE_URL=postgres://... node scripts/seed.mjs
npx vercel dev
```
