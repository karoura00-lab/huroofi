// حروفي frontend: a small router + views, no framework, no build step.
const view = document.getElementById('view');
const toastEl = document.getElementById('toast');

const state = {
  user: null,
  children: [],
  current: null,       // { child, mastery, sessions, days, totals, streak }
  practice: null,      // { childId, item, answered, count, correct, startedAt }
};

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
function num(n) {
  return String(n == null ? '' : n).replace(/[0-9]/g, (d) => AR_DIGITS[Number(d)]);
}

function toast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => toastEl.classList.remove('show'), 2600);
}

// ---------------------------------------------------------------- أصوات
const SFX = { correct: '/sfx/correct.mp3', wrong: '/sfx/wrong.mp3' };
const sfxOn = () => { try { return localStorage.getItem('hrf_sfx') !== '0'; } catch { return true; } };
const sfxCache = {};
function playSfx(name) {
  if (!sfxOn()) return;
  try {
    const a = sfxCache[name] || (sfxCache[name] = new Audio(SFX[name]));
    a.currentTime = 0;
    a.volume = 0.9;
    const pr = a.play();
    if (pr && pr.catch) pr.catch(() => { /* صامت أو ممنوع */ });
  } catch { /* مفيش صوت؟ مش مشكلة */ }
}
function setSfx(on) {
  try { localStorage.setItem('hrf_sfx', on ? '1' : '0'); } catch { /* وضع خاص */ }
  document.querySelectorAll('[data-sfx]').forEach((b) => {
    b.textContent = on ? '🔊' : '🔇';
    b.setAttribute('aria-label', on ? 'الصوت شغال — اضغط للكتم' : 'الصوت مكتوم — اضغط للتشغيل');
    b.setAttribute('aria-pressed', on ? 'false' : 'true');
  });
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-sfx]');
  if (!b) return;
  e.preventDefault();
  setSfx(!sfxOn());
});
const sfxButton = () => `<button class="sfxBtn" type="button" data-sfx aria-pressed="${sfxOn() ? 'false' : 'true'}" aria-label="${sfxOn() ? 'الصوت شغال — اضغط للكتم' : 'الصوت مكتوم — اضغط للتشغيل'}">${sfxOn() ? '🔊' : '🔇'}</button>`;

// ---------------------------------------------- لمسات بلس: ناعمة ومحدودة
const plusMoment = { info: null, shownThisSession: false };
let pendingPlusLine = false;
const dayKey = () => { const d = new Date(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
const readFlag = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const writeFlag = (k, v) => { try { localStorage.setItem(k, v); } catch { /* وضع خاص */ } };
const plusDismissedToday = () => readFlag('hrf_plus_off') === dayKey();
function dismissPlusToday() { writeFlag('hrf_plus_off', dayKey()); plusMoment.shownThisSession = true; }
async function plusInfo() {
  if (!plusMoment.info) {
    try { plusMoment.info = await api('plus/state'); } catch { plusMoment.info = { premium: true }; }
  }
  return plusMoment.info;
}
function plusOfferLine(p) {
  return `كل الـ${num(28)} حرف بدل ${num(p.freeLetters || 10)}، وإجابات بلا حد بدل ${num(p.freeAnswersPerDay || 30)} في اليوم، وتقرير لكل طفل`;
}
function upsellSheet({ title, body, note }) {
  if (document.getElementById('upsell')) return;
  plusMoment.shownThisSession = true;
  const el = document.createElement('div');
  el.id = 'upsell';
  el.className = 'upsell';
  el.innerHTML = `<div class="upsellCard" role="dialog" aria-modal="true" aria-label="حروفي بلس">
      <h2>${esc(title)}</h2>
      <p>${esc(body)}</p>
      ${note ? `<p class="small muted">${esc(note)}</p>` : ''}
      <div class="upsellBtns">
        <a class="btn" href="#/plus" id="upsellGo">اعرف عن Plus</a>
        <button class="btn ghost" id="upsellNo" type="button">مش دلوقتي</button>
      </div>
    </div>`;
  document.body.appendChild(el);
  el.querySelector('#upsellNo').addEventListener('click', () => { dismissPlusToday(); el.remove(); });
  el.querySelector('#upsellGo').addEventListener('click', () => el.remove());
}
async function plusLineUnder(where) {
  const p = await plusInfo();
  if (p.premium || plusDismissedToday() || plusMoment.shownThisSession) return;
  plusMoment.shownThisSession = true;
  const firstTime = readFlag('hrf_plus_first') !== '1';
  if (firstTime) writeFlag('hrf_plus_first', '1');
  const line = document.createElement('p');
  line.className = 'plusLine';
  line.innerHTML = `${firstTime ? 'عايز المزيد؟' : 'عايز تكمل؟'} بلس بيفتح ${plusOfferLine(p)}.
    <a href="#/plus">اعرف عن Plus</a>
    <button type="button" class="linklike" id="plusNo">مش دلوقتي</button>`;
  const host = document.querySelector(where);
  if (host) host.appendChild(line);
  const no = line.querySelector('#plusNo');
  if (no) no.addEventListener('click', () => { dismissPlusToday(); line.remove(); });
}

async function api(path, opts = {}) {
  const res = await fetch('/api/' + path, {
    method: opts.method || 'GET',
    headers: opts.body ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    credentials: 'same-origin',
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (!res.ok) {
    const err = new Error((data && data.error) || 'حصل خطأ');
    err.field = data && data.field;
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

// ---------- views ----------

function viewLanding() {
  view.innerHTML = `
    <h1>خلّي طفلك يقرأ، خطوة كل يوم</h1>
    <p class="lede">حروفي بيدرّب الطفل على أول حرف من الكلمة، ويعدّل الصعوبة على حسب اللي بيغلط فيه.
      وإنت كولي أمر بتشوف كل حرف: قوي ولا لسه محتاج تدريب.</p>
    <div class="card">
      <h2>دخول ولي الأمر</h2>
      <form id="signinForm">
        <div class="field"><label for="email">الإيميل</label>
          <input id="email" name="email" type="email" autocomplete="username" required placeholder="name@example.com"></div>
        <div class="field"><label for="password">الباسورد</label>
          <input id="password" name="password" type="password" autocomplete="current-password" required></div>
        <p class="err" id="err"></p>
        <button class="btn" type="submit">ادخل</button>
      </form>
      <hr class="sep">
            <a class="btn ghost" href="/api/auth/google/start" style="display:block;text-align:center;margin:10px 0">الدخول بحساب جوجل</a>
            <a class="btn ghost" href="https://karoura-apps.vercel.app/?app=huroofi" style="display:block;text-align:center;margin:10px 0">دخول بحساب واحد لكل التطبيقات</a>
<p class="muted">ما عندكش حساب؟ <a href="#/signup">اعمل حساب جديد</a></p>
      <p class="muted">عايز تجرّب بسرعة؟ حساب العرض <bdi><b>demo@huroofi.app</b></bdi> وكلمة السر <bdi><b>demo1234</b></bdi></p>
    </div>`;

  document.getElementById('signinForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    try {
      const data = await api('signin', {
        method: 'POST',
        body: { email: e.target.email.value, password: e.target.password.value },
      });
      state.user = data.user;
      location.hash = '#/dashboard';
    } catch (err) {
      document.getElementById('err').textContent = err.message;
    } finally { btn.disabled = false; }
  });
}

function viewSignup() {
  view.innerHTML = `
    <h1>حساب جديد</h1>
    <p class="lede">حساب واحد ليك، وتحت منه كل عيالك لوحدهم.</p>
    <div class="card">
      <form id="signupForm">
        <div class="field"><label for="name">اسمك</label><input id="name" required autocomplete="name"></div>
        <div class="field"><label for="email">الإيميل</label><input id="email" type="email" required autocomplete="username"></div>
        <div class="field"><label for="password">الباسورد (٨ حروف على الأقل)</label>
          <input id="password" type="password" required minlength="8" autocomplete="new-password"></div>
        <p class="err" id="err"></p>
        <button class="btn" type="submit">اعمل الحساب</button>
      </form>
      <hr class="sep">
      <p class="muted">عندك حساب؟ <a href="#/">ادخل من هنا</a></p>
    </div>`;

  document.getElementById('signupForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    try {
      const data = await api('signup', {
        method: 'POST',
        body: { name: e.target.name.value, email: e.target.email.value, password: e.target.password.value },
      });
      state.user = data.user;
      location.hash = '#/dashboard';
    } catch (err) {
      document.getElementById('err').textContent = err.message;
    } finally { btn.disabled = false; }
  });
}

function kidRow(c) {
  const pct = Math.round((c.avgStrength || 0) * 100);
  return `
    <div class="kid">
      <div class="av">${esc((c.name || '؟').trim().charAt(0))}</div>
      <div class="who">
        <b>${esc(c.name)}</b>
        <span class="muted">${c.mastered} حرف متقن · ${pct}% متوسط القوة</span>
      </div>
      <div class="kidBtns">
        <a class="btn gold small" href="#/practice/${c.id}">درّب</a>
        <a class="btn ghost small" href="#/child/${c.id}">التقدّم</a>
        <a class="btn ghost small" href="#/report/${c.id}">تقرير</a>
      </div>
    </div>`;
}

async function viewDashboard() {
  view.innerHTML = `<div class="loading">بنجهّز لوحتك…</div>`;
  const data = await api('children');
  state.children = data.children;
  const list = data.children.length
    ? data.children.map(kidRow).join('')
    : `<div class="empty"><span class="big">🐣</span>لسه مفيش أطفال على الحساب.
        <br>أضف طفل واحد وابدأ أول جلسة تدريب.</div>`;

  view.innerHTML = `
    <h1>أهلاً ${esc(state.user.name)}</h1>
    <p class="lede">اختار طفل وابدأ جلسة، أو بص على تقدّمه.</p>
    <div class="card">
      <h2>عيالك</h2>
      ${list}
    </div>
    <div class="card">
      <h2>أضف طفل</h2>
      <form id="childForm">
        <div class="formgrid">
          <div class="field full"><label for="cname">الاسم</label><input id="cname" required placeholder="اسم الطفل"></div>
          <div class="field full"><label for="cav">السن</label>
            <select id="cav"><option value="4">٤ سنين</option><option value="5">٥ سنين</option><option value="6">٦ سنين</option><option value="7" selected>٧ سنين</option><option value="8">٨ سنين</option><option value="9">٩ سنين</option><option value="10">١٠ سنين</option><option value="11">١١ سنة</option><option value="12">١٢ سنة</option></select></div>
        </div>
        <p class="err" id="err"></p>
        <button class="btn gold" type="submit">أضف</button>
      </form>
    </div>
    <div class="card" id="plusCard">
      <h2>حروفي بلس</h2>
      <p class="muted" id="plusLine">كل الـ٢٨ حرف، وإجابات بلا حد، وتقرير لكل طفل.</p>
      <a class="btn ghost" href="#/plus" id="plusBtn">اعرف بلس</a>
    </div>
    <button class="btn ghost" id="signout">خروج</button>`;

  document.getElementById('childForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    try {
      await api('children', {
        method: 'POST',
        body: { name: document.getElementById('cname').value, age: document.getElementById('cav').value },
      });
      toast('تمت الإضافة');
      await viewDashboard();
    } catch (err) {
      document.getElementById('err').textContent = err.message;
      btn.disabled = false;
    }
  });

  document.getElementById('signout').addEventListener('click', async () => {
    await api('signout', { method: 'POST' });
    state.user = null;
    location.hash = '#/';
  });

  api('plus/state').then((p) => {
    const card = document.getElementById('plusCard');
    if (!card) return;
    if (p.premium) { card.remove(); return; }
    const line = document.getElementById('plusLine');
    if (!line) return;
    line.textContent = p.lastRequest && p.lastRequest.status === 'pending'
      ? 'طلبك مستني التفعيل — أول ما نتأكد من التحويل هيشتغل على طول.'
      : `كل الـ${num(28)} حرف بدل ${num(p.freeLetters)}، وإجابات بلا حد بدل ${num(p.freeAnswersPerDay)} في اليوم، وتقرير لكل طفل — ${num(p.price)} جنيه مرة واحدة.`;
  }).catch(() => {});
}

function speak(text) {
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'ar-EG';
    u.rate = 0.85;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  } catch { /* device has no Arabic voice */ }
}

async function viewPractice(childId) {
  const child = state.children.find((c) => String(c.id) === String(childId));
  view.innerHTML = `<div class="loading">بنجهّز أول سؤال…</div>`;
  let start;
  try {
    start = await api('practice/start', { method: 'POST', body: { childId } });
  } catch (err) {
    if (err.status === 402 && err.data && err.data.plus) {
      const p = await plusInfo();
      upsellSheet({
        title: 'خلصت إجاباتك المجانية النهاردة',
        body: `استعملت ${num(err.data.used)} من ${num(err.data.limit)} إجابة في الخطة المجانية. بلس بيفتحلك ${plusOfferLine(p)}.`,
        note: `الاشتراك ${num(p.price)} جنيه — دفعة واحدة على إنستاباي، والتفعيل بإيد.`,
      });
      location.hash = '#/dashboard';
      return;
    }
    throw err;
  }
  state.practice = {
    childId,
    item: start.item,
    asked: 0,
    correct: 0,
    locked: false,
    shownAt: Date.now(),
    done: false,
  };
  renderPractice(child);
}

function renderPractice(child) {
  const p = state.practice;
  if (!p) return;
  if (p.done) return renderPracticeDone(child);

  const item = p.item;
  const pct = Math.min(100, Math.round((p.asked / 10) * 100));
  view.innerHTML = `
    <div class="practice">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
        <a class="btn ghost small" href="#/dashboard">رجوع</a>
        ${sfxButton()}
        <span class="pill">${esc(child ? child.name : '')} · ${p.correct} صح من ${p.asked}</span>
      </div>
      <div class="bar"><i style="width:${pct}%"></i></div>
      <div class="prompt">
        <div class="ask">إيه أول حرف في الكلمة دي؟</div>
        <div class="word">${esc(item.word)}</div>
        <div class="slot" id="slot">؟</div>
      </div>
      <div class="choices" id="choices">
        ${item.choices.map((c) => `<button class="choice" data-c="${esc(c)}">${esc(c)}</button>`).join('')}
      </div>
      <p class="feedback" id="fb"></p>
      <div class="actions">
        <div class="row">
          <button class="btn ghost small" id="hear">اسمع الكلمة</button>
          <button class="btn ghost small" id="end">خلّص الجلسة</button>
        </div>
      </div>
    </div>`;

  document.getElementById('hear').addEventListener('click', () => speak(item.word));
  document.getElementById('end').addEventListener('click', () => finishSession(child));

  document.getElementById('choices').addEventListener('click', async (e) => {
    const btn = e.target.closest('.choice');
    if (!btn || p.locked) return;
    p.locked = true;
    const choice = btn.dataset.c;
    const latency = Date.now() - p.shownAt;
    try {
      const data = await api('practice/answer', {
        method: 'POST',
        body: { childId: p.childId, itemId: p.item.id, choice, latencyMs: latency },
      });
      p.asked += 1;
      if (data.correct) p.correct += 1;
      btn.classList.add(data.correct ? 'ok' : 'bad');
      if (!data.correct) {
        const right = Array.from(document.querySelectorAll('.choice')).find((b) => b.dataset.c === data.correctLetter);
        if (right) right.classList.add('ok');
      }
      const slot = document.getElementById('slot');
      if (slot) {
        slot.textContent = data.correctLetter;
        slot.className = 'slot ' + (data.correct ? 'ok' : 'bad');
      }
      const fb = document.getElementById('fb');
      fb.className = 'feedback ' + (data.correct ? 'ok' : 'bad');
      fb.textContent = data.correct
        ? `صح! «${data.word}» بتبدأ بـ «${data.correctLetter}»`
        : `لأ، «${data.word}» بتبدأ بـ «${data.correctLetter}»`;
      playSfx(data.correct ? 'correct' : 'wrong');
      setTimeout(() => speak(data.correctLetter), 220);

      setTimeout(() => {
        p.item = data.next;
        p.locked = false;
        p.shownAt = Date.now();
        if (p.asked >= 10) finishSession(child);
        else renderPractice(child);
      }, data.correct ? 800 : 1700);
    } catch (err) {
      p.locked = false;
      toast(err.message);
    }
  });
}

async function finishSession(child) {
  const p = state.practice;
  if (!p || p.done) return;
  p.done = true;
  let session = { total: p.asked, correct: p.correct, score: p.asked ? Math.round((p.correct / p.asked) * 100) : 0 };
  try {
    const data = await api('practice/finish', { method: 'POST', body: { childId: p.childId } });
    session = data.session;
  } catch { /* keep the local numbers if the call fails */ }
  p.session = session;
  renderPracticeDone(child);
  await plusLineUnder('#view');
}

function renderPracticeDone(child) {
  const p = state.practice;
  const s = p.session || { total: p.asked, correct: p.correct, score: 0 };
  const word = s.score >= 80 ? 'ممتاز!' : s.score >= 50 ? 'كويس، وكمّل' : 'بداية، وكل مرة أحسن';
  view.innerHTML = `
    <div class="practice">
      <div class="card" style="text-align:center">
        <div style="font-size:56px;line-height:1">${s.score >= 80 ? '🎉' : s.score >= 50 ? '👏' : '💪'}</div>
        <h1 style="margin:8px 0 4px">${word}</h1>
        <p class="muted">${esc(child ? child.name : '')} جاوب ${s.correct} صح من ${s.total} — النتيجة ${s.score}%</p>
        <div class="stat" style="margin:14px 0">
          <div><b>${s.correct}</b><span>صح</span></div>
          <div><b>${Math.max(0, s.total - s.correct)}</b><span>غلط</span></div>
          <div><b>${s.score}%</b><span>النتيجة</span></div>
        </div>
      </div>
      <div class="row">
        <a class="btn" href="#/child/${p.childId}">شوف التقدّم</a>
        <a class="btn ghost" href="#/dashboard">لوحة العيلة</a>
      </div>
      <p style="margin-top:12px"><button class="btn gold" id="again">جلسة تانية</button></p>
    </div>`;
  document.getElementById('again').addEventListener('click', () => {
    location.hash = '#/practice/' + p.childId;
  });
}

function lettersGrid(mastery) {
  const map = new Map(mastery.map((m) => [m.letter, m.strength]));
  const all = ['أ','ب','ت','ث','ج','ح','خ','د','ذ','ر','ز','س','ش','ص','ض','ط','ظ','ع','غ','ف','ق','ك','ل','م','ن','ه','و','ي'];
  return all.map((l) => {
    const s = map.get(l) || 0;
    const bucket = s >= 0.8 ? 's3' : s >= 0.45 ? 's2' : s > 0 ? 's1' : '';
    return `<span class="${bucket}" title="${Math.round(s * 100)}%">${l}</span>`;
  }).join('');
}

async function viewChild(childId) {
  view.innerHTML = `<div class="loading">بنجيب تقدّم الطفل…</div>`;
  const d = await api(`children/${childId}/progress`);
  state.current = d;
  const mastered = d.mastery.filter((m) => m.strength >= 0.8).length;
  const weak = d.mastery.filter((m) => m.strength < 0.45 && m.attempts > 0)
    .sort((a, b) => a.strength - b.strength).slice(0, 5);
  const sessions = d.sessions.length
    ? d.sessions.map((s) => `
        <div class="sess">
          <span>${new Date(s.startedAt).toLocaleDateString('ar-EG', { day: 'numeric', month: 'short' })}</span>
          <span class="muted">${s.correct}/${s.total}</span>
          <span class="badge ${s.score >= 60 ? 'ok' : 'bad'}">${s.score}%</span>
        </div>`).join('')
    : `<div class="empty"><span class="big">📈</span>لسه مفيش جلسات. أول جلسة هتبان هنا.</div>`;

  view.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
      <a class="btn ghost small" href="#/dashboard">رجوع</a>
      <a class="btn gold small" href="#/practice/${d.child.id}">درّب دلوقتي</a>
    </div>
    <h1>${esc(d.child.name)}</h1>
    <p class="lede">${d.child.age ? d.child.age + ' سنين · ' : ''}${mastered} حرف متقن من ٢٨</p>

    <div class="card">
      <div class="stat">
        <div><b>${d.totals.attempts}</b><span>محاولة</span></div>
        <div><b>${d.totals.attempts ? Math.round((d.totals.correct / d.totals.attempts) * 100) : 0}%</b><span>نسبة الصح</span></div>
        <div><b>${d.streak}</b><span>يوم متتابع</span></div>
      </div>
    </div>

    <div class="card">
      <h2>الحروف</h2>
      <p class="muted">كل ما اللون يغمق، الحرف أقوى. الحروف الفاتحة لسه محتاجة تدريب.</p>
      <div class="letters">${lettersGrid(d.mastery)}</div>
    </div>

    <div class="card">
      <h2>محتاج تدريب أكتر</h2>
      ${weak.length
        ? `<p>${weak.map((w) => `<span class="pill"><bdi>${w.letter}</bdi> · <bdi>${Math.round(w.strength * 100)}%</bdi></span>`).join(' ')}</p>
           <p class="muted">اللعبة هتركّز على الحروف دي في الجلسة الجاية لوحدها.</p>`
        : `<p class="muted">مفيش حرف ضعيف دلوقتي. كمّل جلسات عشان الأرقام تفضل حقيقية.</p>`}
    </div>

    <div class="card">
      <h2>آخر الجلسات</h2>
      ${sessions}
    </div>`;
}

// ---------- router ----------

// ---------------------------------------------------------------- بلس وتقرير
async function viewPlus() {
  view.innerHTML = `<div class="loading">بنجهّز صفحة بلس…</div>`;
  const d = await api('plus/state');
  const st = d.premium
    ? `<div class="card okcard"><b>حسابك بلس شغّال ✓</b><p class="muted">${d.premiumUntil ? 'لحد ' + new Date(d.premiumUntil).toLocaleDateString('ar-EG') : 'مدى الحياة'}</p></div>`
    : d.lastRequest && d.lastRequest.status === 'pending'
      ? `<div class="card waitcard"><b>طلبك وصل ومستني المراجعة</b><p class="muted">هنفعّلهولك أول ما نتأكد من التحويل.</p></div>`
      : '';
  view.innerHTML = `
    <h1>حروفي بلس</h1>
    <p class="lede">دفعة واحدة على إنستاباي، والتفعيل بإيد — من غير كروت ولا اشتراك تلقائي.</p>
    <p>${sfxButton()}</p>
    ${st}
    <div class="card">
      <h2>اللي بياخده المشترك</h2>
      <div class="ptable">
        <div class="phead"><span></span><b class="pf">مجانًا</b><b class="pp">بلس</b></div>
        ${d.features.map((f) => `<div class="prow"><span>${esc(f.title)}</span><b class="pf">${esc(f.free)}</b><b class="pp">${esc(f.plus)}</b></div>`).join('')}
      </div>
    </div>
    <div class="card">
      <h2>السعر</h2>
      <div class="price">${num(d.price)} <small>جنيه</small></div>
      <p class="muted">دفعة واحدة. مدة الاشتراك بتتحدد وقت التفعيل (شهر / سنة / مدى الحياة).</p>
      <a class="btn gold" href="${esc(d.payUrl)}" target="_blank" rel="noopener">افتح لينك الدفع على إنستاباي</a>
      <p class="muted small">أو حوّل على: <b dir="ltr">${esc(d.payHandle)}</b></p>
    </div>
    <div class="card">
      <h2>بعد ما تحوّل</h2>
      <form id="payForm">
        <div class="field"><label for="psname">الاسم اللي حوّلت بيه</label><input id="psname" autocomplete="name" required></div>
        <div class="field"><label for="psphone">رقم الموبايل اللي حوّلت منه</label><input id="psphone" type="tel" inputmode="tel" dir="ltr" required></div>
        <div class="field"><label for="pref">رقم عملية التحويل (اختياري لو رفعت صورة)</label><input id="pref" placeholder="مثال: 123456789" dir="ltr"></div>
        <div class="field"><label for="prec">أو صورة الإيصال</label><input id="prec" type="file" accept="image/*"></div>
        <p class="err" id="perr"></p>
        <button class="btn gold" type="submit">دفعت ✓</button>
      </form>
    </div>
    <a class="btn ghost" href="#/dashboard">رجوع</a>`;

  document.getElementById('payForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = document.getElementById('perr');
    err.textContent = '';
    const file = document.getElementById('prec').files[0];
    let receipt = null;
    if (file) {
      if (file.size > 900000) { err.textContent = 'الصورة كبيرة — صوّريها بجودة أقل'; return; }
      receipt = await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(file); });
    }
    try {
      await api('plus/request', { method: 'POST', body: {
        reference: document.getElementById('pref').value, receipt,
        senderName: document.getElementById('psname').value,
        senderPhone: document.getElementById('psphone').value,
      } });
      toast('وصلنا طلبك ✓');
      await viewPlus();
    } catch (ex) { err.textContent = ex.message; }
  });
}

async function viewReport(childId) {
  view.innerHTML = `<div class="loading">بنجهّز التقرير…</div>`;
  let d;
  try {
    d = await api('report/' + childId);
  } catch (err) {
    if (err.status === 402 && err.data && err.data.plus) {
      let price = 1000;
      try { const st = await api('plus/state'); price = st.price || price; } catch { /* السعر الافتراضي */ }
      upsellSheet({
        title: 'تقرير الطفل في بلس',
        body: 'تقرير كل طفل (الحروف اللي اتقنها، الحروف اللي محتاجة شغل، ومحاولات الأسبوع) بيفتح مع بلس — ومعاه كل الـ٢٨ حرف، وإجابات بلا حد، وتقرير لكل طفل.',
        note: `الاشتراك ${num(price)} جنيه — دفعة واحدة على إنستاباي، والتفعيل بإيد.`,
      });
      location.hash = '#/dashboard';
      return;
    }
    throw err;
  }
  view.innerHTML = `
    <h1>تقرير ${esc(d.child.name)}</h1>
    <p class="lede">آخر ٧ أيام.</p>
    <div class="card">
      <div class="sess"><span>حروف اتقنها</span><span class="pill">${num(d.mastered.length)} من ${num(d.total)}</span></div>
      <div class="sess"><span>حروف اتشتغل عليها</span><span class="pill">${num(d.touched)}</span></div>
      <div class="sess"><span>محاولات الأسبوع</span><span class="pill">${num(d.week.attempts)}</span></div>
      <div class="sess"><span>دقة الأسبوع</span><span class="pill">${num(d.week.accuracy)}%</span></div>
    </div>
    <div class="card">
      <h2>محتاجة شغل أكتر</h2>
      <p class="lettersRow">${d.weak.length ? d.weak.map((l) => `<span class="letterChip">${esc(l)}</span>`).join('') : '<span class="muted">مفيش — كل الحروف اللي اشتغل عليها كويسة.</span>'}</p>
    </div>
    <div class="card">
      <h2>حروف اتقنها</h2>
      <p class="lettersRow">${d.mastered.length ? d.mastered.map((l) => `<span class="letterChip ok">${esc(l)}</span>`).join('') : '<span class="muted">لسه. كمّلوا التدريب.</span>'}</p>
    </div>
    <a class="btn ghost" href="#/dashboard">رجوع</a>`;
}


async function route() {
  const hash = location.hash || '#/';
  try {
    if (!state.user) {
      const me = await fetch('/api/me', { credentials: 'same-origin' });
      if (me.ok) state.user = (await me.json()).user;
    }

    if (hash === '#/' || hash === '') return viewLanding();
    if (hash === '#/signup') return viewSignup();

    if (!state.user) {
      location.hash = '#/';
      return;
    }

    if (hash === '#/dashboard') return viewDashboard();
    if (hash === '#/plus') return viewPlus();
    const rep = hash.match(/^#\/report\/(\d+)$/);
    if (rep) return viewReport(rep[1]);

    const prac = hash.match(/^#\/practice\/(\d+)$/);
    if (prac) {
      if (!state.children.length) {
        const data = await api('children');
        state.children = data.children;
      }
      return viewPractice(prac[1]);
    }

    const child = hash.match(/^#\/child\/(\d+)$/);
    if (child) return viewChild(child[1]);

    return viewLanding();
  } catch (err) {
    if (err.status === 401) {
      state.user = null;
      location.hash = '#/';
      return;
    }
    view.innerHTML = `<div class="card"><h2>حصل خطأ</h2><p class="muted">${esc(err.message)}</p>
      <a class="btn ghost" href="#/dashboard">جرّب تاني</a></div>`;
  }
}

window.addEventListener('hashchange', route);
route();

// PWA: installable app shell for حروفي.
let INSTALL_PROMPT = null;
if ('serviceWorker' in navigator) {
  // لو النسخة الجديدة من الـservice worker خدت مكان القديمة، نعمل تحديث مرة واحدة
  // عشان الصفحة تفتح على الكود الجديد من غير ما المستخدم يعمل حاجة.
  let swReloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (swReloaded) return;
    swReloaded = true;
    location.reload();
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').then((reg) => reg.update()).catch(() => {});
  });
}
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  INSTALL_PROMPT = e;
  const host = document.querySelector('.top') || document.body;
  if (!document.querySelector('#pwaInstall')) {
    const b = document.createElement('button');
    b.id = 'pwaInstall';
    b.type = 'button';
    b.textContent = 'تثبيت';
    b.className = 'install'; b.style.cssText = 'margin-inline-start:8px;cursor:pointer';
    b.addEventListener('click', async () => {
      if (!INSTALL_PROMPT) return;
      INSTALL_PROMPT.prompt();
      await INSTALL_PROMPT.userChoice.catch(() => null);
      INSTALL_PROMPT = null;
      b.remove();
    });
    host.appendChild(b);
  }
});
window.addEventListener('appinstalled', () => {
  INSTALL_PROMPT = null;
  const b = document.querySelector('#pwaInstall');
  if (b) b.remove();
});
window.addEventListener('offline', () => {
  if (document.querySelector('#offlineBar')) return;
  const bar = document.createElement('div');
  bar.id = 'offlineBar';
  bar.textContent = 'إنت مش متصل — الصفحات اللي فتحتها قبل كده شغالة، والتسجيل محتاج نت.';
  bar.style.cssText = 'position:sticky;top:0;z-index:50;background:#fbf3e0;color:#6d5423;border-bottom:1px solid #e2cfa7;padding:8px 14px;font-size:14px;text-align:center';
  document.body.prepend(bar);
});
window.addEventListener('online', () => {
  const bar = document.querySelector('#offlineBar');
  if (bar) bar.remove();
});
