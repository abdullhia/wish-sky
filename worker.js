// wish-sky Worker: multi-user star message pages + owner & super admin APIs

const COLORS = ['gold', 'mint', 'rose', 'sky', 'lilac'];
const SLUG_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const SESSION_DAYS = 30;
const MAX_TEXT = 220;
const MAX_NAME = 30;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (path.startsWith('/api/')) {
        return await handleApi(request, env, path, url);
      }
      return await handleStatic(request, env, path);
    } catch (err) {
      return json({ error: 'حدث خطأ غير متوقع، حاول مرة ثانية.' }, 500);
    }
  }
};

async function handleStatic(request, env, path) {
  const staticFiles = ['/index.html', '/style.css', '/app.js', '/favicon.svg'];
  if (staticFiles.includes(path)) {
    return env.ASSETS.fetch(request);
  }
  if (path === '/' || /^\/p\/[a-z0-9-]{2,24}\/?$/.test(path)) {
    return env.ASSETS.fetch(new Request(new URL('/index.html', request.url), { method: request.method }));
  }
  return new Response('Not Found', { status: 404 });
}

// ---------------- API router ----------------
async function handleApi(request, env, path, url) {
  const method = request.method;

  // create page
  if (path === '/api/pages' && method === 'POST') {
    const body = await readJson(request);
    const name = clean(body.name, MAX_NAME);
    const title = clean(body.title, 70) || 'خلّوا سمائي تمتلئ بنجومكم';
    const subtitle = clean(body.subtitle, 180) || 'اكتب لي رسالة قصيرة، واختر نجمتك، وخلّها تضيء هنا.';
    const pass = String(body.adminPass || '').trim().slice(0, 60);
    if (name.length < 2) return json({ error: 'اكتب اسم واضح (حرفين على الأقل).' }, 400);
    if (pass.length < 4) return json({ error: 'الرمز الخاص لازم يكون 4 أحرف على الأقل.' }, 400);

    let unlockDate = '';
    if (body.unlock_date !== undefined) {
      const raw = String(body.unlock_date || '').trim().slice(0, 30);
      if (raw) {
        const t = new Date(raw);
        if (Number.isNaN(t.getTime())) return json({ error: 'تاريخ الفتح غير صحيح.' }, 400);
        unlockDate = t.toISOString();
      }
    }

    const slug = await uniqueSlug(env);
    const salt = randomHex(16);
    const passHash = await hashPass(pass, salt);
    const createdAt = new Date().toISOString();

    await env.DB.prepare(
      `INSERT INTO pages (slug, name, title, subtitle, pass_salt, pass_hash, accepting, visibility, unlock_date, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, 'admin', ?, ?)`
    ).bind(slug, name, title, subtitle, salt, passHash, unlockDate, createdAt).run();

    const token = await createSession(env, 'page:' + slug);
    return json({ slug, name, title }, 201, [cookieHeader(ownerCookie(slug), token)]);
  }

  // pages bound to this browser (valid owner sessions only)
  if (path === '/api/my/pages' && method === 'GET') {
    const raw = request.headers.get('Cookie') || '';
    const slugs = [];
    for (const part of raw.split(';')) {
      const [k] = part.trim().split('=');
      if (k && k.startsWith('ws_p_')) {
        const s = k.slice(5);
        if (/^[a-z0-9-]{2,24}$/.test(s) && !slugs.includes(s)) slugs.push(s);
      }
    }
    const valid = [];
    const cookies = [];
    for (const s of slugs) {
      const cname = ownerCookie(s);
      if (await touchSession(request, env, cname, 'page:' + s)) {
        valid.push(s);
        cookies.push(cookieHeader(cname, readCookie(request, cname)));
      }
    }
    if (!valid.length) return json({ pages: [] });
    const placeholders = valid.map(() => '?').join(',');
    const rows = (await env.DB.prepare(
      `SELECT p.slug, p.name, p.title, p.unlock_date, p.created_at,
              (SELECT COUNT(*) FROM messages m WHERE m.slug = p.slug AND m.hidden = 0) AS msg_count
       FROM pages p WHERE p.slug IN (${placeholders}) ORDER BY p.created_at DESC`
    ).bind(...valid).all()).results || [];
    return json({ pages: rows.map(p => ({ ...p, locked: !isUnlocked(p) })) }, 200, cookies);
  }

  // super admin login
  if (path === '/api/super/login' && method === 'POST') {
    const body = await readJson(request);
    const pass = String(body.password || '');
    const expected = env.SUPER_PASS || '';
    if (!expected || !safeEqual(pass, expected)) return json({ error: 'الرمز غير صحيح.' }, 401);
    const token = await createSession(env, 'super');
    return json({ ok: true }, 200, [cookieHeader('ws_super', token)]);
  }

  if (path === '/api/super/logout' && method === 'POST') {
    await deleteSession(request, env, 'ws_super');
    return json({ ok: true }, 200, [cookieHeader('ws_super', '', -1)]);
  }

  if (path === '/api/super/pages' && method === 'GET') {
    const auth = await requireSuper(request, env);
    if (!auth) return json({ error: 'غير مصرح.' }, 401);
    const rows = await env.DB.prepare(
      `SELECT p.slug, p.name, p.title, p.unlock_date, p.created_at,
              (SELECT COUNT(*) FROM messages m WHERE m.slug = p.slug AND m.hidden = 0) AS msg_count
       FROM pages p ORDER BY p.created_at DESC`
    ).all();
    return json({ pages: rows.results || [] });
  }

  const superMessages = path.match(/^\/api\/super\/pages\/([a-z0-9-]{2,24})\/messages$/);
  if (superMessages && method === 'GET') {
    const auth = await requireSuper(request, env);
    if (!auth) return json({ error: 'غير مصرح.' }, 401);
    const pageRow = await env.DB.prepare('SELECT slug, name, unlock_date FROM pages WHERE slug = ?')
      .bind(superMessages[1]).first();
    if (!pageRow) return json({ error: 'الصفحة غير موجودة.' }, 404);
    const messages = (await env.DB.prepare(
      'SELECT id, name, text, color, created_at, pinned, hidden FROM messages WHERE slug = ? ORDER BY created_at DESC'
    ).bind(pageRow.slug).all()).results || [];
    return json({ page: pageRow, messages });
  }

  if (path === '/api/super/export' && method === 'GET') {
    const auth = await requireSuper(request, env);
    if (!auth) return json({ error: 'غير مصرح.' }, 401);
    const pages = (await env.DB.prepare('SELECT * FROM pages ORDER BY created_at DESC').all()).results || [];
    const messages = (await env.DB.prepare('SELECT * FROM messages ORDER BY created_at DESC').all()).results || [];
    return json({ pages, messages, exportedAt: new Date().toISOString() });
  }

  const superDelete = path.match(/^\/api\/super\/pages\/([a-z0-9-]{2,24})$/);
  if (superDelete && method === 'DELETE') {
    const auth = await requireSuper(request, env);
    if (!auth) return json({ error: 'غير مصرح.' }, 401);
    await deletePage(env, superDelete[1]);
    return json({ ok: true });
  }

  // page-specific routes
  const m = path.match(/^\/api\/pages\/([a-z0-9-]{2,24})(\/.*)?$/);
  if (!m) return json({ error: 'الصفحة غير موجودة.' }, 404);
  const slug = m[1];
  const rest = m[2] || '';

  const page = await env.DB.prepare('SELECT * FROM pages WHERE slug = ?').bind(slug).first();
  if (!page) return json({ error: 'الصفحة غير موجودة.' }, 404);

  if (rest === '' && method === 'GET') {
    return await publicPage(request, env, page);
  }

  if (rest === '/login' && method === 'POST') {
    const body = await readJson(request);
    const pass = String(body.adminPass || '');
    const ok = await verifyPass(pass, page.pass_salt, page.pass_hash);
    if (!ok) return json({ error: 'الرمز غير صحيح.' }, 401);
    const token = await createSession(env, 'page:' + slug);
    return json({ ok: true }, 200, [cookieHeader(ownerCookie(slug), token)]);
  }

  if (rest === '/logout' && method === 'POST') {
    await deleteSession(request, env, ownerCookie(slug));
    return json({ ok: true }, 200, [cookieHeader(ownerCookie(slug), '', -1)]);
  }

  if (rest === '/admin' && method === 'GET') {
    const auth = await requireOwner(request, env, slug);
    if (!auth) return json({ error: 'غير مصرح.' }, 401);
    const unlocked = isUnlocked(page);
    const countRow = await env.DB.prepare(
      'SELECT COUNT(*) AS c FROM messages WHERE slug = ? AND hidden = 0'
    ).bind(slug).first();
    const starCount = Number(countRow && countRow.c || 0);
    if (!unlocked) {
      return json({ page: publicFields(page), messages: [], starCount, locked: true });
    }
    const messages = (await env.DB.prepare(
      'SELECT * FROM messages WHERE slug = ? ORDER BY created_at DESC'
    ).bind(slug).all()).results || [];
    return json({ page: publicFields(page), messages, starCount, locked: false });
  }

  if (rest === '/settings' && method === 'PATCH') {
    const auth = await requireOwner(request, env, slug);
    if (!auth) return json({ error: 'غير مصرح.' }, 401);
    const body = await readJson(request);
    const name = clean(body.name, MAX_NAME) || page.name;
    const title = clean(body.title, 70) || page.title;
    const subtitle = clean(body.subtitle, 180) || page.subtitle;
    let unlockDate = page.unlock_date;
    if (body.unlock_date !== undefined) {
      const raw = String(body.unlock_date || '').trim().slice(0, 30);
      if (raw && Number.isNaN(new Date(raw).getTime())) {
        return json({ error: 'تاريخ الفتح غير صحيح.' }, 400);
      }
      unlockDate = raw ? new Date(raw).toISOString() : '';
    }
    let passSalt = page.pass_salt;
    let passHash = page.pass_hash;
    const newPass = String(body.newAdminPass || '').trim();
    if (newPass.length >= 4) {
      passSalt = randomHex(16);
      passHash = await hashPass(newPass.slice(0, 60), passSalt);
    }
    await env.DB.prepare(
      `UPDATE pages SET name = ?, title = ?, subtitle = ?, accepting = 1, visibility = 'admin', unlock_date = ?,
       pass_salt = ?, pass_hash = ? WHERE slug = ?`
    ).bind(name, title, subtitle, unlockDate, passSalt, passHash, slug).run();
    const updated = await env.DB.prepare('SELECT * FROM pages WHERE slug = ?').bind(slug).first();
    return json({ page: publicFields(updated) });
  }

  if (rest === '/messages' && method === 'POST') {
    const body = await readJson(request);
    const name = clean(body.name, MAX_NAME);
    const text = clean(body.text, MAX_TEXT);
    const color = COLORS.includes(body.color) ? body.color : 'gold';
    if (name.length < 2) return json({ error: 'اكتب اسم واضح (حرفين على الأقل).' }, 400);
    if (text.length < 2) return json({ error: 'اكتب رسالة أطول شوي.' }, 400);
    const id = randomHex(10);
    await env.DB.prepare(
      'INSERT INTO messages (id, slug, name, text, color, created_at, hidden, pinned) VALUES (?, ?, ?, ?, ?, ?, 0, 0)'
    ).bind(id, slug, name, text, color, new Date().toISOString()).run();
    return json({ ok: true, id }, 201);
  }

  const msgMatch = rest.match(/^\/messages\/([a-f0-9]{10,40})$/);
  if (msgMatch && (method === 'PATCH' || method === 'DELETE')) {
    const superAuth = await requireSuper(request, env);
    const ownerUnlocked = (await requireOwner(request, env, slug)) && isUnlocked(page);
    if (!superAuth && !ownerUnlocked) return json({ error: 'غير مصرح.' }, 401);
    const id = msgMatch[1];
    if (method === 'DELETE') {
      await env.DB.prepare('DELETE FROM messages WHERE id = ? AND slug = ?').bind(id, slug).run();
      return json({ ok: true });
    }
    const body = await readJson(request);
    const msg = await env.DB.prepare('SELECT * FROM messages WHERE id = ? AND slug = ?').bind(id, slug).first();
    if (!msg) return json({ error: 'الرسالة غير موجودة.' }, 404);
    const hidden = body.hidden === undefined ? msg.hidden : (body.hidden ? 1 : 0);
    const pinned = body.pinned === undefined ? msg.pinned : (body.pinned ? 1 : 0);
    await env.DB.prepare('UPDATE messages SET hidden = ?, pinned = ? WHERE id = ? AND slug = ?')
      .bind(hidden, pinned, id, slug).run();
    return json({ ok: true });
  }

  if (rest === '' && method === 'DELETE') {
    const auth = await requireOwner(request, env, slug);
    if (!auth) return json({ error: 'غير مصرح.' }, 401);
    await deletePage(env, slug);
    return json({ ok: true }, 200, [cookieHeader(ownerCookie(slug), '', -1)]);
  }

  return json({ error: 'طلب غير صالح.' }, 404);
}

async function publicPage(request, env, page) {
  const owner = await requireOwner(request, env, page.slug);
  const superAuth = await requireSuper(request, env);
  const canRead = !!(superAuth || (owner && isUnlocked(page)));

  const countRow = await env.DB.prepare(
    'SELECT COUNT(*) AS c FROM messages WHERE slug = ? AND hidden = 0'
  ).bind(page.slug).first();
  const starCount = Number(countRow && countRow.c || 0);

  let messages = [];
  if (canRead) {
    messages = (await env.DB.prepare(
      'SELECT id, name, text, color, created_at, pinned FROM messages WHERE slug = ? AND hidden = 0 ORDER BY created_at ASC'
    ).bind(page.slug).all()).results || [];
  }
  const cookies = [];
  const token = owner ? readCookie(request, ownerCookie(page.slug)) : '';
  if (owner && token && await touchSession(request, env, ownerCookie(page.slug), 'page:' + page.slug)) {
    cookies.push(cookieHeader(ownerCookie(page.slug), token));
  }
  return json({
    page: {
      ...publicFields(page),
      isOwner: owner,
      isSuper: superAuth,
      canRead,
      locked: !isUnlocked(page)
    },
    starCount,
    messages
  }, 200, cookies);
}

function isUnlocked(page) {
  if (!page.unlock_date) return true;
  const t = new Date(page.unlock_date).getTime();
  return Number.isFinite(t) ? Date.now() >= t : true;
}

function publicFields(p) {
  return {
    slug: p.slug,
    name: p.name,
    title: p.title,
    subtitle: p.subtitle,
    unlock_date: p.unlock_date,
    created_at: p.created_at
  };
}

// ---------------- helpers ----------------
function json(data, status = 200, cookies = []) {
  const h = new Headers({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  for (const c of cookies) h.append('Set-Cookie', c);
  return new Response(JSON.stringify(data), { status, headers: h });
}

function cookieHeader(name, value, days = SESSION_DAYS) {
  const maxAge = days < 0 ? 0 : days * 86400;
  return `${name}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}

function ownerCookie(slug) { return 'ws_p_' + slug; }

async function readJson(request) {
  try { return await request.json() || {}; }
  catch { return {}; }
}

function clean(v, max) {
  return String(v == null ? '' : v).replace(/\r/g, '').trim().slice(0, max);
}

function randomHex(bytes) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, b => b.toString(16).padStart(2, '0')).join('');
}

async function uniqueSlug(env) {
  for (let i = 0; i < 12; i++) {
    const buf = new Uint8Array(7);
    crypto.getRandomValues(buf);
    const slug = Array.from(buf, b => SLUG_ALPHABET[b % SLUG_ALPHABET.length]).join('');
    const exists = await env.DB.prepare('SELECT 1 FROM pages WHERE slug = ?').bind(slug).first();
    if (!exists) return slug;
  }
  throw new Error('could not create slug');
}

async function hashPass(pass, saltHex) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveBits']);
  const salt = new Uint8Array(saltHex.match(/../g).map(x => parseInt(x, 16)));
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 },
    key, 256
  );
  return Array.from(new Uint8Array(bits), b => b.toString(16).padStart(2, '0')).join('');
}

async function verifyPass(pass, saltHex, expectedHash) {
  if (!saltHex || !expectedHash) return false;
  const actual = await hashPass(pass, saltHex);
  return safeEqual(actual, expectedHash);
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function readCookie(request, name) {
  const raw = request.headers.get('Cookie') || '';
  for (const part of raw.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) return rest.join('=');
  }
  return '';
}

async function createSession(env, scope) {
  const token = randomHex(24);
  const now = new Date();
  const exp = new Date(now.getTime() + SESSION_DAYS * 86400 * 1000);
  await env.DB.prepare('INSERT INTO sessions (token, scope, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(token, scope, now.toISOString(), exp.toISOString()).run();
  return token;
}

async function checkSession(request, env, cookieName, scope) {
  const token = readCookie(request, cookieName);
  if (!token) return false;
  const row = await env.DB.prepare('SELECT scope, expires_at FROM sessions WHERE token = ?').bind(token).first();
  if (!row || row.scope !== scope) return false;
  if (new Date(row.expires_at).getTime() < Date.now()) return false;
  return true;
}

// Keep an active owner/browser binding alive as long as they keep returning.
async function touchSession(request, env, cookieName, scope) {
  const token = readCookie(request, cookieName);
  if (!token) return false;
  const row = await env.DB.prepare('SELECT scope, expires_at FROM sessions WHERE token = ?').bind(token).first();
  if (!row || row.scope !== scope) return false;
  const exp = new Date(row.expires_at).getTime();
  if (exp < Date.now()) return false;
  if (exp - Date.now() < 15 * 86400 * 1000) {
    const newExp = new Date(Date.now() + SESSION_DAYS * 86400 * 1000).toISOString();
    await env.DB.prepare('UPDATE sessions SET expires_at = ? WHERE token = ?').bind(newExp, token).run();
  }
  return true;
}

async function deleteSession(request, env, cookieName) {
  const token = readCookie(request, cookieName);
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
}

async function requireOwner(request, env, slug) {
  return checkSession(request, env, ownerCookie(slug), 'page:' + slug);
}
async function requireSuper(request, env) {
  return checkSession(request, env, 'ws_super', 'super');
}

async function deletePage(env, slug) {
  await env.DB.prepare('DELETE FROM messages WHERE slug = ?').bind(slug).run();
  await env.DB.prepare('DELETE FROM sessions WHERE scope = ?').bind('page:' + slug).run();
  await env.DB.prepare('DELETE FROM pages WHERE slug = ?').bind(slug).run();
}
