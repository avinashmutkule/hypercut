'use strict';

/* ============================================================
   HYPERCUT — public site
   ============================================================ */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};
const pad2 = (n) => String(n).padStart(2, '0');

let SITE = { settings: {}, videos: [], photos: [], featuredId: null };
let currentVideos = [];
let activeFilter = 'all';
let currentMessage = '';
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ------------------------------------------------------------
   Boot
   ------------------------------------------------------------ */
document.addEventListener('DOMContentLoaded', init);

async function init() {
  bindNav();
  bindScroll();
  bindContact();
  bindLightbox();
  setupCursor();
  observeStaticReveals();

  try {
    const res = await fetch('/api/site', { cache: 'no-store', headers: { 'Bypass-Tunnel-Reminder': 'true', 'tunnl-skip-browser-warning': 'true' } });
    if (!res.ok) throw new Error('bad response');
    SITE = await res.json();
  } catch {
    toast('Could not load latest content.', true);
  }

  applySettings();
  currentVideos = SITE.videos.slice();
  renderHero();
  renderWork();
  renderPhotos();
  renderTicker();
  renderMarquee();
  animateStats();
  revealWorkCards();
  observeStaticReveals();
  bindActiveNav();

  requestAnimationFrame(() => document.body.classList.add('loaded'));
  hideIntro();
  setTimeout(hideIntro, 1600);
}

function hideIntro() {
  const intro = $('#intro');
  if (!intro || intro.classList.contains('done')) return;
  document.body.classList.add('loaded');
  intro.classList.add('done');
  setTimeout(() => intro.remove(), 800);
}

/* ------------------------------------------------------------
   Settings
   ------------------------------------------------------------ */
function applySettings() {
  const s = SITE.settings || {};
  $$('[data-brand]').forEach((n) => (n.textContent = s.brand || 'HYPERCUT'));
  $$('[data-tagline]').forEach((n) => (n.textContent = s.tagline || 'Video editor & colorist'));
  // Optional details: show them only when the owner has filled them in (nothing fake is ever shown).
  const showIf = (n, value) => {
    const box = n.closest('.contact-block, .contact-badge, .eyebrow') || n;
    box.hidden = !value;
  };
  $$('[data-location]').forEach((n) => { n.textContent = s.location || ''; showIf(n, s.location); });
  $$('[data-availability]').forEach((n) => { n.textContent = s.availability || ''; showIf(n, s.availability); });

  const sub = $('[data-hero-sub]');
  if (sub) sub.textContent = s.heroSub || '';

  const about = $('[data-about]');
  if (about) about.textContent = s.about || '';

  // There are several email / WhatsApp spots on the page (menu, contact section) — update ALL of them.
  $$('[data-email]').forEach((n) => {
    n.textContent = s.email || '';
    if (n.tagName === 'A') {
      if (s.email) n.href = 'mailto:' + s.email; else n.removeAttribute('href');
    }
    showIf(n, s.email);
  });

  $$('[data-whatsapp]').forEach((n) => {
    n.textContent = s.whatsapp || '';
    if (n.tagName === 'A') {
      if (s.whatsapp) {
        n.href = 'https://wa.me/' + s.whatsapp.replace(/[^\d]/g, '');
        n.target = '_blank';
        n.rel = 'noopener';
      } else {
        n.removeAttribute('href');
      }
    }
    showIf(n, s.whatsapp);
  });

  renderSocials();

  document.title = `${s.brand || 'HYPERCUT'} — ${s.tagline || 'Video editor'}`;
  const meta = $('meta[name="description"]');
  if (meta && s.heroSub) meta.content = s.heroSub;

  const year = $('#year');
  if (year) year.textContent = new Date().getFullYear();
}

function renderSocials() {
  const s = SITE.settings || {};
  const networks = [
    ['Instagram', s.instagram],
    ['YouTube', s.youtube],
    ['Vimeo', s.vimeo],
  ].filter(([, url]) => url && url !== '#' && /^https?:\/\//.test(url));

  $$('[data-socials]').forEach((wrap) => {
    wrap.innerHTML = '';
    if (!networks.length) {
      wrap.style.display = 'none';
      return;
    }
    wrap.style.display = '';
    for (const [label, url] of networks) {
      const a = el('a', '', label);
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      wrap.appendChild(a);
    }
  });
}

/* ------------------------------------------------------------
   Hero
   ------------------------------------------------------------ */
function renderHero() {
  const featured = SITE.videos.find((v) => v.id === SITE.featuredId) || SITE.videos[0] || null;
  const video = $('#heroVideo');
  const fallback = $('#heroFallback');
  const playBtn = $('#heroPlay');

  renderHeroTitle((SITE.settings && SITE.settings.heroTitle) || 'CUTS THAT HIT DIFFERENT.');

  if (featured && featured.source && featured.source.kind === 'file' && video) {
    video.src = featured.source.url;
    if (featured.poster) video.poster = featured.poster;
    video.load();
    const playPromise = video.play();
    if (playPromise && playPromise.catch) playPromise.catch(() => { /* autoplay blocked — fallback stays visible */ });
    if (fallback) fallback.style.opacity = featured.poster ? '0.4' : '1';
  } else if (video) {
    video.removeAttribute('src');
    if (featured && featured.poster && fallback) {
      fallback.style.backgroundImage = `linear-gradient(180deg, rgba(11,11,13,.25), rgba(11,11,13,.55)), url("${featured.poster}")`;
      fallback.style.backgroundSize = 'cover';
      fallback.style.backgroundPosition = 'center';
    }
  }

  if (playBtn) {
    playBtn.style.display = featured ? '' : 'none';
    playBtn.onclick = () => {
      if (!featured) return;
      openVideoLightbox([featured], 0);
    };
  }
}

function renderHeroTitle(text) {
  const box = $('#heroTitle');
  if (!box) return;
  const words = String(text).trim().replace(/\s+/g, ' ').split(' ');
  const lines = words.length > 1 ? [words.slice(0, Math.ceil(words.length / 2)), words.slice(Math.ceil(words.length / 2))] : [words];
  box.setAttribute('aria-label', words.join(' '));
  box.innerHTML = '';

  lines.forEach((lineWords, li) => {
    const line = el('span', 'line');
    const inner = el('span', 'line-inner');
    lineWords.forEach((w, wi) => {
      const isAccent = li === lines.length - 1 && (lines.length > 1 ? wi === 0 : wi === lineWords.length - 1);
      if (isAccent) {
        inner.appendChild(el('em', '', w));
      } else {
        inner.appendChild(document.createTextNode(w));
      }
      if (wi < lineWords.length - 1) inner.appendChild(document.createTextNode(' '));
    });
    line.appendChild(inner);
    box.appendChild(line);
  });
}

/* ------------------------------------------------------------
   Ticker + marquee
   ------------------------------------------------------------ */
function renderTicker() {
  const track = $('#heroTicker');
  if (!track) return;
  const items = ['Music videos', 'Brand films', 'Reels & social', 'Wedding films', 'Colour grading', 'Motion design', 'Sound design'];
  track.innerHTML = '';
  for (let rep = 0; rep < 2; rep++) {
    items.forEach((t) => {
      track.appendChild(el('span', '', t));
      const star = el('i', '', '✦');
      track.appendChild(star);
    });
  }
}

function renderMarquee() {
  const track = $('#marqueeTrack');
  if (!track) return;
  const items = ['Music videos', 'Brand films', 'Reels', 'Weddings', 'Short films', 'Colour'];
  track.innerHTML = '';
  for (let rep = 0; rep < 2; rep++) {
    items.forEach((t, i) => {
      const span = el('span');
      const b = el('b', '', t);
      if (i % 2 === 0) span.appendChild(b);
      else span.textContent = t;
      const star = el('span', '', ' ✦ ');
      track.appendChild(span);
      track.appendChild(star);
    });
  }
}

/* ------------------------------------------------------------
   Work grid
   ------------------------------------------------------------ */
function categories() {
  return Array.from(new Set(SITE.videos.map((v) => v.category).filter(Boolean)));
}

function renderFilters() {
  const wrap = $('#filters');
  if (!wrap) return;
  wrap.innerHTML = '';
  const cats = categories();
  if (cats.length < 2) {
    wrap.style.display = 'none';
    return;
  }
  wrap.style.display = '';
  const entries = [['all', 'All work', SITE.videos.length], ...cats.map((c) => [c, c, SITE.videos.filter((v) => v.category === c).length])];
  for (const [key, label, count] of entries) {
    const btn = el('button', 'filter-btn' + (activeFilter === key ? ' active' : ''));
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', String(activeFilter === key));
    btn.appendChild(document.createTextNode(label));
    const sup = el('sup', '', String(count));
    btn.appendChild(sup);
    btn.addEventListener('click', () => {
      activeFilter = key;
      currentVideos = key === 'all' ? SITE.videos.slice() : SITE.videos.filter((v) => v.category === key);
      renderFilters();
      renderWork();
    });
    wrap.appendChild(btn);
  }
}

function renderWork() {
  const grid = $('#workGrid');
  const empty = $('#workEmpty');
  if (!grid) return;
  renderFilters();
  grid.innerHTML = '';
  if (empty) empty.hidden = currentVideos.length > 0;

  currentVideos.forEach((v, i) => {
    grid.appendChild(buildWorkCard(v, i));
  });
  revealWorkCards();
}

function buildWorkCard(video, index) {
  const card = el('article', 'work-card' + (video.featured ? ' is-featured' : ''));
  card.dataset.id = video.id;

  const media = el('button', 'card-media');
  media.type = 'button';
  media.setAttribute('aria-label', `Play ${video.title}`);

  if (video.poster) {
    const img = el('img', 'card-poster');
    img.src = video.poster;
    img.alt = `${video.title} — poster`;
    img.loading = 'lazy';
    media.appendChild(img);
  } else {
    const ph = el('span', 'card-placeholder', video.title);
    media.appendChild(ph);
  }

  if (video.source && video.source.kind === 'file') {
    const preview = el('video', 'card-preview');
    preview.muted = true;
    preview.loop = true;
    preview.playsInline = true;
    preview.preload = 'none';
    preview.setAttribute('muted', '');
    preview.setAttribute('playsinline', '');
    preview.src = video.source.url;
    media.appendChild(preview);

    media.addEventListener('mouseenter', () => {
      const p = preview.play();
      if (p && p.then) p.then(() => preview.classList.add('playing')).catch(() => {});
    });
    media.addEventListener('mouseleave', () => {
      preview.pause();
      preview.classList.remove('playing');
    });
  }

  const tag = el('span', 'card-tag', video.category || 'Film');
  media.appendChild(tag);
  if (video.featured) media.appendChild(el('span', 'card-featured-flag', 'Showreel'));
  const yr = el('span', 'card-year', video.year || '');
  media.appendChild(yr);
  const play = el('span', 'card-play');
  play.setAttribute('aria-hidden', 'true');
  media.appendChild(play);

  media.addEventListener('click', () => {
    const idx = currentVideos.findIndex((v) => v.id === video.id);
    openVideoLightbox(currentVideos, Math.max(0, idx));
  });

  const meta = el('div', 'card-meta');
  meta.appendChild(el('h3', 'card-title', video.title));
  meta.appendChild(el('p', 'card-client', video.client || (video.year ? '' : '')));
  card.appendChild(media);
  card.appendChild(meta);
  card.style.transitionDelay = `${Math.min(index, 8) * 55}ms`;
  return card;
}

function revealWorkCards() {
  const cards = $$('.work-card');
  if (!cards.length) return;
  requestAnimationFrame(() => {
    cards.forEach((c) => c.classList.add('in'));
  });
}

/* ------------------------------------------------------------
   Photos
   ------------------------------------------------------------ */
function renderPhotos() {
  const grid = $('#photoGrid');
  const empty = $('#photoEmpty');
  if (!grid) return;
  grid.innerHTML = '';
  if (empty) empty.hidden = SITE.photos.length > 0;

  SITE.photos.forEach((photo, i) => {
    const fig = el('figure', 'photo-item');
    fig.style.transitionDelay = `${Math.min(i, 10) * 45}ms`;
    const btn = el('button');
    btn.type = 'button';
    btn.setAttribute('aria-label', `Open photo: ${photo.title || 'still'}`);
    const img = el('img');
    img.src = photo.src;
    img.alt = photo.title || 'Behind the scenes still';
    img.loading = 'lazy';
    const overlay = el('span', 'photo-overlay');
    overlay.appendChild(el('span', 'photo-cap', photo.title || ''));
    btn.appendChild(img);
    btn.appendChild(overlay);
    btn.addEventListener('click', () => openPhotoLightbox(i));
    fig.appendChild(btn);
    grid.appendChild(fig);
  });
  setTimeout(() => $$('.photo-item').forEach((p) => p.classList.add('in')), 60);
}

/* ------------------------------------------------------------
   Stats
   ------------------------------------------------------------ */
function animateStats() {
  const stats = $('#stats');
  if (!stats || stats.dataset.done) return;
  const io = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting || stats.dataset.done) return;
      stats.dataset.done = '1';
      $$('.stat-num', stats).forEach((node) => {
        const target = Number(node.dataset.count || 0);
        const suffix = node.dataset.suffix || '';
        const start = performance.now();
        const dur = reduceMotion ? 1 : 1500;
        const tick = (now) => {
          const t = Math.min(1, (now - start) / dur);
          const eased = 1 - Math.pow(1 - t, 3);
          node.textContent = Math.round(target * eased) + (t === 1 ? suffix : '');
          if (t < 1) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      io.disconnect();
    });
  }, { threshold: 0.35 });
  io.observe(stats);
}

/* ------------------------------------------------------------
   Contact form
   ------------------------------------------------------------ */
function bindContact() {
  const form = $('#contactForm');
  if (!form) return;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const status = $('#formStatus');
    const btn = $('#contactSubmit');
    const fd = new FormData(form);
    const payload = Object.fromEntries(fd.entries());

    status.classList.remove('error');
    status.textContent = '';
    btn.disabled = true;

    try {
      const res = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch', 'Bypass-Tunnel-Reminder': 'true', 'tunnl-skip-browser-warning': 'true' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not send your message.');
      status.textContent = "Brief received — I'll get back to you within 24 hours.";
      form.reset();
      toast('Message sent. Talk soon!');
    } catch (err) {
      status.textContent = err.message;
      status.classList.add('error');
    } finally {
      btn.disabled = false;
    }
  });
}

/* ------------------------------------------------------------
   Navigation + scroll chrome
   ------------------------------------------------------------ */
function bindNav() {
  const toggle = $('#navToggle');
  toggle?.addEventListener('click', () => {
    const open = document.body.classList.toggle('menu-open');
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    $('#mobileMenu')?.setAttribute('aria-hidden', String(!open));
    document.body.classList.toggle('no-scroll', open);
  });

  $$('#mobileMenu a, .main-nav a, .footer-nav a, .header-cta').forEach((a) => {
    a.addEventListener('click', () => closeMenu());
  });
}

function closeMenu() {
  if (!document.body.classList.contains('menu-open')) return;
  document.body.classList.remove('menu-open');
  document.body.classList.remove('no-scroll');
  const toggle = $('#navToggle');
  toggle?.setAttribute('aria-expanded', 'false');
  $('#mobileMenu')?.setAttribute('aria-hidden', 'true');
}

function bindScroll() {
  const header = $('#header');
  const bar = $('#scrollBar');
  const heroMedia = $('.hero-media');
  let ticking = false;

  const update = () => {
    const y = window.scrollY;
    const max = document.documentElement.scrollHeight - window.innerHeight;
    header?.classList.toggle('scrolled', y > 40);
    if (bar) bar.style.width = `${max > 0 ? (y / max) * 100 : 0}%`;
    if (heroMedia && !reduceMotion && y < window.innerHeight * 1.2) {
      heroMedia.style.transform = `translate3d(0, ${y * 0.16}px, 0)`;
    }
    ticking = false;
  };

  window.addEventListener('scroll', () => {
    if (!ticking) {
      ticking = true;
      requestAnimationFrame(update);
    }
  }, { passive: true });
  update();
}

function bindActiveNav() {
  const links = $$('.main-nav .nav-link');
  const sections = links
    .map((l) => document.querySelector(l.getAttribute('href')))
    .filter(Boolean);
  if (!sections.length) return;
  const io = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      links.forEach((l) => l.classList.toggle('active', l.getAttribute('href') === '#' + entry.target.id));
    });
  }, { rootMargin: '-38% 0px -55% 0px' });
  sections.forEach((s) => io.observe(s));
}

function observeStaticReveals() {
  const nodes = $$('.reveal:not(.in)');
  if (!nodes.length) return;
  if (!('IntersectionObserver' in window)) {
    nodes.forEach((n) => n.classList.add('in'));
    return;
  }
  const io = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('in');
        io.unobserve(entry.target);
      }
    });
  }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
  nodes.forEach((n) => io.observe(n));
}

/* ------------------------------------------------------------
   Lightbox
   ------------------------------------------------------------ */
let LB = { type: null, list: [], index: 0, lastFocus: null };

function bindLightbox() {
  $('#lbClose')?.addEventListener('click', closeLightbox);
  $('.lb-backdrop')?.addEventListener('click', closeLightbox);
  $('#lbPrev')?.addEventListener('click', () => stepLightbox(-1));
  $('#lbNext')?.addEventListener('click', () => stepLightbox(1));

  document.addEventListener('keydown', (e) => {
    if (!$('#lightbox')?.classList.contains('open')) return;
    if (e.key === 'Escape') closeLightbox();
    if (e.key === 'ArrowRight') stepLightbox(1);
    if (e.key === 'ArrowLeft') stepLightbox(-1);
  });
}

function openVideoLightbox(list, index) {
  LB = { type: 'video', list, index, lastFocus: document.activeElement };
  renderLightbox();
  $('#lightbox')?.classList.add('open');
  $('#lightbox')?.setAttribute('aria-hidden', 'false');
  document.body.classList.add('no-scroll');
  $('#lbClose')?.focus({ preventScroll: true });
}

function openPhotoLightbox(index) {
  LB = { type: 'photo', list: SITE.photos, index, lastFocus: document.activeElement };
  renderLightbox();
  $('#lightbox')?.classList.add('open');
  $('#lightbox')?.setAttribute('aria-hidden', 'false');
  document.body.classList.add('no-scroll');
  $('#lbClose')?.focus({ preventScroll: true });
}

function renderLightbox() {
  const stage = $('#lbStage');
  const counter = $('#lbCounter');
  const kicker = $('#lbKicker');
  const title = $('#lbTitle');
  const desc = $('#lbDesc');
  if (!stage) return;

  stage.innerHTML = '';
  const item = LB.list[LB.index];
  if (!item) return;

  if (LB.type === 'video') {
    if (item.source.kind === 'embed') {
      const iframe = el('iframe');
      iframe.src = embedUrl(item.source);
      iframe.allow = 'autoplay; fullscreen; picture-in-picture; encrypted-media';
      iframe.allowFullscreen = true;
      iframe.title = item.title;
      stage.appendChild(iframe);
    } else {
      const video = el('video');
      video.src = item.source.url;
      video.controls = true;
      video.autoplay = true;
      video.playsInline = true;
      if (item.poster) video.poster = item.poster;
      stage.appendChild(video);
      const p = video.play();
      if (p && p.catch) p.catch(() => {});
    }
    kicker.textContent = [item.category, item.year].filter(Boolean).join(' · ');
    title.textContent = item.title;
    desc.textContent = [item.client ? `Client: ${item.client}` : '', item.description].filter(Boolean).join(' — ');
  } else {
    const img = el('img');
    img.src = item.src;
    img.alt = item.title || 'Still';
    stage.appendChild(img);
    kicker.textContent = 'Off the timeline';
    title.textContent = item.title || 'Still';
    desc.textContent = '';
  }

  counter.textContent = `${pad2(LB.index + 1)} / ${pad2(LB.list.length)}`;
  const multiple = LB.list.length > 1;
  $('#lbPrev').style.visibility = multiple ? 'visible' : 'hidden';
  $('#lbNext').style.visibility = multiple ? 'visible' : 'hidden';
}

function stepLightbox(dir) {
  if (!LB.list.length) return;
  LB.index = (LB.index + dir + LB.list.length) % LB.list.length;
  renderLightbox();
}

function closeLightbox() {
  const lb = $('#lightbox');
  if (!lb?.classList.contains('open')) return;
  lb.classList.remove('open');
  lb.setAttribute('aria-hidden', 'true');
  const stage = $('#lbStage');
  if (stage) stage.innerHTML = '';
  if (!document.body.classList.contains('menu-open')) document.body.classList.remove('no-scroll');
  if (LB.lastFocus && typeof LB.lastFocus.focus === 'function') LB.lastFocus.focus({ preventScroll: true });
}

function embedUrl(source) {
  const raw = source.url;
  try {
    const u = new URL(raw);
    const host = u.hostname.replace(/^www\./, '');
    if (source.provider === 'youtube') {
      let id = '';
      if (host === 'youtu.be') id = u.pathname.slice(1);
      else if (u.pathname.startsWith('/shorts/')) id = u.pathname.split('/')[2];
      else if (u.pathname.startsWith('/embed/')) id = u.pathname.split('/')[2];
      else id = u.searchParams.get('v') || '';
      id = id.replace(/[^a-zA-Z0-9_-]/g, '');
      return `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&modestbranding=1&playsinline=1`;
    }
    if (source.provider === 'vimeo') {
      const parts = u.pathname.split('/').filter(Boolean);
      const id = (parts[parts.length - 1] || '').replace(/[^0-9]/g, '');
      return `https://player.vimeo.com/video/${id}?autoplay=1&dnt=1`;
    }
  } catch { /* noop */ }
  return raw;
}

/* ------------------------------------------------------------
   Cursor
   ------------------------------------------------------------ */
function setupCursor() {
  const cursor = $('#cursor');
  const label = $('#cursorLabel');
  if (!cursor || reduceMotion) return;
  if (!window.matchMedia('(pointer: fine)').matches) return;

  document.body.classList.add('has-cursor');
  let x = window.innerWidth / 2;
  let y = window.innerHeight / 2;
  let tx = x;
  let ty = y;
  let shown = false;

  window.addEventListener('mousemove', (e) => {
    tx = e.clientX;
    ty = e.clientY;
    if (!shown) { shown = true; cursor.style.opacity = '1'; }
  }, { passive: true });

  const loop = () => {
    x += (tx - x) * 0.18;
    y += (ty - y) * 0.18;
    cursor.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);

  document.addEventListener('pointerover', (e) => {
    const media = e.target.closest('.card-media, .photo-item button');
    const link = e.target.closest('a, button, .filter-btn');
    cursor.classList.toggle('is-media', Boolean(media));
    cursor.classList.toggle('is-link', !media && Boolean(link));
    if (label) label.textContent = media ? (media.classList.contains('card-media') ? 'Play' : 'View') : '';
  });

  document.addEventListener('mouseleave', () => {
    cursor.style.opacity = '0';
  });
  document.addEventListener('mouseenter', () => {
    cursor.style.opacity = '1';
  });
}

/* ------------------------------------------------------------
   Toast
   ------------------------------------------------------------ */
let toastTimer;
function toast(msg, isError = false) {
  const node = $('#toast');
  if (!node) return;
  node.textContent = msg;
  node.classList.toggle('error', isError);
  node.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove('show'), 3800);
}
