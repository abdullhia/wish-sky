(() => {
  'use strict';

  const STORAGE_KEY = 'wishSky.v1';
  const SESSION_KEY = 'wishSky.adminSession';

  const DEFAULTS = {
    settings: {
      brandName: 'سماي',
      ownerTitle: 'خلّوا سمائي تمتلئ بنجومكم',
      ownerSubtitle: 'اكتب لي رسالة قصيرة، واختر نجمتك، وخلّها تضيء هنا. كل نجمة تحمل كلمة حلوة توصلني.',
      adminPass: 'admin123',
      accepting: true,
      visibility: 'open', // open | locked | admin
      unlockDate: '',
      webhook: ''
    },
    messages: []
  };

  const COLORS = {
    gold:  '#f6d47a',
    mint:  '#8ee6c8',
    rose:  '#ff9ec0',
    sky:   '#8ecbff',
    lilac: '#c7a7ff'
  };

  // ---------- state ----------
  let state = loadState();
  let selectedColor = 'gold';
  let currentViewId = null;
  let isAdmin = sessionStorage.getItem(SESSION_KEY) === '1';

  // ---------- elements ----------
  const $ = (id) => document.getElementById(id);
  const starsLayer = $('starsLayer');
  const skyStage = $('skyStage');
  const emptyState = $('emptyState');
  const toastEl = $('toast');

  // ---------- init ----------
  function init() {
    bindUI();
    applySettingsToUI();
    renderStars();
    renderAdminMessages();
    drawSkyCanvas();
    window.addEventListener('resize', debounce(drawSkyCanvas, 150));
  }

  function bindUI() {
    // open/close modals
    $('openSendBtn').addEventListener('click', () => {
      if (!state.settings.accepting) {
        showToast('السماء مقفلة حالياً لاستقبال رسائل جديدة.');
        return;
      }
      openModal('sendModal');
    });
    $('aboutBtn').addEventListener('click', () => openModal('aboutModal'));
    $('adminEntryBtn').addEventListener('click', adminEntry);
    $('footerAdminBtn').addEventListener('click', adminEntry);
    $('brandBtn').addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
    $('copyLinkBtn').addEventListener('click', copyLink);

    document.querySelectorAll('[data-close]').forEach(btn => {
      btn.addEventListener('click', () => closeModal(btn.getAttribute('data-close')));
    });
    document.querySelectorAll('.modal').forEach(modal => {
      modal.addEventListener('click', (e) => {
        if (e.target.classList.contains('modal-backdrop')) closeModal(modal.id);
      });
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        document.querySelectorAll('.modal.open').forEach(m => closeModal(m.id));
      }
    });

    // send form
    $('messageText').addEventListener('input', () => {
      $('charCount').textContent = String($('messageText').value.length);
    });
    $('colorPicks').addEventListener('click', (e) => {
      const btn = e.target.closest('.color-pick');
      if (!btn) return;
      selectedColor = btn.dataset.color;
      $('colorPicks').querySelectorAll('.color-pick').forEach(b => b.classList.toggle('selected', b === btn));
    });
    $('sendForm').addEventListener('submit', handleSend);

    // login
    $('loginForm').addEventListener('submit', handleLogin);
    $('logoutBtn').addEventListener('click', logoutAdmin);

    // admin actions
    $('saveSettingsBtn').addEventListener('click', saveSettingsFromAdmin);
    $('exportBtn').addEventListener('click', exportData);
    $('importInput').addEventListener('change', importData);
    $('clearAllBtn').addEventListener('click', clearAllMessages);
    $('adminFilter').addEventListener('change', renderAdminMessages);
    $('deleteFromViewBtn').addEventListener('click', deleteCurrentViewed);

    // live preview for settings name fields
    $('setBrandName').addEventListener('input', syncAdminPreview);
    $('setOwnerTitle').addEventListener('input', syncAdminPreview);
    $('setOwnerSubtitle').addEventListener('input', syncAdminPreview);
  }

  // ---------- storage ----------
  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return structuredCloneSafe(DEFAULTS);
      const parsed = JSON.parse(raw);
      return {
        settings: { ...DEFAULTS.settings, ...(parsed.settings || {}) },
        messages: Array.isArray(parsed.messages) ? parsed.messages.filter(validMsg).map(normalizeMsg) : []
      };
    } catch {
      return structuredCloneSafe(DEFAULTS);
    }
  }

  function saveState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function structuredCloneSafe(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function uid() {
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }

  // ---------- settings / UI ----------
  function applySettingsToUI() {
    const s = state.settings;
    $('brandName').textContent = s.brandName || 'سماي';
    document.title = (s.brandName || 'سماي') + ' | رسائل تضيء لي';
    $('ownerTitle').textContent = s.ownerTitle || DEFAULTS.settings.ownerTitle;
    $('ownerSubtitle').textContent = s.ownerSubtitle || DEFAULTS.settings.ownerSubtitle;

    $('statStars').textContent = String(state.messages.length);
    $('statStatus').textContent = s.accepting ? 'مفتوحة' : 'مغلقة';

    const vis = visibilityState();
    $('visibilityPill').textContent = vis.label;
    $('publicNote').textContent = s.webhook
      ? 'الرسائل تُحفظ على هذا الجهاز وأيضاً يُرسل لها إشعار عبر الـ Webhook الذي أضفته.'
      : 'الرسائل تُحفظ على هذا الجهاز. لربطها بزوار الإنترنت أضف Webhook من لوحة المالك.';

    // admin fields
    $('setBrandName').value = s.brandName;
    $('setOwnerTitle').value = s.ownerTitle;
    $('setOwnerSubtitle').value = s.ownerSubtitle;
    $('setAdminPass').value = s.adminPass;
    $('setAccepting').value = String(!!s.accepting);
    $('setVisibility').value = s.visibility;
    $('setUnlockDate').value = s.unlockDate || '';
    $('setWebhook').value = s.webhook || '';
  }

  function visibilityState() {
    const s = state.settings;
    if (s.visibility === 'admin') return { open: isAdmin, label: 'العرض: للمالك فقط' };
    if (s.visibility === 'locked') {
      const t = s.unlockDate ? new Date(s.unlockDate).getTime() : NaN;
      const unlocked = Number.isFinite(t) ? Date.now() >= t : false;
      return {
        open: unlocked || isAdmin,
        label: unlocked ? 'العرض: مفتوحة' : (s.unlockDate ? 'العرض: مقفلة حتى موعد' : 'العرض: مقفلة')
      };
    }
    return { open: true, label: 'العرض: مفتوح' };
  }

  function syncAdminPreview() {
    $('brandName').textContent = $('setBrandName').value.trim() || 'سماي';
    $('ownerTitle').textContent = $('setOwnerTitle').value.trim() || DEFAULTS.settings.ownerTitle;
    $('ownerSubtitle').textContent = $('setOwnerSubtitle').value.trim() || DEFAULTS.settings.ownerSubtitle;
  }

  // ---------- messages / stars ----------
  function canViewMessages() {
    return visibilityState().open;
  }

  function renderStars() {
    starsLayer.innerHTML = '';
    const msgs = state.messages.filter(m => !m.hidden);
    const visible = canViewMessages();
    $('statStars').textContent = String(state.messages.length);
    $('visibilityPill').textContent = visibilityState().label;

    if (!visible) {
      emptyState.style.display = 'grid';
      emptyState.querySelector('p').textContent = state.settings.visibility === 'locked'
        ? 'السماء مقفلة حالياً... الرسائل ستظهر في الموعد المحدد.'
        : 'الرسائل خاصة بالمالك حالياً.';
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
    const padX = 50;
    const padY = 55;

    msgs.forEach((msg, index) => {
      const pos = placeStar(msg.id, index, W, H, padX, padY, placed);
      placed.push(pos);

      const btn = document.createElement('button');
      btn.className = 'star' + (msg._justAdded ? ' pop' : '');
      btn.style.left = pos.x + 'px';
      btn.style.top = pos.y + 'px';
      btn.style.setProperty('--star', COLORS[msg.color] || COLORS.gold);
      btn.setAttribute('aria-label', 'رسالة من ' + (msg.name || 'مجهول'));
      btn.innerHTML =
        '<span class="star-glow"></span>' +
        '<span class="star-shape">✦</span>' +
        '<span class="star-name">' + escapeHtml(msg.name || 'مجهول') + '</span>';
      btn.addEventListener('click', () => openMessage(msg.id));
      starsLayer.appendChild(btn);
      if (msg._justAdded) { delete msg._justAdded; saveState(); }
    });
  }

  function placeStar(id, index, W, H, padX, padY, placed) {
    let seed = hashStr(String(id) + ':' + index);
    const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    let x = padX + rand() * Math.max(40, W - padX * 2);
    let y = padY + rand() * Math.max(40, H - padY * 2);
    for (let attempt = 0; attempt < 30; attempt++) {
      const hit = placed.some(p => Math.hypot(p.x - x, p.y - y) < 64);
      if (!hit) break;
      x = padX + rand() * Math.max(40, W - padX * 2);
      y = padY + rand() * Math.max(40, H - padY * 2);
    }
    y = Math.min(H - padY, Math.max(padY, y));
    x = Math.min(W - padX, Math.max(padX, x));
    return { x: x, y: y };
  }

  function hashStr(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function openMessage(id) {
    if (!canViewMessages() && !isAdmin) {
      showToast('الرسائل غير متاحة للعرض حالياً.');
      return;
    }
    const msg = state.messages.find(m => m.id === id);
    if (!msg) return;
    currentViewId = id;
    $('viewTitle').textContent = 'نجمة ' + (msg.name || 'مجهول');
    $('viewText').textContent = msg.text || '';
    $('viewFrom').textContent = 'من: ' + (msg.name || 'مجهول');
    $('viewDate').textContent = formatDate(msg.createdAt);
    $('deleteFromViewBtn').style.display = isAdmin ? 'inline-flex' : 'none';
    openModal('viewModal');
  }

  function deleteCurrentViewed() {
    if (!isAdmin || !currentViewId) return;
    if (!confirm('حذف هذه الرسالة؟')) return;
    state.messages = state.messages.filter(m => m.id !== currentViewId);
    saveState();
    closeModal('viewModal');
    currentViewId = null;
    renderStars();
    renderAdminMessages();
    applySettingsToUI();
    showToast('تم حذف الرسالة.');
  }

  // ---------- send ----------
  async function handleSend(e) {
    e.preventDefault();
    const err = $('sendError');
    err.textContent = '';

    if (!state.settings.accepting) {
      err.textContent = 'السماء مقفلة حالياً.';
      return;
    }
    const name = $('senderName').value.trim().slice(0, 30);
    const text = $('messageText').value.trim().slice(0, 220);
    if (name.length < 2) { err.textContent = 'اكتب اسم واضح (حرفين على الأقل).'; return; }
    if (text.length < 2) { err.textContent = 'اكتب رسالة أطول شوي.'; return; }

    const msg = {
      id: uid(),
      name: name,
      text: text,
      color: COLORS[selectedColor] ? selectedColor : 'gold',
      createdAt: new Date().toISOString(),
      hidden: false,
      pinned: false,
      _justAdded: true
    };

    state.messages.push(msg);
    saveState();
    renderStars();
    renderAdminMessages();
    applySettingsToUI();

    $('sendForm').reset();
    $('charCount').textContent = '0';
    selectedColor = 'gold';
    $('colorPicks').querySelectorAll('.color-pick').forEach(b => b.classList.toggle('selected', b.dataset.color === 'gold'));
    closeModal('sendModal');
    showToast('وصلت نجمتك ✦');

    sendWebhook(msg).catch(() => {});
  }

  async function sendWebhook(msg) {
    const url = (state.settings.webhook || '').trim();
    if (!url) return;
    if (!/^https?:\/\//i.test(url)) return;
    const payload = {
      type: 'wish_sky_message',
      site: state.settings.brandName,
      message: { id: msg.id, name: msg.name, text: msg.text, color: msg.color, createdAt: msg.createdAt },
      sentAt: new Date().toISOString()
    };
    try {
      await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        mode: 'cors'
      });
    } catch (_) {
      // silent; local save already succeeded
    }
  }

  // ---------- admin ----------
  function adminEntry() {
    if (isAdmin) {
      openModal('adminModal');
      renderAdminMessages();
    } else {
      $('adminPassInput').value = '';
      $('loginError').textContent = '';
      openModal('loginModal');
      setTimeout(() => $('adminPassInput').focus(), 100);
    }
  }

  function handleLogin(e) {
    e.preventDefault();
    const input = $('adminPassInput').value;
    if (input === state.settings.adminPass) {
      isAdmin = true;
      sessionStorage.setItem(SESSION_KEY, '1');
      closeModal('loginModal');
      openModal('adminModal');
      applySettingsToUI();
      renderStars();
      renderAdminMessages();
      showToast('أهلاً بك.');
    } else {
      $('loginError').textContent = 'الرمز غير صحيح.';
    }
  }

  function logoutAdmin() {
    isAdmin = false;
    sessionStorage.removeItem(SESSION_KEY);
    closeModal('adminModal');
    renderStars();
    showToast('تم تسجيل الخروج.');
  }

  function saveSettingsFromAdmin() {
    const s = state.settings;
    s.brandName = $('setBrandName').value.trim().slice(0, 24) || DEFAULTS.settings.brandName;
    s.ownerTitle = $('setOwnerTitle').value.trim().slice(0, 70) || DEFAULTS.settings.ownerTitle;
    s.ownerSubtitle = $('setOwnerSubtitle').value.trim().slice(0, 180) || DEFAULTS.settings.ownerSubtitle;
    const newPass = $('setAdminPass').value.trim();
    if (newPass.length >= 4) s.adminPass = newPass.slice(0, 40);
    s.accepting = $('setAccepting').value === 'true';
    s.visibility = $('setVisibility').value;
    s.unlockDate = $('setUnlockDate').value || '';
    s.webhook = $('setWebhook').value.trim();
    saveState();
    applySettingsToUI();
    renderStars();
    $('adminNote').textContent = 'تم حفظ الإعدادات.';
    showToast('تم الحفظ.');
  }

  function renderAdminMessages() {
    const list = $('messagesList');
    const filter = $('adminFilter').value;
    let msgs = state.messages.slice().sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    if (filter === 'pinned') msgs = msgs.filter(m => m.pinned);
    if (filter === 'hidden') msgs = msgs.filter(m => m.hidden);
    $('adminCount').textContent = String(state.messages.length);

    if (msgs.length === 0) {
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
            '<div class="msg-meta">' + escapeHtml(formatDate(m.createdAt)) + (flags ? ' · ' + escapeHtml(flags) : '') + '</div>' +
          '</div>' +
          '<div class="msg-actions">' +
            '<button class="mini-btn" data-act="pin" data-id="' + escapeAttr(m.id) + '">' + (m.pinned ? 'إلغاء التثبيت' : 'تثبيت') + '</button>' +
            '<button class="mini-btn" data-act="hide" data-id="' + escapeAttr(m.id) + '">' + (m.hidden ? 'إظهار' : 'إخفاء') + '</button>' +
            '<button class="mini-btn danger" data-act="del" data-id="' + escapeAttr(m.id) + '">حذف</button>' +
          '</div>' +
        '</div>';
    }).join('');

    list.querySelectorAll('[data-act]').forEach(btn => {
      btn.addEventListener('click', () => handleMsgAction(btn.getAttribute('data-act'), btn.getAttribute('data-id')));
    });
  }

  function handleMsgAction(act, id) {
    const msg = state.messages.find(m => m.id === id);
    if (!msg) return;
    if (act === 'pin') {
      msg.pinned = !msg.pinned;
      showToast(msg.pinned ? 'تم التثبيت.' : 'تم إلغاء التثبيت.');
    } else if (act === 'hide') {
      msg.hidden = !msg.hidden;
      showToast(msg.hidden ? 'تم إخفاء الرسالة.' : 'تم إظهار الرسالة.');
    } else if (act === 'del') {
      if (!confirm('حذف هذه الرسالة؟')) return;
      state.messages = state.messages.filter(m => m.id !== id);
      showToast('تم الحذف.');
    }
    saveState();
    renderStars();
    renderAdminMessages();
    applySettingsToUI();
  }

  function clearAllMessages() {
    if (!state.messages.length) { showToast('ما فيه رسائل.'); return; }
    if (!confirm('سيتم حذف كل الرسائل نهائياً. متأكد؟')) return;
    state.messages = [];
    saveState();
    renderStars();
    renderAdminMessages();
    applySettingsToUI();
    showToast('تم حذف كل الرسائل.');
  }

  function exportData() {
    const data = JSON.stringify(state, null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'wish-sky-backup.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(a.href);
    showToast('تم تصدير النسخة الاحتياطية.');
  }

  function importData(e) {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!parsed || typeof parsed !== 'object') throw new Error('bad');
        const next = {
          settings: { ...DEFAULTS.settings, ...(parsed.settings || {}) },
          messages: Array.isArray(parsed.messages) ? parsed.messages.filter(validMsg).map(normalizeMsg) : []
        };
        if (!confirm('سيتم استبدال البيانات الحالية بالملف المستورد. متابعة؟')) return;
        state = next;
        saveState();
        applySettingsToUI();
        renderStars();
        renderAdminMessages();
        showToast('تم الاستيراد بنجاح.');
      } catch {
        showToast('ملف غير صالح.');
      } finally {
        e.target.value = '';
      }
    };
    reader.readAsText(file);
  }

  function validMsg(m) { return m && typeof m === 'object' && typeof m.text === 'string'; }
  function normalizeMsg(m) {
    return {
      id: typeof m.id === 'string' ? m.id : uid(),
      name: String(m.name || 'مجهول').slice(0, 30),
      text: String(m.text || '').slice(0, 220),
      color: COLORS[m.color] ? m.color : 'gold',
      createdAt: m.createdAt || new Date().toISOString(),
      hidden: !!m.hidden,
      pinned: !!m.pinned
    };
  }

  // ---------- misc ----------
  function copyLink() {
    const url = window.location.href;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(() => showToast('تم نسخ الرابط.')).catch(() => fallbackCopy(url));
    } else {
      fallbackCopy(url);
    }
  }
  function fallbackCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); showToast('تم نسخ الرابط.'); }
    catch { showToast('انسخ الرابط من شريط المتصفح.'); }
    ta.remove();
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
    showToast._t = setTimeout(() => toastEl.classList.remove('show'), 2400);
  }

  function formatDate(iso) {
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return '';
      return d.toLocaleString('ar-SA', { dateStyle: 'medium', timeStyle: 'short' });
    } catch {
      return '';
    }
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function escapeAttr(s) {
    return escapeHtml(s).replace(/`/g, '&#96;');
  }

  function debounce(fn, ms) {
    let t;
    return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
  }

  // ---------- decorative background canvas ----------
  function drawSkyCanvas() {
    const c = $('sky');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    c.width = Math.floor(w * dpr);
    c.height = Math.floor(h * dpr);
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const count = Math.floor((w * h) / 2200);
    for (let i = 0; i < count; i++) {
      const x = Math.random() * w;
      const y = Math.random() * h;
      const r = Math.random() * 1.6 + 0.2;
      const a = Math.random() * 0.6 + 0.15;
      ctx.beginPath();
      ctx.fillStyle = 'rgba(255,255,255,' + a.toFixed(3) + ')';
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    const accents = ['#f6d47a', '#8ecbff', '#c7a7ff'];
    for (let i = 0; i < 18; i++) {
      const x = Math.random() * w;
      const y = Math.random() * h * 0.8;
      ctx.beginPath();
      ctx.fillStyle = accents[i % accents.length];
      ctx.globalAlpha = 0.25;
      ctx.arc(x, y, Math.random() * 2.2 + 0.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }

  window.addEventListener('resize', debounce(() => { renderStars(); }, 200));

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

})();
