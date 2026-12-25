'use strict';

/* ============================================================
   HYPERCUT — admin panel
   ============================================================ */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

const state = {
  token: '', // just a "signed in" flag — the real session is an HttpOnly cookie JavaScript cannot read
  username: '',
  videos: [],
  photos: [],
  messages: [],
  settings: {},
  page: 'overview',
  editingVideoId: null,
  pendingVideoFile: null,
  pendingPosterFile: null,
  posterCleared: false,
  posterObjectUrl: null,
  previewObjectUrl: null,
  editingPhotoId: null,
  activeMessageId: null,
  dragPhotoId: null,
  replacing: { videoId: null, posterId: null, photoId: null },
  confirmAction: null,
  caps: { videoUpload: true, photoUpload: true, maxPhotoBytes: 15 * 1024 * 1024 },
};

/* ------------------------------------------------------------
   API helpers
   ------------------------------------------------------------ */
class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

// Only OUR server's JSON 401 means the session really expired. Free
// tunnels/proxies sometimes answer requests themselves with a blank
// 401 (or a warning page) — those must be retried, not signed out on.
const isRealAuthError = (err) => Boolean(err) && err.status === 401
  && /Authentication required|Session expired/.test(err.message || '');

async function api(path, { method = 'GET', body, form } = {}) {
  // Bypass-Tunnel-Reminder: harmless on real hosts, keeps localtunnel from
  // intercepting API calls with its browser reminder page (HTTP 511).
  const headers = { 'X-Requested-With': 'fetch', 'Bypass-Tunnel-Reminder': 'true', 'tunnl-skip-browser-warning': 'true' };
  let payload;
  if (form) payload = form;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(path, { method, headers, body: payload, cache: 'no-store' });
  } catch {
    throw new ApiError('Network error — is the server running?', 0);
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && state.token && data.error === 'Authentication required.') {
    signOutLocal();
    showAuth();
    authMessage('Your session expired. Please sign in again.', true);
    throw new ApiError('Session expired', 401);
  }
  if (!res.ok) throw new ApiError(data.error || `Request failed (${res.status})`, res.status);
  return data;
}

function apiUpload(path, formData, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', path);
    xhr.setRequestHeader('X-Requested-With', 'fetch');
    xhr.setRequestHeader('Bypass-Tunnel-Reminder', 'true');
    xhr.setRequestHeader('tunnl-skip-browser-warning', 'true');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch { /* ignore */ }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(data);
      if (xhr.status === 401 && data.error === 'Authentication required.') { signOutLocal(); showAuth(); }
      reject(new ApiError(data.error || (xhr.status === 413
        ? 'Upload failed (413) — a proxy/tunnel in front of the site rejected this file size before it reached the server.'
        : `Upload failed (${xhr.status})`), xhr.status));
    };
    xhr.onerror = () => reject(new ApiError('Upload failed — check your connection.', 0));
    xhr.send(formData);
  });
}

/* Chunked upload: sends a file in 768 KB pieces so no proxy/tunnel
 * request-size cap (e.g. tunnelmole's ~1 MB) or short request timeout
 * can kill a large upload. Each piece is retried; the server appends
 * pieces in order and assembles the file at the end. Returns the
 * assembled /uploads/... URL, which callers attach to an item. */
const CHUNK_SIZE = 768 * 1024;
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
async function apiUploadChunked(file, kind, onProgress) {
  if (!file || !file.size) throw new ApiError('Choose a file first.', 400);
  const uploadId = (window.crypto && crypto.randomUUID)
    ? crypto.randomUUID()
    : `up-${Date.now().toString(36)}-${Math.random().toString(16).slice(2, 12)}`;
  let offset = 0;
  try {
    while (offset < file.size) {
      const end = Math.min(offset + CHUNK_SIZE, file.size);
      const piece = file.slice(offset, end, file.type);
      let advanced = false;
      let lastErr = null;
      for (let attempt = 1; attempt <= 8 && !advanced; attempt++) {
        const fd = new FormData();
        fd.append('chunk', piece, file.name || 'upload');
        fd.append('uploadId', uploadId);
        fd.append('offset', String(offset));
        fd.append('totalSize', String(file.size));
        fd.append('mimeType', file.type);
        fd.append('kind', kind);
        try {
          const r = await apiUpload('/api/admin/uploads/chunk', fd);
          offset = r.received;
          advanced = true;
        } catch (err) {
          lastErr = err;
          if (isRealAuthError(err) || err.status === 400 || err.status === 413) throw err;
          if (attempt < 8) await sleepMs(Math.min(700 * attempt, 3500));
        }
      }
      if (!advanced) {
        const stoppedAt = Math.round((offset / file.size) * 100);
        const pieceNo = Math.floor(offset / CHUNK_SIZE) + 1;
        const pieces = Math.ceil(file.size / CHUNK_SIZE);
        throw new ApiError(`Upload stopped at ${stoppedAt}% (piece ${pieceNo} of ${pieces}) — ${lastErr ? lastErr.message : 'check your connection.'}`, lastErr ? lastErr.status : 0);
      }
      if (onProgress) onProgress(Math.round((offset / file.size) * 100));
    }
  } catch (err) {
    try { await api('/api/admin/uploads/abort', { method: 'POST', body: { uploadId } }); } catch { /* best effort */ }
    throw err;
  }
  let done;
  let doneErr = null;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      done = await api('/api/admin/uploads/complete', {
        method: 'POST',
        body: { uploadId, totalSize: file.size, mimeType: file.type, kind },
      });
      break;
    } catch (err) {
      doneErr = err;
      if (isRealAuthError(err) || err.status === 400 || err.status === 409 || err.status === 413) throw err;
      if (attempt < 4) await sleepMs(Math.min(700 * attempt, 3500));
    }
  }
  if (!done) throw doneErr;
  return done.url;
}

/** Poster upload that falls back to chunked transport for large images. */
async function uploadPosterFor(videoId, file) {
  if (file.size <= 900 * 1024) {
    const fd = new FormData();
    fd.append('file', file);
    return apiUpload(`/api/admin/videos/${videoId}/poster`, fd);
  }
  const uploadUrl = await apiUploadChunked(file, 'image');
  return api(`/api/admin/videos/${videoId}/poster-attach`, { method: 'POST', body: { uploadUrl } });
}

/* ------------------------------------------------------------
   Toasts / dialogs
   ------------------------------------------------------------ */
let toastTimer;
function toast(msg, isError = false) {
  const node = $('#toast');
  if (!node) return;
  node.textContent = msg;
  node.classList.toggle('error', isError);
  node.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove('show'), 3600);
}

function confirmDialog(text, label, action) {
  $('#confirmText').textContent = text;
  $('#confirmYes').textContent = label || 'Delete';
  state.confirmAction = action;
  openModal('confirmModal');
  setTimeout(() => $('#confirmYes').focus(), 60);
}

function openModal(id) {
  const m = document.getElementById(id);
  if (!m) return;
  m.classList.add('open');
  m.setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';
}
function closeModal(id) {
  const m = document.getElementById(id);
  if (!m) return;
  m.classList.remove('open');
  m.setAttribute('aria-hidden', 'true');
  if (!$$('.modal.open').length) document.body.style.overflow = '';
}

/* ------------------------------------------------------------
   Boot
   ------------------------------------------------------------ */
document.addEventListener('DOMContentLoaded', init);

async function init() {
  bindAuthUI();
  bindPanelUI();
  bindModals();
  bindSettings();
  bindSecurity();

  let authState = { setupRequired: false, authenticated: false };
  try {
    authState = await api('/api/auth/state');
  } catch {
    authMessage('Cannot reach the server. Refresh to retry.', true);
  }

  if (authState.capabilities) state.caps = authState.capabilities;

  const codeField = $('#setupCodeField');
  if (codeField) codeField.hidden = !authState.setupCodeRequired;

  if (authState.authenticated) {
    state.token = 'session';
    showPanel();
  } else if (authState.setupRequired) {
    showAuth('setup');
    if (authState.setupLocked) authMessage('Remote setup is locked. On your host, set an environment variable SETUP_CODE (any long random text), redeploy, then reload this page.', true);
  } else {
    showAuth('login');
  }
}

/* ------------------------------------------------------------
   AUTH
   ------------------------------------------------------------ */
function showAuth(mode = 'login') {
  $('#authView').hidden = false;
  $('#panelView').hidden = true;
  const isSetup = mode === 'setup';
  $('#loginForm').hidden = isSetup;
  $('#setupForm').hidden = !isSetup;
  $('#authChip').textContent = isSetup ? 'First-run setup' : 'Secure sign-in';
  $('#authTitle').textContent = isSetup ? 'Create your admin' : 'Welcome back';
  $('#authSub').textContent = isSetup
    ? 'Set the credentials only you will know. Choose carefully — this is the only account.'
    : 'Sign in to manage the site.';
}

function showPanel() {
  $('#authView').hidden = true;
  $('#panelView').hidden = false;
  document.body.classList.remove('side-open');
  loadAll();
}

function authMessage(msg, isError) {
  const target = $('#setupForm').hidden ? $('#authMsg') : $('#setupMsg');
  if (!target) return;
  target.textContent = msg || '';
  target.classList.toggle('ok', !isError && Boolean(msg));
}

function signOutLocal() {
  state.token = '';
}

function bindAuthUI() {
  $$('[data-pw-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = btn.parentElement.querySelector('input');
      if (!input) return;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.textContent = show ? 'Hide' : 'Show';
      btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    });
  });

  const meter = (input, bar, hint) => {
    input.addEventListener('input', () => {
      const v = input.value;
      let score = 0;
      if (v.length >= 10) score++;
      if (v.length >= 14) score++;
      if (/[A-Z]/.test(v) && /[a-z]/.test(v)) score++;
      if (/\d/.test(v)) score++;
      if (/[^A-Za-z0-9]/.test(v)) score++;
      const pct = Math.min(100, (score / 5) * 100);
      bar.style.width = pct + '%';
      bar.style.background = pct < 40 ? 'var(--orange)' : pct < 80 ? '#f5b93a' : 'var(--lime)';
      if (hint) {
        hint.textContent = v.length === 0
          ? 'Any characters you like — just 10 or more.'
          : v.length < 10 ? `Too short — ${10 - v.length} more character${10 - v.length === 1 ? '' : 's'} needed.`
          : pct < 40 ? 'Works, but longer is safer.'
          : pct < 80 ? 'Good password.'
          : 'Strong password ✓';
      }
    });
  };
  const setupPw = $('#setupForm input[name="password"]');
  if (setupPw) meter(setupPw, $('#pwBar'), $('#pwHint'));
  const credPw = $('#credForm input[name="newPassword"]');
  if (credPw) meter(credPw, $('#pwBar2'), null);

  $('#setupForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const password = String(fd.get('password') || '');
    const confirm = String(fd.get('confirm') || '');
    if (password !== confirm) return authMessage('Passwords do not match.', true);
    const btn = $('#setupBtn');
    btn.disabled = true;
    authMessage('');
    try {
      const data = await api('/api/auth/setup', {
        method: 'POST',
        body: { username: String(fd.get('username') || ''), password, setupCode: String(fd.get('setupCode') || '') },
      });
      state.token = 'session';
      state.username = data.username;
      e.target.reset();
      showPanel();
      toast('Admin account created. Welcome aboard.');
    } catch (err) {
      authMessage(err.message, true);
    } finally {
      btn.disabled = false;
    }
  });

  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const btn = $('#loginBtn');
    btn.disabled = true;
    authMessage('');
    try {
      const data = await api('/api/auth/login', {
        method: 'POST',
        body: { username: String(fd.get('username') || ''), password: String(fd.get('password') || '') },
      });
      state.token = 'session';
      state.username = data.username;
      e.target.reset();
      showPanel();
      toast('Signed in.');
    } catch (err) {
      authMessage(err.message, true);
      const input = e.target.querySelector('input[name="password"]');
      if (input) { input.value = ''; input.focus(); }
    } finally {
      btn.disabled = false;
    }
  });
}

/* ------------------------------------------------------------
   PANEL navigation
   ------------------------------------------------------------ */
const PAGE_META = {
  overview: ['Overview', 'Dashboard / Overview'],
  videos: ['Videos', 'Content / Videos'],
  photos: ['Photos', 'Content / Photos'],
  messages: ['Inbox', 'Inbox / Messages'],
  settings: ['Site settings', 'Settings / Site'],
  security: ['Security', 'Settings / Security'],
};

function goTo(page) {
  state.page = page;
  $$('.page').forEach((p) => { p.hidden = p.dataset.page !== page; });
  $$('.side-link').forEach((b) => b.classList.toggle('active', b.dataset.nav === page));
  const [title, crumb] = PAGE_META[page] || PAGE_META.overview;
  $('#wsTitle').textContent = title;
  $('#crumb').textContent = crumb;
  const quick = $('#quickAddVideo');
  quick.style.display = page === 'videos' ? '' : 'none';
  document.body.classList.remove('side-open');
  $('#sidebar').scrollTop = 0;
}

function bindPanelUI() {
  $$('.side-link').forEach((btn) => btn.addEventListener('click', () => {
    goTo(btn.dataset.nav);
    if (btn.dataset.nav === 'messages') loadMessages();
  }));

  $('.quick-grid')?.addEventListener('click', (e) => {
    const q = e.target.closest('[data-quick]');
    if (!q) return;
    const target = q.dataset.quick;
    goTo(target === 'settings' ? 'settings' : target);
    if (target === 'video') openVideoModal();
    if (target === 'photos') $('#photoInput')?.click();
    if (target === 'messages') loadMessages();
  });

  $('#quickAddVideo').addEventListener('click', () => openVideoModal());
  $('#addVideoBtn').addEventListener('click', () => openVideoModal());
  $$('[data-add-video]').forEach((b) => b.addEventListener('click', () => openVideoModal()));

  $('#refreshBtn').addEventListener('click', async () => {
    await loadAll();
    toast('Refreshed.');
  });

  $('#logoutBtn').addEventListener('click', doLogout);
  $('#logoutBtn2').addEventListener('click', doLogout);
  $('#mobileMenuBtn').addEventListener('click', () => document.body.classList.toggle('side-open'));
  document.addEventListener('click', (e) => {
    if (document.body.classList.contains('side-open') && !e.target.closest('.sidebar') && !e.target.closest('#mobileMenuBtn')) {
      document.body.classList.remove('side-open');
    }
  });
}

async function doLogout() {
  try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* already gone */ }
  signOutLocal();
  showAuth('login');
  toast('Signed out.');
}

async function loadAll() {
  try {
    const [overview, videos, photos, messages, site] = await Promise.all([
      api('/api/admin/overview'),
      api('/api/admin/videos'),
      api('/api/admin/photos'),
      api('/api/admin/messages'),
      api('/api/site'),
    ]);

    state.username = overview.username;
    if (overview.capabilities) state.caps = overview.capabilities;
    state.videos = videos.videos;
    state.photos = photos.photos;
    state.messages = messages.messages;
    state.settings = site.settings;

    $('#whoName').textContent = overview.username;
    $('#whoAvatar').textContent = (overview.username || 'A').slice(0, 1).toUpperCase();
    $('#badgeVideos').textContent = overview.counts.videos;
    $('#badgePhotos').textContent = overview.counts.photos;
    const unread = overview.counts.unread;
    const ub = $('#badgeUnread');
    ub.hidden = unread === 0;
    ub.textContent = unread;

    $('#statVideos').textContent = overview.counts.videos;
    $('#statPhotos').textContent = overview.counts.photos;
    $('#statUnread').textContent = overview.counts.unread;
    $('#statMessages').textContent = `${overview.counts.messages} in inbox`;
    $('#statFeatured').textContent = `Showreel: ${overview.featured}`;
    $('#statStorage').textContent = formatBytes(overview.storage);
    renderActivity(overview.activity);

    renderVideos();
    renderPhotos();
    renderMessages();
    fillSettingsForm();
    fillSecurityMeta();
  } catch (err) {
    if (err.status !== 401) toast(err.message, true);
  }
}

function renderActivity(items) {
  const list = $('#activityList');
  list.innerHTML = '';
  if (!items.length) {
    list.appendChild(el('li', '', 'No activity yet.'));
    return;
  }
  for (const item of items) {
    const li = el('li');
    li.appendChild(el('span', 'dot'));
    li.appendChild(el('span', '', item.action));
    const when = el('time', '', timeAgo(item.at));
    li.appendChild(when);
    list.appendChild(li);
  }
}

/* ------------------------------------------------------------
   VIDEOS
   ------------------------------------------------------------ */
function renderVideos() {
  const grid = $('#videoAdminGrid');
  const empty = $('#videosEmpty');
  $('#videosSub').textContent = `${state.videos.length} video${state.videos.length === 1 ? '' : 's'} · ordered as they appear on the site`;
  grid.innerHTML = '';
  empty.hidden = state.videos.length > 0;

  const cats = Array.from(new Set(state.videos.map((v) => v.category))).filter(Boolean);
  const dl = $('#categoryList');
  dl.innerHTML = '';
  cats.forEach((c) => dl.appendChild(el('option', '', c)));

  state.videos.forEach((v, i) => grid.appendChild(buildVideoCard(v, i)));
}

function buildVideoCard(v, i) {
  const card = el('article', 'vcard' + (v.featured ? ' is-featured' : ''));
  const thumb = el('div', 'vthumb');
  if (v.poster) {
    const img = el('img');
    img.src = v.poster;
    img.alt = '';
    img.loading = 'lazy';
    thumb.appendChild(img);
  } else {
    thumb.appendChild(el('div', 'vnoimg', '▶'));
  }

  const badges = el('div', 'vbadges');
  if (v.featured) badges.appendChild(el('span', 'vbadge lime', '★ Showreel'));
  const provider = v.source.kind === 'embed' ? v.source.provider : 'file';
  badges.appendChild(el('span', 'vbadge' + (provider !== 'file' ? ' provider' : ''), provider === 'file' ? 'Upload' : provider));
  thumb.appendChild(badges);

  const body = el('div', 'vbody');
  body.appendChild(el('p', 'vtitle', v.title));
  body.appendChild(el('p', 'vmeta', [v.category, v.year, v.client].filter(Boolean).join(' · ') || '—'));

  const actions = el('div', 'vactions');
  const mk = (label, cls, handler, title) => {
    const b = el('button', 'vact ' + (cls || ''), label);
    b.type = 'button';
    if (title) b.title = title;
    b.addEventListener('click', handler);
    return b;
  };
  actions.appendChild(mk(v.featured ? '★ Featured' : '☆ Feature', 'star' + (v.featured ? ' on' : ''), async () => {
    try {
      await api(`/api/admin/videos/${v.id}/feature`, { method: 'POST' });
      toast(`“${v.title}” is now the showreel.`);
      await reloadVideos();
    } catch (err) { toast(err.message, true); }
  }, 'Use as the hero showreel'))

  actions.appendChild(mk('Edit', '', () => openVideoModal(v)));
  actions.appendChild(mk('Replace file', '', () => {
    state.replacing.videoId = v.id;
    $('#replaceVideoInput').click();
  }));
  actions.appendChild(mk('Front pic', '', () => {
    state.replacing.posterId = v.id;
    $('#replacePosterInput').click();
  }));
  if (v.poster) actions.appendChild(mk('Remove front pic', 'del', () => {
    confirmDialog(`Remove the front picture (poster) from “${v.title}”? The video itself stays.`, 'Remove front pic', async () => {
      await api(`/api/admin/videos/${v.id}/poster`, { method: 'DELETE' });
      toast('Front pic removed.');
      await reloadVideos();
    });
  }));
  actions.appendChild(mk('Delete', 'del', () => {
    confirmDialog(`Delete “${v.title}”? The video and its poster will be removed permanently.`, 'Delete video', async () => {
      await api(`/api/admin/videos/${v.id}`, { method: 'DELETE' });
      toast('Video deleted.');
      await reloadVideos();
    });
  }));

  const order = el('div', 'vorder');
  order.appendChild(mk('↑', 'arrow', () => moveVideo(v.id, -1), 'Move up'));
  order.appendChild(mk('↓', 'arrow', () => moveVideo(v.id, 1), 'Move down'));
  actions.appendChild(order);

  card.appendChild(thumb);
  card.appendChild(body);
  card.appendChild(actions);
  return card;
}

async function moveVideo(id, dir) {
  const ids = state.videos.map((v) => v.id);
  const i = ids.indexOf(id);
  const j = i + dir;
  if (i === -1 || j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  try {
    await api('/api/admin/videos/reorder', { method: 'POST', body: { ids } });
    await reloadVideos();
  } catch (err) { toast(err.message, true); }
}

async function reloadVideos() {
  const [videos, overview] = await Promise.all([api('/api/admin/videos'), api('/api/admin/overview')]);
  state.videos = videos.videos;
  $('#badgeVideos').textContent = overview.counts.videos;
  $('#statVideos').textContent = overview.counts.videos;
  $('#statFeatured').textContent = `Showreel: ${overview.featured}`;
  renderActivity(overview.activity);
  renderVideos();
}

/* ---- video modal ---- */
function openVideoModal(video) {
  const editing = Boolean(video);
  state.editingVideoId = editing ? video.id : null;
  state.pendingVideoFile = null;
  state.pendingPosterFile = null;
  state.posterCleared = false;
  revokePreviews();

  $('#videoForm').reset();
  $('#videoMsg').textContent = '';
  $('#uploadProgress').hidden = true;
  $('#vmKicker').textContent = editing ? 'Editing' : 'New upload';
  $('#vmTitle').textContent = editing ? 'Edit video' : 'Add a video';
  $('#videoSaveBtn').textContent = editing ? 'Save changes' : 'Save video';
  $('#editReplaceNote').hidden = !editing;

  const uploadTab = $('.src-tab[data-src="upload"]');
  const canUpload = state.caps.videoUpload !== false;
  if (uploadTab) {
    uploadTab.hidden = !canUpload;
    uploadTab.style.display = canUpload ? '' : 'none';
  }
  const cloudNote = $('#cloudUploadNote');
  if (cloudNote) cloudNote.hidden = canUpload;
  setSourceTab(!canUpload || (editing && video.source.kind === 'embed') ? 'url' : 'upload', true);

  $('#videoTitle').value = editing ? video.title : '';
  $('#videoCategory').value = editing ? video.category : '';
  $('#videoYear').value = editing ? video.year : '';
  $('#videoClient').value = editing ? video.client : '';
  $('#videoDesc').value = editing ? video.description : '';
  $('#videoUrl').value = editing && video.source.kind === 'embed' ? video.source.url : '';

  const drop = $('#videoDrop');
  const label = $('#videoFileLabel');
  const preview = $('#videoPreview');
  preview.hidden = true;
  preview.removeAttribute('src');
  label.innerHTML = editing ? 'Choose a replacement file or <u>browse</u>' : 'Drop a video file or <u>browse</u>';
  drop.classList.remove('drag');

  renderPosterPreview(editing ? video.poster : '');
  openModal('videoModal');
  setTimeout(() => $('#videoTitle').focus(), 80);
}

function setSourceTab(tab, silent) {
  $$('.src-tab').forEach((b) => {
    const on = b.dataset.src === tab;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', String(on));
  });
  $$('[data-srcpanel]').forEach((p) => { p.hidden = p.dataset.srcpanel !== tab; });
  if (!silent) $('#videoMsg').textContent = '';
}

function renderPosterPreview(src) {
  const box = $('#posterPreview');
  box.innerHTML = '';
  if (src) {
    const img = el('img');
    img.src = src;
    img.alt = 'Poster preview';
    box.appendChild(img);
  } else {
    box.innerHTML = '<span>16:9<br />front pic</span>';
  }
}

function revokePreviews() {
  if (state.posterObjectUrl) URL.revokeObjectURL(state.posterObjectUrl);
  if (state.previewObjectUrl) URL.revokeObjectURL(state.previewObjectUrl);
  state.posterObjectUrl = null;
  state.previewObjectUrl = null;
}

function bindVideoModal() {
  $$('.src-tab').forEach((b) => b.addEventListener('click', () => setSourceTab(b.dataset.src)));

  const drop = $('#videoDrop');
  const fileInput = $('#videoFileInput');
  const preview = $('#videoPreview');
  const label = $('#videoFileLabel');

  drop.addEventListener('click', (e) => {
    if (e.target.closest('video')) return;
    fileInput.click();
  });
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('drag'); }));
  drop.addEventListener('drop', (e) => {
    const f = e.dataTransfer?.files?.[0];
    if (f) acceptVideoFile(f);
  });
  fileInput.addEventListener('change', () => {
    if (fileInput.files[0]) acceptVideoFile(fileInput.files[0]);
    fileInput.value = '';
  });

  function acceptVideoFile(file) {
    if (!/^video\/(mp4|webm|quicktime)$/.test(file.type)) {
      $('#videoMsg').textContent = 'Use an MP4, WebM or MOV file.';
      return;
    }
    if (file.size > 320 * 1024 * 1024) {
      $('#videoMsg').textContent = 'That file is over 300 MB. Compress it or paste a link instead.';
      return;
    }
    state.pendingVideoFile = file;
    label.textContent = `${file.name} · ${formatBytes(file.size)}`;
    if (state.previewObjectUrl) URL.revokeObjectURL(state.previewObjectUrl);
    state.previewObjectUrl = URL.createObjectURL(file);
    preview.src = state.previewObjectUrl;
    preview.hidden = false;
    $('#videoMsg').textContent = '';
  }

  $('#posterInput').addEventListener('change', (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    if (!/^image\/(jpeg|png|webp|gif|avif)$/.test(f.type)) { $('#videoMsg').textContent = 'Poster must be a JPG, PNG, WebP, GIF or AVIF.'; return; }
    state.pendingPosterFile = f;
    state.posterCleared = false;
    if (state.posterObjectUrl) URL.revokeObjectURL(state.posterObjectUrl);
    state.posterObjectUrl = URL.createObjectURL(f);
    renderPosterPreview(state.posterObjectUrl);
  });

  $('#posterClear').addEventListener('click', () => {
    state.pendingPosterFile = null;
    state.posterCleared = Boolean(state.editingVideoId);
    if (state.posterObjectUrl) URL.revokeObjectURL(state.posterObjectUrl);
    state.posterObjectUrl = null;
    renderPosterPreview('');
    if (state.editingVideoId) {
      $('#videoMsg').textContent = 'Front pic marked for removal — click “Save changes” below to finish.';
      toast('Click “Save changes” to finish removing the front pic.');
    } else {
      toast('Front pic cleared.');
    }
  });

  $('#videoForm').addEventListener('submit', saveVideo);
}

async function saveVideo(e) {
  e.preventDefault();
  const msg = $('#videoMsg');
  const btn = $('#videoSaveBtn');
  const editingId = state.editingVideoId;
  const activeTab = $('.src-tab.active')?.dataset.src || 'upload';

  const title = $('#videoTitle').value.trim();
  const url = $('#videoUrl').value.trim();
  if (!title) { msg.textContent = 'Give the video a title.'; return; }
  if (state.caps.videoUpload === false && activeTab === 'upload') {
    msg.textContent = 'File uploads are unavailable on this host — paste a link instead.';
    return;
  }
  if (!editingId && activeTab === 'upload' && !state.pendingVideoFile) {
    msg.textContent = 'Choose a video file, or switch to “Paste a link”.';
    return;
  }
  if (activeTab === 'url' && !url) { msg.textContent = 'Paste the video URL.'; return; }

  btn.disabled = true;
  msg.textContent = '';

  try {
    const fields = {
      title,
      category: $('#videoCategory').value.trim(),
      year: $('#videoYear').value.trim(),
      client: $('#videoClient').value.trim(),
      description: $('#videoDesc').value.trim(),
    };

    let videoId = editingId;

    if (!editingId) {
      $('#uploadProgress').hidden = false;
      let data;
      if (activeTab === 'upload') {
        const videoUploadUrl = await apiUploadChunked(state.pendingVideoFile, 'video', (pct) => {
          $('#upBar').style.width = pct + '%';
          $('#upText').textContent = pct < 100 ? `Uploading… ${pct}%` : 'Processing…';
        });
        data = await api('/api/admin/videos', { method: 'POST', body: { ...fields, sourceType: 'upload', videoUploadUrl } });
      } else {
        data = await api('/api/admin/videos', { method: 'POST', body: { ...fields, sourceType: 'url', url } });
      }
      videoId = data.video.id;
    } else {
      await api(`/api/admin/videos/${editingId}`, { method: 'PUT', body: { ...fields, ...(activeTab === 'url' && url ? { url } : {}) } });
      if (state.pendingVideoFile) {
        $('#uploadProgress').hidden = false;
        const uploadUrl = await apiUploadChunked(state.pendingVideoFile, 'video', (pct) => {
          $('#upBar').style.width = pct + '%';
          $('#upText').textContent = pct < 100 ? `Uploading replacement… ${pct}%` : 'Processing…';
        });
        await api(`/api/admin/videos/${editingId}/video-attach`, { method: 'POST', body: { uploadUrl } });
      }
    }

    if (state.pendingPosterFile && videoId) {
      await uploadPosterFor(videoId, state.pendingPosterFile);
    } else if (editingId && state.posterCleared) {
      await api(`/api/admin/videos/${editingId}/poster`, { method: 'DELETE' });
    }
    state.posterCleared = false;

    closeModal('videoModal');
    revokePreviews();
    await reloadVideos();
    toast(editingId ? 'Video updated.' : 'Video added.');
  } catch (err) {
    msg.textContent = err.message;
  } finally {
    btn.disabled = false;
    $('#uploadProgress').hidden = true;
    $('#upBar').style.width = '0%';
  }
}

/* replace inputs */
function bindReplaceInputs() {
  $('#replaceVideoInput').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    const id = state.replacing.videoId;
    if (!f || !id) return;
    if (!/^video\/(mp4|webm|quicktime)$/.test(f.type)) return toast('Use an MP4, WebM or MOV file.', true);
    if (f.size > 320 * 1024 * 1024) return toast('That file is over 300 MB.', true);
    const v = state.videos.find((x) => x.id === id);
    try {
      toast(`Uploading replacement for “${v ? v.title : 'video'}”…`);
      const uploadUrl = await apiUploadChunked(f, 'video');
      await api(`/api/admin/videos/${id}/video-attach`, { method: 'POST', body: { uploadUrl } });
      await reloadVideos();
      toast('Video file replaced.');
    } catch (err) { toast(err.message, true); }
  });

  $('#replacePosterInput').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    const id = state.replacing.posterId;
    if (!f || !id) return;
    if (!/^image\//.test(f.type)) return toast('Choose an image file.', true);
    try {
      await uploadPosterFor(id, f);
      await reloadVideos();
      toast('Poster replaced.');
    } catch (err) { toast(err.message, true); }
  });

  $('#replacePhotoInput').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    const id = state.replacing.photoId;
    if (!f || !id) return;
    if (!/^image\//.test(f.type)) return toast('Choose an image file.', true);
    try {
      const fd = new FormData();
      fd.append('file', f);
      await apiUpload(`/api/admin/photos/${id}/replace`, fd);
      await reloadPhotos();
      toast('Photo replaced.');
    } catch (err) { toast(err.message, true); }
  });
}

/* ------------------------------------------------------------
   PHOTOS
   ------------------------------------------------------------ */
function renderPhotos() {
  const grid = $('#photoAdminGrid');
  const empty = $('#photosEmpty');
  $('#photosSub').textContent = `${state.photos.length} photo${state.photos.length === 1 ? '' : 's'} · drag cards to reorder`;
  grid.innerHTML = '';
  empty.hidden = state.photos.length > 0;

  state.photos.forEach((p, i) => {
    const card = el('article', 'pcard');
    card.draggable = true;
    card.dataset.id = p.id;

    const imgWrap = el('div', 'pimg');
    const img = el('img');
    img.src = p.src;
    img.alt = p.title || '';
    img.loading = 'lazy';
    imgWrap.appendChild(img);
    imgWrap.appendChild(el('span', 'pindex', String(i + 1)));

    const body = el('div', 'pbody');
    body.appendChild(el('p', 'pcap', p.title || 'Untitled'));

    const actions = el('div', 'pactions');
    const capBtn = el('button', 'pact', 'Caption');
    capBtn.type = 'button';
    capBtn.addEventListener('click', () => openCaptionModal(p));
    const repBtn = el('button', 'pact', 'Replace');
    repBtn.type = 'button';
    repBtn.addEventListener('click', () => { state.replacing.photoId = p.id; $('#replacePhotoInput').click(); });
    const delBtn = el('button', 'pact del', 'Delete');
    delBtn.type = 'button';
    delBtn.addEventListener('click', () => {
      confirmDialog('Delete this photo? It will disappear from the site immediately.', 'Delete photo', async () => {
        await api(`/api/admin/photos/${p.id}`, { method: 'DELETE' });
        toast('Photo deleted.');
        await reloadPhotos();
      });
    });
    actions.appendChild(capBtn);
    actions.appendChild(repBtn);
    actions.appendChild(delBtn);

    card.appendChild(imgWrap);
    card.appendChild(body);
    card.appendChild(actions);

    card.addEventListener('dragstart', () => { state.dragPhotoId = p.id; card.classList.add('dragging'); });
    card.addEventListener('dragend', () => card.classList.remove('dragging'));
    card.addEventListener('dragover', (e) => { e.preventDefault(); card.classList.add('drop-target'); });
    card.addEventListener('dragleave', () => card.classList.remove('drop-target'));
    card.addEventListener('drop', async (e) => {
      e.preventDefault();
      card.classList.remove('drop-target');
      const fromId = state.dragPhotoId;
      const toId = p.id;
      if (!fromId || fromId === toId) return;
      const ids = state.photos.map((x) => x.id);
      const from = ids.indexOf(fromId);
      const to = ids.indexOf(toId);
      ids.splice(to, 0, ids.splice(from, 1)[0]);
      try {
        await api('/api/admin/photos/reorder', { method: 'POST', body: { ids } });
        await reloadPhotos();
      } catch (err) { toast(err.message, true); }
    });

    grid.appendChild(card);
  });
}

async function reloadPhotos() {
  const [photos, overview] = await Promise.all([api('/api/admin/photos'), api('/api/admin/overview')]);
  state.photos = photos.photos;
  $('#badgePhotos').textContent = overview.counts.photos;
  $('#statPhotos').textContent = overview.counts.photos;
  $('#statStorage').textContent = formatBytes(overview.storage);
  renderActivity(overview.activity);
  renderPhotos();
}

function bindPhotoUpload() {
  const zone = $('#photoDrop');
  const input = $('#photoInput');

  $('#addPhotosBtn').addEventListener('click', () => input.click());
  $('#photoBrowse').addEventListener('click', (e) => { e.stopPropagation(); input.click(); });

  ['dragenter', 'dragover'].forEach((ev) => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach((ev) => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.remove('drag'); }));
  zone.addEventListener('drop', (e) => {
    const files = Array.from(e.dataTransfer?.files || []);
    if (files.length) uploadPhotos(files);
  });
  zone.addEventListener('click', (e) => { if (!e.target.closest('.dz-browse')) input.click(); });
  input.addEventListener('change', () => {
    const files = Array.from(input.files || []);
    input.value = '';
    if (files.length) uploadPhotos(files);
  });
}

async function uploadPhotos(files) {
  const images = files.filter((f) => /^image\/(jpeg|png|webp|gif|avif)$/.test(f.type));
  if (!images.length) return toast('Only images are allowed (JPG, PNG, WebP, GIF, AVIF).', true);
  if (images.length > 20) return toast('Upload up to 20 photos at a time.', true);
  const maxBytes = state.caps.maxPhotoBytes || 15 * 1024 * 1024;
  const maxMb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
  const tooBig = images.find((f) => f.size > maxBytes);
  if (tooBig) return toast(`“${tooBig.name}” is over ${maxMb} MB — compress it first.`, true);

  const fd = new FormData();
  images.forEach((f) => fd.append('photos', f));
  try {
    toast(`Uploading ${images.length} photo${images.length === 1 ? '' : 's'}…`);
    await apiUpload('/api/admin/photos', fd);
    await reloadPhotos();
    toast(`${images.length} photo${images.length === 1 ? '' : 's'} added.`);
  } catch (err) {
    toast(err.message, true);
  }
}

/* ---- caption modal ---- */
function openCaptionModal(photo) {
  state.editingPhotoId = photo.id;
  $('#captionInput').value = photo.title || '';
  $('#captionMsg').textContent = '';
  openModal('captionModal');
  setTimeout(() => $('#captionInput').select(), 80);
}

function bindCaptionModal() {
  $('#captionForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = $('#captionInput').value.trim();
    if (!title) { $('#captionMsg').textContent = 'Caption cannot be empty.'; return; }
    try {
      await api(`/api/admin/photos/${state.editingPhotoId}`, { method: 'PUT', body: { title } });
      closeModal('captionModal');
      await reloadPhotos();
      toast('Caption saved.');
    } catch (err) {
      $('#captionMsg').textContent = err.message;
    }
  });
}

/* ------------------------------------------------------------
   MESSAGES
   ------------------------------------------------------------ */
function renderMessages() {
  const list = $('#msgList');
  const empty = $('#messagesEmpty');
  const unread = state.messages.filter((m) => !m.read).length;
  $('#messagesSub').textContent = `${state.messages.length} total · ${unread} unread`;
  list.innerHTML = '';
  empty.hidden = state.messages.length > 0;
  list.hidden = state.messages.length === 0;

  if (!state.messages.length) return;

  state.messages.forEach((m) => {
    const btn = el('button', 'msg-item' + (m.read ? '' : ' unread') + (m.id === state.activeMessageId ? ' active' : ''));
    btn.type = 'button';
    const top = el('div', 'mi-top');
    top.appendChild(el('span', 'mi-name', m.name));
    top.appendChild(el('span', 'mi-date', timeAgo(m.createdAt)));
    btn.appendChild(top);
    btn.appendChild(el('span', 'mi-subject', m.subject || 'Project inquiry'));
    btn.appendChild(el('span', 'mi-preview', m.message));
    btn.addEventListener('click', () => openMessage(m.id));
    list.appendChild(btn);
  });
}

async function loadMessages() {
  try {
    const data = await api('/api/admin/messages');
    state.messages = data.messages;
    renderMessages();
    refreshUnreadBadge();
  } catch (err) {
    if (err.status !== 401) toast(err.message, true);
  }
}

function refreshUnreadBadge() {
  const unread = state.messages.filter((m) => !m.read).length;
  const ub = $('#badgeUnread');
  ub.hidden = unread === 0;
  ub.textContent = unread;
  $('#statUnread').textContent = unread;
  $('#statMessages').textContent = `${state.messages.length} in inbox`;
  $('#messagesSub').textContent = `${state.messages.length} total · ${unread} unread`;
}

async function openMessage(id) {
  const msg = state.messages.find((m) => m.id === id);
  if (!msg) return;
  state.activeMessageId = id;

  if (!msg.read) {
    try {
      await api(`/api/admin/messages/${id}`, { method: 'PATCH', body: { read: true } });
      msg.read = true;
      refreshUnreadBadge();
    } catch (err) { toast(err.message, true); }
  }
  renderMessages();

  const detail = $('#msgDetail');
  detail.innerHTML = '';
  const head = el('div', 'md-head');
  const left = el('div');
  left.appendChild(el('p', 'md-subject', msg.subject || 'Project inquiry'));
  const from = el('p', 'md-from');
  from.appendChild(document.createTextNode(`${msg.name} · `));
  const mail = el('a', '', msg.email);
  mail.href = `mailto:${encodeURIComponent(msg.email)}?subject=${encodeURIComponent('Re: ' + (msg.subject || 'Your project'))}`;
  from.appendChild(mail);
  left.appendChild(from);
  const right = el('div');
  right.style.textAlign = 'right';
  right.appendChild(el('p', 'md-date', new Date(msg.createdAt).toLocaleString()));
  right.appendChild(el('span', 'md-badge', msg.read ? 'Read' : 'Unread'));
  head.appendChild(left);
  head.appendChild(right);

  const body = el('div', 'md-body', msg.message);

  const actions = el('div', 'md-actions');
  const reply = el('a', 'abtn abtn-primary', 'Reply by email ↗');
  reply.href = `mailto:${encodeURIComponent(msg.email)}?subject=${encodeURIComponent('Re: ' + (msg.subject || 'Your project'))}&body=${encodeURIComponent(`Hi ${msg.name.split(' ')[0]},\n\nThanks for reaching out —\n\n`)}`;
  const toggle = el('button', 'abtn abtn-ghost', msg.read ? 'Mark unread' : 'Mark read');
  toggle.type = 'button';
  toggle.addEventListener('click', async () => {
    try {
      await api(`/api/admin/messages/${id}`, { method: 'PATCH', body: { read: !msg.read } });
      msg.read = !msg.read;
      refreshUnreadBadge();
      openMessage(id);
    } catch (err) { toast(err.message, true); }
  });
  const del = el('button', 'abtn abtn-ghost', 'Delete');
  del.type = 'button';
  del.addEventListener('click', () => {
    confirmDialog('Delete this message permanently?', 'Delete message', async () => {
      await api(`/api/admin/messages/${id}`, { method: 'DELETE' });
      state.messages = state.messages.filter((m) => m.id !== id);
      state.activeMessageId = null;
      renderMessages();
      refreshUnreadBadge();
      detail.innerHTML = '<div class="msg-empty"><p class="ep-ico">✉</p><h3>Select a brief</h3><p>Pick a message on the left to read it here.</p></div>';
      toast('Message deleted.');
    });
  });
  actions.appendChild(reply);
  actions.appendChild(toggle);
  actions.appendChild(del);

  detail.appendChild(head);
  detail.appendChild(body);
  detail.appendChild(actions);
}

/* ------------------------------------------------------------
   SETTINGS
   ------------------------------------------------------------ */
function fillSettingsForm() {
  const f = $('#settingsForm');
  if (!f || !state.settings) return;
  for (const [k, v] of Object.entries(state.settings)) {
    const input = f.elements.namedItem(k);
    if (input && typeof v === 'string') input.value = v;
  }
  $('#settingsNote').textContent = '';
}

function bindSettings() {
  $('#settingsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const btn = $('#saveSettingsBtn');
    const note = $('#settingsNote');
    const payload = {};
    ['brand', 'tagline', 'heroTitle', 'heroSub', 'about', 'email', 'whatsapp', 'location', 'availability', 'instagram', 'youtube', 'vimeo']
      .forEach((k) => { if (f.elements.namedItem(k)) payload[k] = f.elements.namedItem(k).value; });
    btn.disabled = true;
    note.textContent = '';
    try {
      const data = await api('/api/admin/settings', { method: 'PUT', body: payload });
      state.settings = data.settings;
      note.textContent = 'Saved ✓ live on the site';
      toast('Site settings saved — live now.');
      setTimeout(() => { note.textContent = ''; }, 4000);
    } catch (err) {
      toast(err.message, true);
    } finally {
      btn.disabled = false;
    }
  });

  $('#resetSettingsBtn').addEventListener('click', () => {
    fillSettingsForm();
    toast('Changes discarded.');
  });
}

/* ------------------------------------------------------------
   SECURITY
   ------------------------------------------------------------ */
function fillSecurityMeta() {
  $('#secPwChanged').textContent = state.settings ? 'Bcrypt · cost 12' : '—';
  $('#secSince').textContent = state.username || '—';
}

function bindSecurity() {
  $('#credForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const msg = $('#credMsg');
    const payload = {
      currentPassword: f.elements.namedItem('currentPassword').value,
      username: f.elements.namedItem('username').value.trim(),
      newPassword: f.elements.namedItem('newPassword').value,
    };
    const confirmPw = f.elements.namedItem('confirm').value;
    msg.textContent = '';
    msg.classList.remove('ok');

    if (payload.newPassword && payload.newPassword !== confirmPw) {
      msg.textContent = 'New passwords do not match.';
      return;
    }
    try {
      const data = await api('/api/auth/credentials', { method: 'POST', body: payload });
      state.token = 'session';
      state.username = data.username;
      $('#whoName').textContent = data.username;
      $('#whoAvatar').textContent = data.username.slice(0, 1).toUpperCase();
      f.reset();
      $('#pwBar2').style.width = '0%';
      msg.textContent = 'Credentials updated. Other sessions were signed out.';
      msg.classList.add('ok');
      toast('Credentials updated.');
    } catch (err) {
      msg.textContent = err.message;
    }
  });
}

/* ------------------------------------------------------------
   MODAL bindings
   ------------------------------------------------------------ */
function bindModals() {
  bindVideoModal();
  bindCaptionModal();
  bindPhotoUpload();
  bindReplaceInputs();

  $$('[data-close-modal]').forEach((b) => b.addEventListener('click', () => {
    closeModal(b.closest('.modal').id);
  }));

  $$('[data-confirm-cancel]').forEach((b) => b.addEventListener('click', () => closeModal('confirmModal')));
  $('#confirmYes').addEventListener('click', async () => {
    const action = state.confirmAction;
    state.confirmAction = null;
    closeModal('confirmModal');
    if (!action) return;
    try {
      await action();
    } catch (err) {
      toast(err.message, true);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const open = $$('.modal.open').pop();
    if (open) closeModal(open.id);
    else if (document.body.classList.contains('side-open')) document.body.classList.remove('side-open');
  });
}

/* ------------------------------------------------------------
   utils
   ------------------------------------------------------------ */
function formatBytes(bytes) {
  if (!bytes || bytes < 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, i);
  return `${val >= 100 || i === 0 ? Math.round(val) : val.toFixed(1)} ${units[i]}`;
}

function timeAgo(iso) {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const secs = Math.max(0, Math.floor((Date.now() - then) / 1000));
  if (secs < 60) return 'just now';
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}
