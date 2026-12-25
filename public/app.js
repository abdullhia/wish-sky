(() => {
  'use strict';

  const COLORS = {
    gold:  '#f6d47a',
    mint:  '#8ee6c8',
    rose:  '#ff9ec0',
    sky:   '#8ecbff',
    lilac: '#c7a7ff'
  };

  const $ = (id) => document.getElementById(id);
  const starsLayer = $('starsLayer');
  const skyStage = $('skyStage');
  const emptyState = $('emptyState');
  const toastEl = $('toast');

  let slug = null;          // current /p/<slug>
  let pageData = null;      // { page, messages }
  let ownerData = null;     // { page, messages } when owner logged in
  let superData = null;     // { pages }
  let selectedColor = 'gold';

  // ---------- boot ----------
  function init() {
    bindUI();
    const match = location.pathname.match(/^\/p\/([a-z0-9-]{2,24})/);
    if (match) {
      slug = match[1];
      $('landingView').hidden = true;
      $('pageView').hidden = false;
      $('skyHeading').textContent = 'نجوم الرسائل';
      loadPage();
    } else {
      $('pageView').hidden = true;
      $('landingView').hidden = false;
      $('skyPanel').hidden = true;
      $('manageBtn').hidden = true;
      $('footerCreateBtn').textContent = 'أنشئ سماك أنت بعد';
    }
    drawSkyCanvas();
    window.addEventListener('resize', debounce(() => {
      drawSkyCanvas();
      renderStars();
    }, 180));
  }

  function bindUI() {
    // modals open/close
    $('aboutBtn').addEventListener('click', () => openModal('aboutModal'));
    $('openCreateBtn').addEventListener('click', openCreate);
    $('footerCreateBtn').addEventListener('click', openCreate);
    $('openGotoBtn').addEventListener('click', () => openModal('gotoModal'));
    $('superEntryBtn').addEventListener('click', superEntry);
    $('manageBtn').addEventListener('click', ownerEntry);

    document.querySelectorAll('[data-close]').forEach(btn => {
      btn.addEventListener('click', () => closeModal(btn.getAttribute('data-close')));
    });
    document.querySelectorAll('.modal').forEach(modal => {
      modal.addEventListener('click', (e) => {
        if (e.target.classList.contains('modal-backdrop')) closeModal(modal.id);
      });
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') document.querySelectorAll('.modal.open').forEach(m => closeModal(m.id));
    });

    // create
    $('createForm').addEventListener('submit', handleCreate);
    $('gotoForm').addEventListener('submit', handleGoto);

    // send
    $('openSendBtn').addEventListener('click', () => {
      if (!pageData) return;
      if (!pageData.page.accepting || !canView()) {
        showToast('السماء مقفلة حالياً.');
        return;
      }
      openModal('sendModal');
    });
    $('messageText').addEventListener('input', () => {
      $('charCount').textContent = String($('messageText').value.length);
    });
    $('colorPicks').addEventListener('click', (e) => {
      const b = e.target.closest('.color-pick');
      if (!b) return;
      selectedColor = b.dataset.color;
      $('colorPicks').querySelectorAll('.color-pick').forEach(x => x.classList.toggle('selected', x === b));
    });
    $('sendForm').addEventListener('submit', handleSend);

    // owner
    $('ownerLoginForm').addEventListener('submit', handleOwnerLogin);
    $('ownerSaveBtn').addEventListener('click', saveOwnerSettings);
    $('ownerLogoutBtn').addEventListener('click', ownerLogout);
    $('ownerCopyBtn').addEventListener('click', copyPageLink);
    $('copyLinkBtn').addEventListener('click', copyPageLink);
    $('ownerExportBtn').addEventListener('click', exportOwnerMessages);
    $('ownerDeletePageBtn').addEventListener('click', deleteOwnerPage);
    $('adminFilter').addEventListener('change', renderAdminMessages);

    // super
    $('superLoginForm').addEventListener('submit', handleSuperLogin);
    $('superLogoutBtn').addEventListener('click', superLogout);
    $('superExportBtn').addEventListener('click', exportAll);
  }

  // ---------- API ----------
  async function api(path, options = {}) {
    const opts = {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      ...options
    };
    if (opts.body && typeof opts.body !== 'string') opts.body = JSON.stringify(opts.body);
    const res = await fetch(path, opts);
    let data = {};
    try { data = await res.json(); } catch {}
    if (!res.ok) throw new Error(data.error || 'تعذّر إتمام الطلب.');
    return data;
  }

  async function loadPage() {
    try {
      pageData = await api('/api/pages/' + encodeURIComponent(slug));
      renderPage();
      if (pageData.page.isOwner) {
        await loadOwnerData(false);
      }
    } catch (err) {
      emptyState.style.display = 'grid';
      emptyState.querySelector('p').textContent = err.message || 'الصفحة غير موجودة.';
      $('ownerTitle').textContent = 'ما لقينا السماء';
      $('ownerSubtitle').textContent = 'تأكد من الرابط أو ارجع للرئيسية وأنشئ سماك.';
      $('openSendBtn').hidden = true;
      $('copyLinkBtn').hidden = true;
      $('manageBtn').hidden = true;
      showToast(err.message || 'الصفحة غير موجودة.');
    }
  }

  function renderPage() {
    const p = pageData.page;
    document.title = p.name + ' | سماي';
    $('brandName').textContent = p.name;
    $('pageOwnerTag').textContent = 'سماء ' + p.name;
    $('ownerTitle').textContent = p.title;
    $('ownerSubtitle').textContent = p.subtitle;
    $('statStars').textContent = String(pageData.messages.length);
    $('statStatus').textContent = p.accepting ? 'مفتوحة' : 'مغلقة';
    $('manageBtn').hidden = false;
    $('manageBtn').textContent = p.isOwner ? 'لوحة الإدارة' : 'هذي سماي؟';
    $('pageNote').textContent = p.isOwner
      ? 'أنت صاحب هذه السماء، تقدر تديرها من زر لوحة الإدارة.'
      : 'الرسائل محفوظة على خادم سماي، وتوصل لصاحب السماء من أي جهاز.';
    $('skyHint').textContent = canView() ? 'اضغط على أي نجمة لفتح رسالتها.' : 'الرسائل مقفلة حالياً حسب إعداد صاحب السماء.';
    renderStars();
  }

  function canView() {
    if (!pageData) return false;
    if (pageData.page.isOwner) return true;
    const p = pageData.page;
    if (p.visibility === 'admin') return false;
    if (p.visibility === 'locked') {
      if (!p.unlock_date) return false;
      const t = new Date(p.unlock_date).getTime();
      return Number.isFinite(t) ? Date.now() >= t : false;
    }
    return true;
  }

  function visibilityLabel() {
    if (!pageData) return 'العرض: —';
    const p = pageData.page;
    if (p.visibility === 'admin') return p.isOwner ? 'العرض: للمالك فقط' : 'العرض: مقفلة';
    if (p.visibility === 'locked') {
      const t = p.unlock_date ? new Date(p.unlock_date).getTime() : NaN;
      const unlocked = Number.isFinite(t) ? Date.now() >= t : false;
      return unlocked ? 'العرض: مفتوحة' : 'العرض: مقفلة حتى موعد';
    }
    return 'العرض: مفتوح';
  }

  // ---------- create / goto ----------
  function openCreate() {
    $('createForm').reset();
    $('createError').textContent = '';
    openModal('createModal');
    setTimeout(() => $('crName').focus(), 100);
  }

  async function handleCreate(e) {
    e.preventDefault();
    $('createError').textContent = '';
    try {
      const data = await api('/api/pages', {
        method: 'POST',
        body: {
          name: $('crName').value,
          title: $('crTitle').value,
          subtitle: $('crSubtitle').value,
          adminPass: $('crPass').value
        }
      });
      closeModal('createModal');
      showToast('انفتحت سماك ✦ احفظ الرمز الخاص بك');
      location.href = '/p/' + data.slug;
    } catch (err) {
      $('createError').textContent = err.message;
    }
  }

  function handleGoto(e) {
    e.preventDefault();
    const raw = $('gotoInput').value.trim();
    const m = raw.match(/\/p\/([a-z0-9-]{2,24})/i) || raw.match(/^([a-z0-9-]{2,24})$/i);
    if (!m) {
      $('gotoError').textContent = 'أدخل الرمز أو رابط الصفحة بشكل صحيح.';
      return;
    }
    closeModal('gotoModal');
    location.href = '/p/' + m[1].toLowerCase();
  }

  // ---------- send ----------
  async function handleSend(e) {
    e.preventDefault();
    $('sendError').textContent = '';
    try {
      await api('/api/pages/' + encodeURIComponent(slug) + '/messages', {
        method: 'POST',
        body: {
          name: $('senderName').value,
          text: $('messageText').value,
          color: selectedColor
        }
      });
      $('sendForm').reset();
      $('charCount').textContent = '0';
      selectedColor = 'gold';
      $('colorPicks').querySelectorAll('.color-pick').forEach(b => b.classList.toggle('selected', b.dataset.color === 'gold'));
      closeModal('sendModal');
      showToast('وصلت نجمتك ✦');
      await loadPage();
    } catch (err) {
      $('sendError').textContent = err.message;
    }
  }

  // ---------- stars ----------
  function renderStars() {
    starsLayer.innerHTML = '';
    if (!pageData) return;
    const msgs = canView() ? pageData.messages.filter(m => !m.hidden) : [];
    $('statStars').textContent = String(pageData.messages.length);
    $('visibilityPill').textContent = visibilityLabel();

    if (!canView()) {
      emptyState.style.display = 'grid';
      emptyState.querySelector('p').textContent = pageData.page.visibility === 'locked'
        ? 'السماء مقفلة حالياً... الرسائل ستظهر في الموعد المحدد.'
        : 'الرسائل خاصة بصاحب السماء حالياً.';
      return;
    }
    if (msgs.length === 0) {
      emptyState.style.display = 'grid';
      emptyState.querySelector('p').textContent = 'لسه السماء هادية... كن أول من يرسل نجمة.';
      return;
    }
    emptyState.style.display = 'none';

    const placed = [];
    const W = skyStage.clientWidth || 600;
    const H = skyStage.clientHeight || 500;
    const padX = 50, padY = 55;

    msgs.forEach((msg, index) => {
      const pos = placeStar(msg.id, index, W, H, padX, padY, placed);
      placed.push(pos);
      const btn = document.createElement('button');
      btn.className = 'star';
      btn.style.left = pos.x + 'px';
      btn.style.top = pos.y + 'px';
      btn.style.setProperty('--star', COLORS[msg.color] || COLORS.gold);
      btn.setAttribute('aria-label', 'رسالة من ' + (msg.name || 'مجهول'));
      btn.innerHTML =
        '<span class="star-glow"></span>' +
        '<span class="star-shape">✦</span>' +
        '<span class="star-name">' + escapeHtml(msg.name || 'مجهول') + '</span>';
      btn.addEventListener('click', () => openMessage(msg));
      starsLayer.appendChild(btn);
    });
  }

  function placeStar(id, index, W, H, padX, padY, placed) {
    let seed = hashStr(String(id) + ':' + index);
    const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    let x = padX + rand() * Math.max(40, W - padX * 2);
    let y = padY + rand() * Math.max(40, H - padY * 2);
    for (let t = 0; t < 30; t++) {
      if (!placed.some(p => Math.hypot(p.x - x, p.y - y) < 64)) break;
      x = padX + rand() * Math.max(40, W - padX * 2);
      y = padY + rand() * Math.max(40, H - padY * 2);
    }
    return { x: Math.min(W - padX, Math.max(padX, x)), y: Math.min(H - padY, Math.max(padY, y)) };
  }

  function hashStr(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  function openMessage(msg) {
    $('viewTitle').textContent = 'نجمة ' + (msg.name || 'مجهول');
    $('viewText').textContent = msg.text || '';
    $('viewFrom').textContent = 'من: ' + (msg.name || 'مجهول');
    $('viewDate').textContent = formatDate(msg.created_at);
    openModal('viewModal');
  }

  // ---------- owner ----------
  async function ownerEntry() {
    if (!slug) return;
    try {
      await loadOwnerData();
      openModal('ownerModal');
    } catch {
      $('ownerPassInput').value = '';
      $('ownerLoginError').textContent = '';
      openModal('ownerLoginModal');
      setTimeout(() => $('ownerPassInput').focus(), 100);
    }
  }

  async function loadOwnerData(showErrors = true) {
    try {
      ownerData = await api('/api/pages/' + encodeURIComponent(slug) + '/admin');
      fillOwnerForm();
      renderAdminMessages();
      return ownerData;
    } catch (e) {
      if (showErrors) throw e;
      return null;
    }
  }

  function fillOwnerForm() {
    if (!ownerData) return;
    const p = ownerData.page;
    $('ownerSlug').textContent = location.origin + '/p/' + p.slug;
    $('osName').value = p.name;
    $('osTitle').value = p.title;
    $('osSubtitle').value = p.subtitle;
    $('osAccepting').value = String(!!p.accepting);
    $('osVisibility').value = p.visibility;
    $('osUnlockDate').value = toLocalInput(p.unlock_date || '');
    $('osNewPass').value = '';
    $('adminCount').textContent = String(ownerData.messages.length);
  }

  async function handleOwnerLogin(e) {
    e.preventDefault();
    $('ownerLoginError').textContent = '';
    try {
      await api('/api/pages/' + encodeURIComponent(slug) + '/login', {
        method: 'POST', body: { adminPass: $('ownerPassInput').value }
      });
      closeModal('ownerLoginModal');
      await loadPage();
      await loadOwnerData();
      openModal('ownerModal');
      showToast('أهلاً بصاحب السماء.');
    } catch (err) {
      $('ownerLoginError').textContent = err.message;
    }
  }

  async function saveOwnerSettings() {
    try {
      const body = {
        name: $('osName').value,
        title: $('osTitle').value,
        subtitle: $('osSubtitle').value,
        accepting: $('osAccepting').value === 'true',
        visibility: $('osVisibility').value,
        unlock_date: fromLocalInput($('osUnlockDate').value)
      };
      if ($('osNewPass').value.trim()) body.newAdminPass = $('osNewPass').value.trim();
      await api('/api/pages/' + encodeURIComponent(slug) + '/settings', { method: 'PATCH', body });
      await loadPage();
      await loadOwnerData();
      $('ownerNote').textContent = 'تم حفظ الإعدادات.';
      showToast('تم الحفظ.');
    } catch (err) {
      $('ownerNote').textContent = err.message;
      showToast(err.message);
    }
  }

  async function ownerLogout() {
    await api('/api/pages/' + encodeURIComponent(slug) + '/logout', { method: 'POST' });
    ownerData = null;
    closeModal('ownerModal');
    await loadPage();
    showToast('تم تسجيل الخروج.');
  }

  function renderAdminMessages() {
    if (!ownerData) return;
    const filter = $('adminFilter').value;
    let msgs = ownerData.messages.slice();
    if (filter === 'pinned') msgs = msgs.filter(m => m.pinned);
    if (filter === 'hidden') msgs = msgs.filter(m => m.hidden);
    const list = $('messagesList');
    $('adminCount').textContent = String(ownerData.messages.length);
    if (!msgs.length) {
      list.innerHTML = '<div class="empty-list">لا توجد رسائل هنا.</div>';
      return;
    }
    list.innerHTML = msgs.map(m => {
      const color = COLORS[m.color] || COLORS.gold;
      const flags = [m.pinned ? '📌 مثبتة' : '', m.hidden ? '🙈 مخفية' : ''].filter(Boolean).join(' · ');
      return '' +
        '<div class="msg-item">' +
          '<span class="msg-dot" style="background:' + color + ';color:' + color + '"></span>' +
          '<div>' +
            '<div class="msg-name">' + escapeHtml(m.name || 'مجهول') + '</div>' +
            '<div class="msg-text">' + escapeHtml(m.text || '') + '</div>' +
            '<div class="msg-meta">' + escapeHtml(formatDate(m.created_at)) + (flags ? ' · ' + escapeHtml(flags) : '') + '</div>' +
          '</div>' +
          '<div class="msg-actions">' +
            '<button class="mini-btn" data-act="pin" data-id="' + escapeAttr(m.id) + '">' + (m.pinned ? 'إلغاء التثبيت' : 'تثبيت') + '</button>' +
            '<button class="mini-btn" data-act="hide" data-id="' + escapeAttr(m.id) + '">' + (m.hidden ? 'إظهار' : 'إخفاء') + '</button>' +
            '<button class="mini-btn danger" data-act="del" data-id="' + escapeAttr(m.id) + '">حذف</button>' +
          '</div>' +
        '</div>';
    }).join('');
    list.querySelectorAll('[data-act]').forEach(b => {
      b.addEventListener('click', () => msgAction(b.getAttribute('data-act'), b.getAttribute('data-id')));
    });
  }

  async function msgAction(act, id) {
    const url = '/api/pages/' + encodeURIComponent(slug) + '/messages/' + encodeURIComponent(id);
    try {
      if (act === 'del') {
        if (!confirm('حذف هذه الرسالة؟')) return;
        await api(url, { method: 'DELETE' });
      } else {
        const msg = ownerData.messages.find(m => m.id === id);
        await api(url, { method: 'PATCH', body: act === 'pin' ? { pinned: !msg.pinned } : { hidden: !msg.hidden } });
      }
      await loadOwnerData();
      await loadPage();
    } catch (err) { showToast(err.message); }
  }

  function exportOwnerMessages() {
    if (!ownerData) return;
    downloadJson({ page: ownerData.page, messages: ownerData.messages }, 'wish-sky-' + slug + '.json');
  }

  async function deleteOwnerPage() {
    if (!confirm('سيتم حذف سماك وكل الرسائل نهائياً. متأكد؟')) return;
    try {
      await api('/api/pages/' + encodeURIComponent(slug), { method: 'DELETE' });
      closeModal('ownerModal');
      location.href = '/';
    } catch (err) { showToast(err.message); }
  }

  // ---------- super admin ----------
  async function superEntry() {
    try {
      await loadSuperData();
      openModal('superModal');
    } catch {
      $('superPassInput').value = '';
      $('superLoginError').textContent = '';
      openModal('superLoginModal');
      setTimeout(() => $('superPassInput').focus(), 100);
    }
  }

  async function loadSuperData() {
    superData = await api('/api/super/pages');
    renderSuperPages();
    return superData;
  }

  function renderSuperPages() {
    if (!superData) return;
    const pages = superData.pages;
    $('superPageCount').textContent = String(pages.length);
    $('superMsgCount').textContent = String(pages.reduce((a, p) => a + Number(p.msg_count || 0), 0));
    const box = $('superPagesList');
    if (!pages.length) { box.innerHTML = '<div class="empty-list">لا توجد صفحات بعد.</div>'; return; }
    box.innerHTML = pages.map(p =>
      '<div class="msg-item">' +
        '<span class="msg-dot" style="background:#f6d47a;color:#f6d47a"></span>' +
        '<div>' +
          '<div class="msg-name">' + escapeHtml(p.name) + ' <small style="color:#9fb0d8;font-weight:600">/' + escapeHtml(p.slug) + '</small></div>' +
          '<div class="msg-meta">' + Number(p.msg_count || 0) + ' رسالة · ' + (p.accepting ? 'مفتوحة' : 'مغلقة') + ' · ' + escapeHtml(formatDate(p.created_at)) + '</div>' +
        '</div>' +
        '<div class="msg-actions">' +
          '<a class="mini-btn" href="/p/' + encodeAttr(p.slug) + '">فتح</a>' +
          '<button class="mini-btn danger" data-sdel="' + escapeAttr(p.slug) + '">حذف الصفحة</button>' +
        '</div>' +
      '</div>'
    ).join('');
    box.querySelectorAll('[data-sdel]').forEach(b => {
      b.addEventListener('click', async () => {
        const s = b.getAttribute('data-sdel');
        if (!confirm('حذف الصفحة /' + s + ' وكل رسائلها؟')) return;
        try {
          await api('/api/super/pages/' + encodeURIComponent(s), { method: 'DELETE' });
          await loadSuperData();
          if (slug === s) location.href = '/';
          showToast('تم حذف الصفحة.');
        } catch (err) { showToast(err.message); }
      });
    });
  }

  async function handleSuperLogin(e) {
    e.preventDefault();
    $('superLoginError').textContent = '';
    try {
      await api('/api/super/login', { method: 'POST', body: { password: $('superPassInput').value } });
      closeModal('superLoginModal');
      await loadSuperData();
      openModal('superModal');
      showToast('أهلاً بالمالك العام.');
    } catch (err) {
      $('superLoginError').textContent = err.message;
    }
  }

  async function superLogout() {
    await api('/api/super/logout', { method: 'POST' });
    superData = null;
    closeModal('superModal');
    showToast('تم تسجيل الخروج.');
  }

  async function exportAll() {
    try {
      const data = await api('/api/super/export');
      downloadJson(data, 'wish-sky-all-data.json');
    } catch (err) { showToast(err.message); }
  }

  // ---------- misc ----------
  function copyPageLink() {
    const url = location.href.split('?')[0];
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(() => showToast('تم نسخ الرابط.')).catch(() => fallbackCopy(url));
    } else fallbackCopy(url);
  }
  function fallbackCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); showToast('تم نسخ الرابط.'); }
    catch { showToast('انسخ الرابط من شريط المتصفح.'); }
    ta.remove();
  }

  function downloadJson(obj, filename) {
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(a.href);
    showToast('تم التصدير.');
  }

  function openModal(id) {
    const m = $(id);
    if (!m) return;
    m.classList.add('open');
    m.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
  }
  function closeModal(id) {
    const m = $(id);
    if (!m) return;
    m.classList.remove('open');
    m.setAttribute('aria-hidden', 'true');
    if (!document.querySelector('.modal.open')) document.body.style.overflow = '';
  }
  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => toastEl.classList.remove('show'), 2600);
  }
  function formatDate(iso) {
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return '';
      return d.toLocaleString('ar-SA', { dateStyle: 'medium', timeStyle: 'short' });
    } catch { return ''; }
  }
  function toLocalInput(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  function fromLocalInput(v) {
    if (!v) return '';
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? '' : d.toISOString();
  }
  function escapeHtml(s) {
    return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
  }
  function escapeAttr(s) { return escapeHtml(s).replace(/`/g,'&#96;'); }
  function debounce(fn, ms) { let t; return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); }; }

  function drawSkyCanvas() {
    const c = $('sky');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth, h = window.innerHeight;
    c.width = Math.floor(w * dpr); c.height = Math.floor(h * dpr);
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const count = Math.floor((w * h) / 2200);
    for (let i = 0; i < count; i++) {
      ctx.beginPath();
      ctx.fillStyle = 'rgba(255,255,255,' + (Math.random() * 0.6 + 0.15).toFixed(3) + ')';
      ctx.arc(Math.random() * w, Math.random() * h, Math.random() * 1.6 + 0.2, 0, Math.PI * 2);
      ctx.fill();
    }
    const accents = ['#f6d47a', '#8ecbff', '#c7a7ff'];
    for (let i = 0; i < 18; i++) {
      ctx.beginPath();
      ctx.fillStyle = accents[i % accents.length];
      ctx.globalAlpha = 0.25;
      ctx.arc(Math.random() * w, Math.random() * h * 0.8, Math.random() * 2.2 + 0.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
