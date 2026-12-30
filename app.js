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

function toast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => toastEl.classList.remove('show'), 2600);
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
      <a class="btn gold small" href="#/practice/${c.id}">درّب</a>
      <a class="btn ghost small" href="#/child/${c.id}">التقدّم</a>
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
  const start = await api('practice/start', { method: 'POST', body: { childId } });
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
      speak(data.correctLetter);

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
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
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
    b.style.cssText = 'margin-inline-start:8px;min-height:36px;padding:6px 12px;border-radius:10px;border:1px solid #6d1f2c;background:transparent;color:#6d1f2c;font:inherit;font-size:14px;cursor:pointer';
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
