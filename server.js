'use strict';

/**
 * HYPERCUT — portfolio + admin server
 * Zero external DB: JSON file store (or Upstash Redis on Vercel).
 * Security: bcrypt passwords, HttpOnly SameSite=Strict session cookie, atomic login
 * throttling, setup-code protected first run, origin checks, magic-byte upload
 * verification, strict CSP.
 */

const express = require('express');
const helmet = require('helmet');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const store = require('./lib/store');

const ROOT = __dirname;
const PUBLIC_DIR = store.PUBLIC_DIR;
const UPLOAD_DIR = store.UPLOAD_DIR;
const PORT = process.env.PORT || 3000;
const CLOUD = store.CLOUD; // true on Vercel
const SETUP_CODE = (process.env.SETUP_CODE || '').trim();

if (!CLOUD) {
  for (const d of [UPLOAD_DIR, store.DATA_DIR]) fs.mkdirSync(d, { recursive: true });
}

/* What this host can do — the admin UI adapts to it. */
const CAPS = {
  videoUpload: !CLOUD,           // serverless functions cap request bodies at 4.5 MB
  photoUpload: true,
  maxPhotoBytes: CLOUD ? 4 * 1024 * 1024 : 15 * 1024 * 1024,
};

/* ------------------------------------------------------------------ */
/* Tiny JSON database                                                  */
/* ------------------------------------------------------------------ */

const rid = (p) => `${p}_${crypto.randomBytes(5).toString('hex')}`;
const nowISO = () => new Date().toISOString();
const MAX_MESSAGES = 300; // newest 300 inquiries are kept
const str = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function demoSeed() {
  const t = Date.now();
  return {
    admin: null, // created on first visit via /admin (setup screen)
    settings: {
      brand: 'HYPERCUT',
      tagline: 'Video editor & colorist',
      heroTitle: 'CUTS THAT HIT DIFFERENT.',
      heroSub:
        'Video editor & colorist crafting music videos, brand films and social content that people actually finish watching. Sharp pacing, rich color, zero dull frames.',
      about:
        "I'm the editor behind HYPERCUT — a Bucharest-based video editor and colorist working with artists, brands and studios worldwide. I live in the gap between story and rhythm: finding the cut that makes a scene land, then grading it until it feels like a memory. Music videos, brand films, weddings, reels — if it moves, I can make it hit harder.",
      email: 'hello@hypercut.studio',
      whatsapp: '+40 700 000 000',
      location: 'Bucharest, RO — working worldwide',
      availability: 'Booking Nov – Dec 2026',
      instagram: 'https://instagram.com/',
      youtube: 'https://youtube.com/',
      vimeo: 'https://vimeo.com/',
    },
    videos: [
      {
        id: 'vid_midnight01', title: 'MIDNIGHT BLOOM', category: 'Music Video', year: '2026',
        client: 'Nova Records', description: 'Neon-drenched comeback single — cut to the bassline, graded for the 3AM crowd.',
        source: { kind: 'file', provider: 'upload', url: '/media/reel-01.mp4' },
        poster: '/media/poster-01.svg', featured: true, order: 1, createdAt: new Date(t - 86400000 * 12).toISOString(),
      },
      {
        id: 'vid_chromeheart', title: 'CHROME HEART', category: 'Brand Film', year: '2025',
        client: 'Atelier K', description: '60-second manifesto for a jewellery house. Macro textures, patient cuts, silky grade.',
        source: { kind: 'file', provider: 'upload', url: '/media/reel-02.mp4' },
        poster: '/media/poster-02.svg', featured: false, order: 2, createdAt: new Date(t - 86400000 * 30).toISOString(),
      },
      {
        id: 'vid_summerrewind', title: 'SUMMER REWIND', category: 'Reels / Social', year: '2026',
        client: 'Sole Studio', description: 'Fast-turnaround social campaign — 9:16 cuts with beat-synced transitions.',
        source: { kind: 'file', provider: 'upload', url: '/media/reel-03.mp4' },
        poster: '/media/poster-03.svg', featured: false, order: 3, createdAt: new Date(t - 86400000 * 6).toISOString(),
      },
      {
        id: 'vid_pourdecision', title: 'POUR DECISION', category: 'Commercial', year: '2025',
        client: 'Estate Coffee', description: 'Product spot built around one continuous pour. Sound design heavy, colour warm.',
        source: { kind: 'file', provider: 'upload', url: '/media/reel-04.mp4' },
        poster: '/media/poster-04.svg', featured: false, order: 4, createdAt: new Date(t - 86400000 * 45).toISOString(),
      },
      {
        id: 'vid_anamihai', title: 'ANA & MIHAI', category: 'Wedding', year: '2025',
        client: 'Private commission', description: 'A wedding film that plays like a trailer — vows intercut with the party.',
        source: { kind: 'file', provider: 'upload', url: '/media/reel-05.mp4' },
        poster: '/media/poster-05.svg', featured: false, order: 5, createdAt: new Date(t - 86400000 * 70).toISOString(),
      },
      {
        id: 'vid_nightshift', title: 'NIGHT SHIFT', category: 'Short Film', year: '2024',
        client: 'Independent', description: 'Festival short. Handheld energy, teal-and-sodium grade, 11 cuts in the last minute.',
        source: { kind: 'file', provider: 'upload', url: '/media/reel-06.mp4' },
        poster: '/media/poster-06.svg', featured: false, order: 6, createdAt: new Date(t - 86400000 * 120).toISOString(),
      },
    ],
    photos: [
      { id: 'ph_01', src: '/media/still-01.svg', title: 'Color session — DaVinci suite', order: 1, createdAt: nowISO() },
      { id: 'ph_02', src: '/media/still-02.svg', title: 'On set: rooftop golden hour', order: 2, createdAt: nowISO() },
      { id: 'ph_03', src: '/media/still-03.svg', title: 'BTS — camera prep', order: 3, createdAt: nowISO() },
      { id: 'ph_04', src: '/media/still-04.svg', title: 'Edit bay, 02:00 AM', order: 4, createdAt: nowISO() },
      { id: 'ph_05', src: '/media/still-05.svg', title: 'Location scouting, Bucharest', order: 5, createdAt: nowISO() },
      { id: 'ph_06', src: '/media/still-06.svg', title: 'Lens test — 50mm', order: 6, createdAt: nowISO() },
      { id: 'ph_07', src: '/media/still-07.svg', title: 'Wrap day — crew', order: 7, createdAt: nowISO() },
      { id: 'ph_08', src: '/media/still-08.svg', title: 'Grading still — Midnight Bloom', order: 8, createdAt: nowISO() },
    ],
    messages: [
      {
        id: 'msg_demo1', name: 'Mara Ionescu', email: 'mara@novarecords.ro', subject: 'Music video edit — inquiry',
        message: 'Hi! We loved the Midnight Bloom cut. We have a new single dropping in January and need an editor for the video — 3 days of footage, moody, performance-led. What does your calendar look like and what would you quote?',
        read: false, createdAt: new Date(t - 3600000 * 3).toISOString(),
      },
      {
        id: 'msg_demo2', name: 'Andrei Pop', email: 'andrei@pixelhouse.ro', subject: 'Wedding film availability',
        message: 'Hey! A friend of mine showed me the Ana & Mihai film and it was gorgeous. We are getting married in June and want something similar — cinematic but not cheesy. Are you free?',
        read: true, createdAt: new Date(t - 86400000 * 1.4).toISOString(),
      },
    ],
    sessions: [], // sha256(token) + expiry, so restarts don't sign the admin out
    activity: [
      { id: rid('act'), action: 'Workspace initialised with demo content', at: nowISO() },
    ],
  };
}

/**
 * First-run content. By default the site starts with demo videos/photos/messages so you can
 * see it working. Set EMPTY_SEED=1 for a CLEAN START (use this for a client's real site):
 * no demo content, neutral placeholder texts, ready for the owner to fill in.
 */
function seedDB() {
  const d = demoSeed();
  if (process.env.EMPTY_SEED !== '1') return d;
  d.settings = {
    brand: 'YOUR NAME',
    tagline: 'Video editor',
    heroTitle: 'YOUR STORY, EDITED WELL.',
    heroSub: 'Video editor crafting films, reels and brand content. Change this text from the admin panel.',
    about: 'Tell visitors about yourself and your work. You can edit this text any time in the admin panel under Site settings.',
    email: '', whatsapp: '', location: '', availability: '',
    instagram: '', youtube: '', vimeo: '',
  };
  d.videos = []; d.photos = []; d.messages = []; d.activity = [];
  return d;
}

let db = null;
let loadedAt = 0;
let localLoad = null;
let writeChain = Promise.resolve();
let lastWriteError = null;

function normalizeDB(d) {
  d.settings = Object.assign({}, seedDB().settings, d.settings || {});
  d.videos = Array.isArray(d.videos) ? d.videos : [];
  d.photos = Array.isArray(d.photos) ? d.photos : [];
  d.messages = Array.isArray(d.messages) ? d.messages : [];
  d.activity = Array.isArray(d.activity) ? d.activity : [];
  d.sessions = (Array.isArray(d.sessions) ? d.sessions : []).filter((x) => x && x.key && x.expires > Date.now());
  d.blobSizes = d.blobSizes && typeof d.blobSizes === 'object' ? d.blobSizes : {}; // cloud: url -> bytes
  return d;
}

/**
 * Load the database. NEVER falls back to demo data on an error: store.readDB()
 * returns null only when no database exists yet (true first run); every other
 * failure throws and the request gets a 503, leaving your data untouched.
 */
async function loadDB() {
  let loaded = await store.readDB();
  if (!loaded) {
    await store.createDBIfMissing(JSON.stringify(seedDB(), null, 2)); // no-op if someone else just created it
    loaded = await store.readDB();
    if (!loaded) throw new Error('Could not initialise the database.');
  }
  db = normalizeDB(loaded);
  loadedAt = Date.now();
  return db;
}

/** Local: load once. Cloud: re-read from Redis (instances don't share memory). */
function ensureDB({ fresh = false } = {}) {
  if (!CLOUD) {
    if (!localLoad) localLoad = loadDB().catch((e) => { localLoad = null; throw e; });
    return localLoad;
  }
  if (!fresh && db && Date.now() - loadedAt < 15000) return Promise.resolve(db);
  return loadDB();
}

/** Writes are queued and ordered; responses wait for them (see flush middleware). */
function saveDB() {
  if (!db) return;
  const snapshot = JSON.stringify(db, null, CLOUD ? 0 : 2);
  writeChain = writeChain
    .then(() => store.writeDB(snapshot))
    .then(() => { lastWriteError = null; }, (err) => { lastWriteError = err; console.error('Could not save database:', err.message); });
}
const flushWrites = () => writeChain.then(() => !lastWriteError);

function logActivity(action) {
  db.activity.unshift({ id: rid('act'), action, at: nowISO() });
  db.activity = db.activity.slice(0, 120);
  saveDB();
}

/* Serverless: one writer at a time per instance, always on a fresh copy. */
let lockHeld = false;
let lockChain = Promise.resolve();
async function acquireLock() {
  const prev = lockChain;
  let release;
  lockChain = new Promise((r) => { release = r; });
  await prev;
  lockHeld = true;
  return () => { lockHeld = false; release(); };
}

/* db is loaded lazily by the ensureDB() middleware below */

/* ------------------------------------------------------------------ */
/* Auth — HttpOnly cookie sessions (hashed at rest), bcrypt passwords    */
/* ------------------------------------------------------------------ */

const SESSION_IDLE_MS = 8 * 60 * 60 * 1000;      // signed out after 8h without use
const SESSION_MAX_MS = 7 * 24 * 60 * 60 * 1000;  // ...and never lives longer than 7 days
const COOKIE_NAME = 'hc_session';
const sha256 = (v) => crypto.createHash('sha256').update(v).digest('hex');

function readCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}

function createSession(username, req, res) {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  db.sessions.push({ key: sha256(token), username, created: now, expires: now + SESSION_IDLE_MS });
  db.sessions = db.sessions.filter((x) => x.expires > now).slice(-20);
  saveDB();
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,        // JavaScript can never read it (XSS can't steal it)
    sameSite: 'strict',    // never sent on cross-site requests (CSRF)
    secure: req.secure,    // HTTPS-only whenever the site is served over HTTPS
    path: '/',
    maxAge: SESSION_MAX_MS,
  });
}
function destroySession(key, res) {
  db.sessions = db.sessions.filter((x) => x.key !== key);
  saveDB();
  res.clearCookie(COOKIE_NAME, { path: '/' });
}
setInterval(() => {
  if (CLOUD || !db) return; // cloud copies are refreshed per request; never write a stale copy
  const t = Date.now();
  if (db.sessions.some((x) => x.expires <= t)) {
    db.sessions = db.sessions.filter((x) => x.expires > t);
    saveDB();
  }
}, 10 * 60 * 1000).unref();

function attachAdmin(req, _res, next) {
  req.admin = null;
  const token = readCookie(req, COOKIE_NAME);
  if (/^[a-f0-9]{64}$/.test(token)) {
    const key = sha256(token);
    const now = Date.now();
    const s = db.sessions.find((x) => x.key === key);
    const created = s ? (s.created || s.expires - SESSION_IDLE_MS) : 0;
    if (s && s.expires > now && created + SESSION_MAX_MS > now) {
      s.expires = now + SESSION_IDLE_MS; // rolling idle timeout (saved with the next write)
      req.admin = s.username;
      req.tokenKey = key;
    }
  }
  next();
}
function requireAuth(req, res, next) {
  if (req.admin) return next();
  return res.status(401).json({ error: 'Authentication required.' });
}

/* Rate limiting — counts the attempt BEFORE the slow password check, so a burst of
 * parallel requests can't all slip through. Counters live in Redis on Vercel. */
const MAX_FAILS = 5;
const WINDOW_MS = 15 * 60 * 1000;
async function attempt(key, max) {
  const { count, retryMs } = await store.hit(key, WINDOW_MS);
  return { blocked: count > max, left: Math.max(0, max - count), mins: Math.max(1, Math.ceil(retryMs / 60000)) };
}
const tooMany = (res, mins) => res.status(429).json({ error: `Too many attempts. Try again in ${mins} minute${mins === 1 ? '' : 's'}.` });

/* First-run setup protection: from your own computer (localhost) no code is needed.
 * From anywhere else the host must define SETUP_CODE, and you must enter it. */
const isLoopback = (ip) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
const setupCodeNeeded = (req) => Boolean(SETUP_CODE) || !isLoopback(req.ip);
const safeEqual = (a, b) => crypto.timingSafeEqual(Buffer.from(sha256(String(a)), 'hex'), Buffer.from(sha256(String(b)), 'hex'));

let dummyHashPromise = null; // used so unknown usernames cost the same time as real ones
const dummyHash = () => dummyHashPromise || (dummyHashPromise = bcrypt.hash('hypercut-dummy-password', 12));

/* ------------------------------------------------------------------ */
/* Uploads                                                             */
/* ------------------------------------------------------------------ */

const MIME_EXT = {
  'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp',
  'image/gif': '.gif', 'image/avif': '.avif',
  'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov',
};
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'];
const VIDEO_TYPES = ['video/mp4', 'video/webm', 'video/quicktime'];

const diskStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = MIME_EXT[file.mimetype];
    if (!ext) return cb(Object.assign(new Error('Unsupported file type.'), { status: 400 }));
    cb(null, crypto.randomUUID() + ext);
  },
});
const storage = CLOUD ? multer.memoryStorage() : diskStorage;
const upload = multer({
  storage,
  limits: { fileSize: CLOUD ? 4 * 1024 * 1024 : 320 * 1024 * 1024, files: 21 },
  fileFilter: (_req, file, cb) => {
    const ok = Boolean(MIME_EXT[file.mimetype]);
    if (!ok) return cb(Object.assign(new Error('Unsupported file type. Use images (JPG, PNG, WebP, GIF, AVIF) or video (MP4, WebM, MOV).'), { status: 400 }));
    cb(null, true);
  },
});

const unlinkQuiet = (p) => { try { if (p) fs.unlinkSync(p); } catch { /* ignore */ } };

/* Magic-byte check: the file's real contents must match the type it claims. */
function sniffMatches(mime, h) {
  if (!h || !h.length) return false;
  const bytes = (...b) => b.every((v, i) => h[i] === v);
  const text = (off, str) => h.length >= off + str.length && h.toString('latin1', off, off + str.length) === str;
  switch (mime) {
    case 'image/jpeg': return bytes(0xff, 0xd8, 0xff);
    case 'image/png': return bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    case 'image/gif': return text(0, 'GIF87a') || text(0, 'GIF89a');
    case 'image/webp': return text(0, 'RIFF') && text(8, 'WEBP');
    case 'image/avif': { const brands = h.toString('latin1', 8, 32); return text(4, 'ftyp') && (brands.includes('avif') || brands.includes('avis')); }
    case 'video/mp4':
    case 'video/quicktime': return text(4, 'ftyp');
    case 'video/webm': return bytes(0x1a, 0x45, 0xdf, 0xa3);
    default: return false;
  }
}
function readHead(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(32);
    const n = fs.readSync(fd, buf, 0, 32, 0);
    return buf.subarray(0, n);
  } catch { return null; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch { /* ignore */ } }
}
/** Express middleware, placed right after multer. */
function verifyUploads(req, res, next) {
  const files = [];
  if (req.file) files.push(req.file);
  if (Array.isArray(req.files)) files.push(...req.files);
  else if (req.files) files.push(...Object.values(req.files).flat());
  for (const f of files) {
    const isImage = f.mimetype.startsWith('image/');
    const maxBytes = isImage ? CAPS.maxPhotoBytes : KIND_LIMITS.video.max;
    if (f.size > maxBytes) {
      cleanupUploads(files);
      return res.status(413).json({ error: isImage
        ? `That image is too large (max ${Math.round(CAPS.maxPhotoBytes / 1048576)} MB).`
        : 'That video is too large (max 320 MB).' });
    }
    const head = f.buffer ? f.buffer.subarray(0, 32) : readHead(f.path);
    if (!sniffMatches(f.mimetype, head)) {
      cleanupUploads(files);
      return res.status(400).json({ error: 'One of the files is not a genuine image/video of the type it claims to be.' });
    }
  }
  next();
}
const uploadPath = (url) => (typeof url === 'string' && url.startsWith('/uploads/') ? path.join(UPLOAD_DIR, path.basename(url)) : null);

/** Turn a multer file into a permanent public URL (disk locally, Blob in the cloud). */
async function persistUpload(file) {
  if (!file) return '';
  if (!CLOUD) return '/uploads/' + file.filename;
  const ext = MIME_EXT[file.mimetype] || '';
  const url = await store.putFile(file.buffer, ext, file.mimetype);
  db.blobSizes[url] = file.size; // lets the dashboard show usage without calling Blob list()
  return url;
}

/** Remove a previously stored media file, whichever backend it lives on. */
function removeStored(url) {
  if (!url) return;
  if (CLOUD) { delete db.blobSizes[url]; store.removeFile(url).catch(() => {}); return; }
  unlinkQuiet(uploadPath(url));
}
function cleanupUploads(obj) {
  if (!obj) return;
  const arr = Array.isArray(obj) ? obj : Object.values(obj).flat();
  for (const f of arr) unlinkQuiet(f && f.path);
}

/* Chunked uploads -------------------------------------------------------
 * Some proxies/tunnels cap a single request (e.g. tunnelmole's nginx at
 * ~1 MB) or kill long requests (~10 s). The admin UI therefore uploads
 * large files in <=768 KB pieces; pieces are appended to a temp file in
 * data/chunks (never web-served), then renamed into uploads/ when whole.
 * Local-disk hosts only; on serverless the filesystem is ephemeral.
 */
const CHUNK_DIR = path.join(store.DATA_DIR, 'chunks');
const MAX_CHUNK_BYTES = 1024 * 1024;
const KIND_LIMITS = {
  video: { types: VIDEO_TYPES, max: 320 * 1024 * 1024 },
  image: { types: IMAGE_TYPES, max: 15 * 1024 * 1024 },
};
const chunkUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_CHUNK_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!MIME_EXT[file.mimetype]) return cb(Object.assign(new Error('Unsupported file type.'), { status: 400 }));
    cb(null, true);
  },
});
const validUploadId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{16,80}$/.test(v);
const chunkPathFor = (id) => path.join(CHUNK_DIR, `${id}.part`);
function chunkFileSize(id) {
  try { return fs.statSync(chunkPathFor(id)).size; } catch { return 0; }
}
/** Validate a /uploads/<file> URL produced by the chunk assembler. */
function localUploadUrl(v, kind) {
  if (typeof v !== 'string' || !/^\/uploads\/[A-Za-z0-9._-]+$/.test(v)) return null;
  if (v.includes('..')) return null;
  const ext = path.extname(v).toLowerCase();
  const mime = Object.keys(MIME_EXT).find((m) => MIME_EXT[m] === ext);
  if (!mime) return null;
  if (kind && !KIND_LIMITS[kind].types.includes(mime)) return null;
  const fp = uploadPath(v);
  if (!fp) return null;
  try {
    const st = fs.statSync(fp);
    if (!st.isFile() || st.size <= 0) return null;
    if (kind && st.size > KIND_LIMITS[kind].max) return null;
  } catch { return null; }
  return v;
}
function sweepChunks() {
  try {
    fs.mkdirSync(CHUNK_DIR, { recursive: true });
    const cutoff = Date.now() - 6 * 60 * 60 * 1000; // abandoned for 6h
    for (const name of fs.readdirSync(CHUNK_DIR)) {
      const fp = path.join(CHUNK_DIR, name);
      try { if (fs.statSync(fp).mtimeMs < cutoff) fs.unlinkSync(fp); } catch { /* ignore */ }
    }
  } catch { /* chunk dir is created lazily on first chunk too */ }
}
if (!CLOUD) {
  sweepChunks();
  setInterval(sweepChunks, 60 * 60 * 1000).unref();
}

function normalizeSource(url) {
  const raw = str(url, 500);
  if (!raw) return null;
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.replace(/^www\./, '').toLowerCase();
  if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be') {
    return { kind: 'embed', provider: 'youtube', url: raw };
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    return { kind: 'embed', provider: 'vimeo', url: raw };
  }
  if (/\.(mp4|webm|mov)$/i.test(u.pathname)) {
    return { kind: 'file', provider: 'direct', url: raw };
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Validation helpers                                                  */
/* ------------------------------------------------------------------ */

function validEmail(v) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v); }
function passwordProblem(password, username) {
  // A length floor, no forced character classes (longer is better than "clever").
  if (typeof password !== 'string' || password.length < 10) return 'Password needs at least 10 characters.';
  if (password.length > 128) return 'Password is too long (max 128).';
  if (/^(.)\1+$/.test(password)) return 'Please choose a less repetitive password.';
  if (username && password.toLowerCase() === String(username).toLowerCase()) return 'Password must not be the same as your username.';
  return null;
}
function usernameProblem(u) {
  // Any characters you like — spaces, accents, symbols. Just needs 2+ characters.
  if (!u || u.trim().length < 2) return 'Username needs at least 2 characters.';
  if (u.length > 32) return 'Username must be 32 characters or fewer.';
  return null;
}
// Usernames are never used as file paths — only compared — so we simply strip
// invisible control characters and normalise whitespace.
const cleanUsername = (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u001F\u007F]/g, '').replace(/\s+/g, ' ').trim().slice(0, 32) : '');
function safeSocial(v) {
  const val = str(v, 300);
  if (!val) return '';
  if (val === '#') return '#';
  try {
    const u = new URL(val);
    if (!/^https?:$/.test(u.protocol)) return null;
    return val;
  } catch { return null; }
}

/* ------------------------------------------------------------------ */
/* App                                                                 */
/* ------------------------------------------------------------------ */

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

/* Set ALLOW_EMBED=1 only if you deliberately want other sites/previews to frame yours. */
const ALLOW_EMBED = process.env.ALLOW_EMBED === '1';
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      'default-src': ["'self'"],
      'script-src': ["'self'"],
      'style-src': ["'self'"],
      'img-src': ["'self'", 'data:', 'blob:', 'https://*.public.blob.vercel-storage.com'],
      'media-src': ["'self'", 'blob:', 'https:'],
      'font-src': ["'self'"],
      'connect-src': ["'self'"],
      'frame-src': ['https://www.youtube-nocookie.com', 'https://www.youtube.com', 'https://player.vimeo.com'],
      'object-src': ["'none'"],
      'base-uri': ["'self'"],
      'form-action': ["'self'"],
      'frame-ancestors': ALLOW_EMBED ? null : ["'self'"],
    },
  },
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  frameguard: ALLOW_EMBED ? false : { action: 'sameorigin' },
}));
/* The admin panel and auth/admin APIs must never be framed (clickjacking protection). */
app.use((req, res, next) => {
  if (req.path === '/admin' || req.path === '/admin.html' || req.path.startsWith('/api/admin/') || req.path.startsWith('/api/auth/')) {
    res.setHeader('X-Frame-Options', 'DENY');
    const csp = res.getHeader('Content-Security-Policy');
    if (csp) res.setHeader('Content-Security-Policy', `${String(csp).replace(/frame-ancestors[^;]*;?\s*/i, '').replace(/;\s*$/, '')}; frame-ancestors 'none'`);
  }
  next();
});
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));

/* Health check answers without touching the database (cheap on serverless). */
app.get('/api/health', (_req, res) => res.json({ ok: true }));

/* Same-origin + fetch-header guard for all mutations (runs before any database work) */
app.use((req, res, next) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (origin) {
    try {
      const u = new URL(origin);
      if (u.host !== req.get('host')) return res.status(403).json({ error: 'Cross-origin request blocked.' });
    } catch { return res.status(403).json({ error: 'Cross-origin request blocked.' }); }
  }
  if (req.get('x-requested-with') !== 'fetch') {
    return res.status(403).json({ error: 'Missing request header.' });
  }
  next();
});
app.use((req, res, next) => {
  if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
  next();
});

/* Visitors without a session cookie may only POST to these three endpoints. Everything
 * else is rejected before it can cost a database read. */
const PUBLIC_POSTS = new Set(['/contact', '/auth/login', '/auth/setup']); // paths relative to /api
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (!PUBLIC_POSTS.has(req.path) && !readCookie(req, COOKIE_NAME)) return res.status(401).json({ error: 'Authentication required.' });
  next();
});

/* Responses to changes are held until the database write has really finished,
 * and report an error if it failed (serverless functions freeze after responding). */
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const send = res.json.bind(res);
  res.json = (body) => {
    flushWrites().then((ok) => {
      if (res.headersSent) return;
      if (!ok && res.statusCode < 400) { res.status(500); return send({ error: 'Your change could not be saved. Please try again.' }); }
      return send(body);
    });
    return res;
  };
  next();
});

/* Load the database before any API route runs. Local: once. Cloud: fresh per request. */
app.use('/api', async (req, res, next) => {
  try {
    const mutation = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    if (CLOUD && mutation) {
      const release = await acquireLock();
      let done = false;
      const rel = () => { if (!done) { done = true; release(); } };
      res.on('finish', rel);
      res.on('close', rel);
      setTimeout(rel, 60000).unref();
      try { await ensureDB({ fresh: true }); } catch (e) { rel(); throw e; }
    } else if (CLOUD) {
      if (lockHeld && db) { /* a write is in flight: use its copy */ }
      else await ensureDB({ fresh: Boolean(readCookie(req, COOKIE_NAME)) || req.path.startsWith('/auth') });
    } else {
      await ensureDB();
    }
    next();
  } catch (err) {
    console.error('DB init failed:', err.message);
    res.status(503).json({
      error: err.code === 'NOT_CONFIGURED'
        ? 'Storage is not configured on this deployment. Set the Redis + Blob environment variables.'
        : 'The database is temporarily unavailable. Nothing was changed — please try again in a moment.',
    });
  }
});
app.use('/api', attachAdmin);
/* Make rejected chunked-upload requests visible in server logs (status only,
 * no file names or tokens) so upload failures can be diagnosed. */
app.use('/api/admin/uploads', (req, res, next) => {
  res.on('finish', () => {
    if (res.statusCode >= 400) console.warn(`Chunk upload rejected: ${req.method} ${req.originalUrl} -> ${res.statusCode} (ip ${req.ip})`);
  });
  next();
});

/* ---------------- public API ---------------- */

app.get('/api/site', (_req, res) => {
  const videos = db.videos.slice().sort((a, b) => a.order - b.order);
  const photos = db.photos.slice().sort((a, b) => a.order - b.order);
  const featured = videos.find((v) => v.featured) || videos[0] || null;
  res.json({ settings: db.settings, videos, photos, featuredId: featured ? featured.id : null });
});

app.post('/api/contact', async (req, res) => {
  const a = await attempt(`contact:${req.ip}`, 4);
  if (a.blocked) return res.status(429).json({ error: 'Too many messages sent. Please try again later.' });
  if (str(req.body.website, 100)) return res.json({ ok: true }); // honeypot
  const name = str(req.body.name, 80);
  const email = str(req.body.email, 120);
  const subject = str(req.body.subject, 100) || 'Project inquiry';
  const message = str(req.body.message, 2500);
  if (name.length < 2) return res.status(400).json({ error: 'Please enter your name.' });
  if (!validEmail(email)) return res.status(400).json({ error: 'Please enter a valid email address.' });
  if (message.length < 10) return res.status(400).json({ error: 'Please add a few more details (min. 10 characters).' });
  db.messages.unshift({ id: rid('msg'), name, email, subject, message, read: false, createdAt: nowISO() });
  if (db.messages.length > MAX_MESSAGES) db.messages.length = MAX_MESSAGES; // inbox can't grow forever
  logActivity(`New inquiry from ${name}`);
  res.json({ ok: true });
});

/* ---------------- auth API ---------------- */

app.get('/api/auth/state', (req, res) => {
  const needCode = setupCodeNeeded(req);
  res.json({
    setupRequired: !db.admin,
    setupCodeRequired: !db.admin && needCode,
    setupLocked: !db.admin && needCode && !SETUP_CODE,
    authenticated: Boolean(req.admin),
    username: req.admin || null,
    capabilities: CAPS,
  });
});

app.post('/api/auth/setup', async (req, res) => {
  if (db.admin) return res.status(403).json({ error: 'Admin account already exists.' });
  const a = await attempt(`setup:${req.ip}`, 10);
  if (a.blocked) return tooMany(res, a.mins);
  if (setupCodeNeeded(req)) {
    if (!SETUP_CODE) {
      return res.status(403).json({ error: 'Remote setup is locked. On your host, set an environment variable SETUP_CODE (any long random text), redeploy, then enter that code here.' });
    }
    const given = typeof req.body.setupCode === 'string' ? req.body.setupCode.trim() : '';
    if (!safeEqual(given, SETUP_CODE)) return res.status(403).json({ error: 'Setup code is incorrect.' });
  }
  const username = cleanUsername(req.body.username);
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  const uProblem = usernameProblem(username);
  if (uProblem) return res.status(400).json({ error: uProblem });
  const pProblem = passwordProblem(password, username);
  if (pProblem) return res.status(400).json({ error: pProblem });
  const hash = await bcrypt.hash(password, 12);
  if (db.admin) return res.status(403).json({ error: 'Admin account already exists.' }); // re-check after the slow hash
  db.admin = { username, hash, createdAt: nowISO(), passwordChangedAt: nowISO() };
  db.sessions = [];
  createSession(username, req, res);
  logActivity('Admin account created');
  res.json({ ok: true, username });
});

app.post('/api/auth/login', async (req, res) => {
  if (!db.admin) return res.status(409).json({ error: 'No admin account yet. Create one first.' });
  const key = `login:${req.ip || 'unknown'}`;
  const a = await attempt(key, MAX_FAILS); // counted up-front: parallel bursts can't bypass the lock
  if (a.blocked) return res.status(429).json({ error: `Too many failed attempts. Locked for ${a.mins} more minute${a.mins === 1 ? '' : 's'}.` });
  const username = cleanUsername(req.body.username);
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  await new Promise((r) => setTimeout(r, 350)); // slow down guessing
  const match = username.toLowerCase() === String(db.admin.username).toLowerCase();
  // Always run one bcrypt comparison, so a wrong username takes as long as a wrong password.
  const pwOk = await bcrypt.compare(password, match ? db.admin.hash : await dummyHash());
  if (!(match && pwOk)) {
    return res.status(401).json({ error: `Invalid username or password.${a.left ? ` ${a.left} attempt${a.left === 1 ? '' : 's'} left before a 15-minute lock.` : ''}` });
  }
  await store.clearHits(key);
  createSession(db.admin.username, req, res);
  logActivity('Admin signed in');
  res.json({ ok: true, username: db.admin.username });
});

app.post('/api/auth/logout', requireAuth, (req, res) => {
  destroySession(req.tokenKey, res);
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({ username: req.admin });
});

app.post('/api/auth/credentials', requireAuth, async (req, res) => {
  const a = await attempt(`cred:${req.admin}`, 8);
  if (a.blocked) return tooMany(res, a.mins);
  const current = typeof req.body.currentPassword === 'string' ? req.body.currentPassword : '';
  const newUsername = cleanUsername(req.body.username) || db.admin.username;
  const newPassword = typeof req.body.newPassword === 'string' ? req.body.newPassword : '';
  if (!(await bcrypt.compare(current, db.admin.hash))) return res.status(401).json({ error: 'Current password is incorrect.' });
  const uProblem = usernameProblem(newUsername);
  if (uProblem) return res.status(400).json({ error: uProblem });
  if (!newPassword && newUsername.toLowerCase() === String(db.admin.username).toLowerCase()) return res.status(400).json({ error: 'Nothing to update.' });
  if (newPassword) {
    const pProblem = passwordProblem(newPassword, newUsername);
    if (pProblem) return res.status(400).json({ error: pProblem });
    db.admin.hash = await bcrypt.hash(newPassword, 12);
    db.admin.passwordChangedAt = nowISO();
  }
  db.admin.username = newUsername;
  // Invalidate every session, then issue a fresh one
  db.sessions = [];
  createSession(newUsername, req, res);
  logActivity('Admin credentials updated');
  res.json({ ok: true, username: newUsername });
});

/* ---------------- admin API ---------------- */

const byOrder = (a, b) => a.order - b.order;
const nextOrder = (arr) => (arr.length ? Math.max(...arr.map((x) => x.order || 0)) + 1 : 1);

function syncFeatured() {
  const has = db.videos.some((v) => v.featured);
  if (!has && db.videos.length) db.videos.sort(byOrder)[0].featured = true;
  let seen = false;
  for (const v of db.videos.slice().sort(byOrder)) {
    if (v.featured) {
      if (seen) v.featured = false;
      seen = true;
    }
  }
}

app.get('/api/admin/overview', requireAuth, async (req, res) => {
  const storage = CLOUD
    ? Object.values(db.blobSizes || {}).reduce((n, b) => n + (Number(b) || 0), 0)
    : store.localStorageBytes();
  res.json({
    username: req.admin,
    counts: {
      videos: db.videos.length,
      photos: db.photos.length,
      unread: db.messages.filter((m) => !m.read).length,
      messages: db.messages.length,
    },
    storage,
    featured: (db.videos.find((v) => v.featured) || {}).title || '—',
    capabilities: CAPS,
    activity: db.activity.slice(0, 8),
  });
});

/* ---- videos ---- */

app.get('/api/admin/videos', requireAuth, (_req, res) => {
  res.json({ videos: db.videos.slice().sort(byOrder) });
});

app.post('/api/admin/videos', requireAuth, upload.fields([{ name: 'videoFile', maxCount: 1 }, { name: 'poster', maxCount: 1 }]), verifyUploads, async (req, res) => {
  const files = req.files || {};
  const videoFile = files.videoFile && files.videoFile[0];
  const posterFile = files.poster && files.poster[0];
  const fail = (msg) => { cleanupUploads(Object.values(files)); return res.status(400).json({ error: msg }); };

  const title = str(req.body.title, 120);
  const category = str(req.body.category, 60) || 'Film';
  const year = str(req.body.year, 10);
  const client = str(req.body.client, 80);
  const description = str(req.body.description, 500);
  const sourceType = req.body.sourceType === 'url' ? 'url' : 'upload';

  const chunkedVideoUrl = !CLOUD && req.body.videoUploadUrl ? localUploadUrl(req.body.videoUploadUrl, 'video') : null;
  const chunkedPosterUrl = req.body.posterUploadUrl ? localUploadUrl(req.body.posterUploadUrl, 'image') : null;
  if (req.body.videoUploadUrl && !chunkedVideoUrl) return fail('The uploaded video file could not be verified. Please upload it again.');
  if (req.body.posterUploadUrl && !chunkedPosterUrl) return fail('The uploaded poster could not be verified. Please upload it again.');
  if (!title) return fail('Give the video a title.');
  if (year && !/^\d{4}$/.test(year)) return fail('Year must be 4 digits (e.g. 2026).');
  if (videoFile && !VIDEO_TYPES.includes(videoFile.mimetype)) return fail('The video file must be MP4, WebM or MOV.');
  if (posterFile && !IMAGE_TYPES.includes(posterFile.mimetype)) return fail('The poster must be an image (JPG, PNG, WebP, GIF, AVIF).');
  if (sourceType === 'upload' && !videoFile && !chunkedVideoUrl) return fail('Choose a video file to upload, or switch to “Paste a link”.');

  let source;
  if (sourceType === 'url') {
    source = normalizeSource(req.body.url);
    if (!source) return fail('Paste a valid YouTube / Vimeo link or a direct .mp4 URL.');
    if (videoFile) { cleanupUploads(videoFile); }
  } else if (videoFile) {
    source = { kind: 'file', provider: 'upload', url: '/uploads/' + videoFile.filename };
  } else {
    source = { kind: 'file', provider: 'upload', url: chunkedVideoUrl };
  }

  if (sourceType === 'upload' && CLOUD) {
    return fail('Video file uploads are unavailable on this host (4.5 MB request limit). Paste a YouTube or Vimeo link instead.');
  }

  const item = {
    id: rid('vid'), title, category, year, client, description, source,
    poster: posterFile ? await persistUpload(posterFile) : (chunkedPosterUrl || ''),
    featured: !db.videos.some((v) => v.featured),
    order: nextOrder(db.videos),
    createdAt: nowISO(),
  };
  db.videos.push(item);
  syncFeatured();
  saveDB();
  logActivity(`Added video “${title}”`);
  res.json({ video: item });
});

app.put('/api/admin/videos/:id', requireAuth, (req, res) => {
  const item = db.videos.find((v) => v.id === req.params.id);
  if (!item) return res.status(404).json({ error: 'Video not found.' });
  const title = str(req.body.title, 120);
  const category = str(req.body.category, 60) || item.category;
  const year = str(req.body.year, 10);
  const client = str(req.body.client, 80);
  const description = str(req.body.description, 500);
  if (!title) return res.status(400).json({ error: 'Give the video a title.' });
  if (year && !/^\d{4}$/.test(year)) return res.status(400).json({ error: 'Year must be 4 digits.' });
  if (typeof req.body.url === 'string') {
    const source = normalizeSource(req.body.url);
    if (!source) return res.status(400).json({ error: 'Paste a valid YouTube / Vimeo link or direct .mp4 URL.' });
    if (item.source.kind === 'file' && item.source.provider === 'upload') unlinkQuiet(uploadPath(item.source.url));
    item.source = source;
  }
  Object.assign(item, { title, category, year, client, description });
  saveDB();
  logActivity(`Updated video “${title}”`);
  res.json({ video: item });
});

app.post('/api/admin/videos/:id/video', requireAuth, upload.single('file'), verifyUploads, async (req, res) => {
  if (CLOUD) { cleanupUploads(req.file); return res.status(400).json({ error: 'Video file uploads are unavailable on this host — use a YouTube/Vimeo link.' }); }
  const item = db.videos.find((v) => v.id === req.params.id);
  if (!item) { cleanupUploads(req.file); return res.status(404).json({ error: 'Video not found.' }); }
  if (!req.file) return res.status(400).json({ error: 'Choose a video file.' });
  if (!VIDEO_TYPES.includes(req.file.mimetype)) { cleanupUploads(req.file); return res.status(400).json({ error: 'Video must be MP4, WebM or MOV.' }); }
  if (item.source.kind === 'file' && item.source.provider === 'upload') removeStored(item.source.url);
  item.source = { kind: 'file', provider: 'upload', url: await persistUpload(req.file) };
  saveDB();
  logActivity(`Replaced video file for “${item.title}”`);
  res.json({ video: item });
});

app.post('/api/admin/videos/:id/poster', requireAuth, upload.single('file'), verifyUploads, async (req, res) => {
  const item = db.videos.find((v) => v.id === req.params.id);
  if (!item) { cleanupUploads(req.file); return res.status(404).json({ error: 'Video not found.' }); }
  if (!req.file) return res.status(400).json({ error: 'Choose an image.' });
  if (!IMAGE_TYPES.includes(req.file.mimetype)) { cleanupUploads(req.file); return res.status(400).json({ error: 'Poster must be an image.' }); }
  removeStored(item.poster);
  item.poster = await persistUpload(req.file);
  saveDB();
  logActivity(`Replaced poster for “${item.title}”`);
  res.json({ video: item });
});

/* Chunked upload transport (see CHUNK_DIR note above) */
app.post('/api/admin/uploads/chunk', requireAuth, chunkUpload.single('chunk'), (req, res) => {
  if (CLOUD) return res.status(400).json({ error: 'Chunked uploads are unavailable on this host.' });
  const uploadId = req.body.uploadId;
  const kind = req.body.kind === 'image' ? 'image' : 'video';
  const mimeType = typeof req.body.mimeType === 'string' ? req.body.mimeType : '';
  const offset = Number(req.body.offset);
  const totalSize = Number(req.body.totalSize);
  if (!validUploadId(uploadId)) return res.status(400).json({ error: 'Invalid upload id.' });
  if (!KIND_LIMITS[kind].types.includes(mimeType)) return res.status(400).json({ error: 'Unsupported file type for this upload.' });
  if (!req.file || !req.file.buffer || req.file.size <= 0) return res.status(400).json({ error: 'Empty chunk.' });
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(totalSize) || offset < 0 || totalSize <= 0 || offset >= totalSize) {
    return res.status(400).json({ error: 'Invalid chunk offset.' });
  }
  if (totalSize > KIND_LIMITS[kind].max) return res.status(413).json({ error: 'That file is too large.' });
  if (offset === 0 && !sniffMatches(mimeType, req.file.buffer.subarray(0, 32))) {
    return res.status(400).json({ error: 'That file is not a genuine image/video of the type it claims to be.' });
  }
  try {
    fs.mkdirSync(CHUNK_DIR, { recursive: true });
    if (offset === 0 && chunkFileSize(uploadId) === 0 && fs.readdirSync(CHUNK_DIR).length >= 6) {
      return res.status(429).json({ error: 'Too many unfinished uploads. Wait a moment and try again.' });
    }
    const current = chunkFileSize(uploadId);
    if (current === offset) {
      fs.appendFileSync(chunkPathFor(uploadId), req.file.buffer);
    } else if (current !== offset + req.file.size) {
      // Not the chunk we expect, and not a duplicate of one already stored.
      return res.status(409).json({ error: 'Chunk out of sync. Please restart the upload.', received: current });
    }
    const received = chunkFileSize(uploadId);
    if (received > totalSize) {
      unlinkQuiet(chunkPathFor(uploadId));
      return res.status(413).json({ error: 'Uploaded data exceeds the declared file size.' });
    }
    return res.json({ received, totalSize });
  } catch (err) {
    console.error('Chunk store failed:', err.message);
    return res.status(500).json({ error: 'Could not store that chunk.' });
  }
});

app.post('/api/admin/uploads/complete', requireAuth, (req, res) => {
  if (CLOUD) return res.status(400).json({ error: 'Chunked uploads are unavailable on this host.' });
  const { uploadId, mimeType, totalSize } = req.body || {};
  const kind = req.body && req.body.kind === 'image' ? 'image' : 'video';
  if (!validUploadId(uploadId)) return res.status(400).json({ error: 'Invalid upload id.' });
  if (!KIND_LIMITS[kind].types.includes(mimeType)) return res.status(400).json({ error: 'Unsupported file type for this upload.' });
  const size = chunkFileSize(uploadId);
  if (!size || size !== Number(totalSize)) {
    return res.status(409).json({ error: `Upload incomplete (${size} of ${Number(totalSize) || 0} bytes). Please try again.` });
  }
  if (!sniffMatches(mimeType, readHead(chunkPathFor(uploadId)))) {
    unlinkQuiet(chunkPathFor(uploadId));
    return res.status(400).json({ error: 'That file is not a genuine image/video of the type it claims to be.' });
  }
  const ext = MIME_EXT[mimeType];
  const finalName = crypto.randomUUID() + ext;
  try {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    fs.renameSync(chunkPathFor(uploadId), path.join(UPLOAD_DIR, finalName));
  } catch (err) {
    console.error('Chunk assembly failed:', err.message);
    return res.status(500).json({ error: 'Could not finish that upload.' });
  }
  return res.json({ url: '/uploads/' + finalName, size, mimeType });
});

app.post('/api/admin/uploads/abort', requireAuth, (req, res) => {
  const { uploadId } = req.body || {};
  if (validUploadId(uploadId)) unlinkQuiet(chunkPathFor(uploadId));
  res.json({ ok: true });
});

/* Attach an assembled chunked upload to a video / poster */
app.post('/api/admin/videos/:id/video-attach', requireAuth, (req, res) => {
  if (CLOUD) return res.status(400).json({ error: 'Video file uploads are unavailable on this host — use a YouTube/Vimeo link.' });
  const item = db.videos.find((v) => v.id === req.params.id);
  if (!item) return res.status(404).json({ error: 'Video not found.' });
  const url = localUploadUrl(req.body && req.body.uploadUrl, 'video');
  if (!url) return res.status(400).json({ error: 'The uploaded video file could not be verified. Please upload it again.' });
  if (item.source.kind === 'file' && item.source.provider === 'upload') removeStored(item.source.url);
  item.source = { kind: 'file', provider: 'upload', url };
  saveDB();
  logActivity(`Replaced video file for “${item.title}”`);
  res.json({ video: item });
});

app.post('/api/admin/videos/:id/poster-attach', requireAuth, (req, res) => {
  const item = db.videos.find((v) => v.id === req.params.id);
  if (!item) return res.status(404).json({ error: 'Video not found.' });
  const url = localUploadUrl(req.body && req.body.uploadUrl, 'image');
  if (!url) return res.status(400).json({ error: 'The uploaded poster could not be verified. Please upload it again.' });
  removeStored(item.poster);
  item.poster = url;
  saveDB();
  logActivity(`Replaced poster for “${item.title}”`);
  res.json({ video: item });
});

app.delete('/api/admin/videos/:id/poster', requireAuth, (req, res) => {
  const item = db.videos.find((v) => v.id === req.params.id);
  if (!item) return res.status(404).json({ error: 'Video not found.' });
  // removeStored only deletes files under /uploads — built-in /media posters are untouched on disk.
  removeStored(item.poster);
  item.poster = '';
  saveDB();
  logActivity(`Removed poster for “${item.title}”`);
  res.json({ video: item });
});

app.post('/api/admin/videos/:id/feature', requireAuth, (req, res) => {
  const item = db.videos.find((v) => v.id === req.params.id);
  if (!item) return res.status(404).json({ error: 'Video not found.' });
  for (const v of db.videos) v.featured = v.id === item.id;
  saveDB();
  logActivity(`Set “${item.title}” as the showreel`);
  res.json({ ok: true });
});

app.post('/api/admin/videos/reorder', requireAuth, (req, res) => {
  const ids = Array.isArray(req.body.ids) ? req.body.ids : [];
  const byId = new Map(db.videos.map((v) => [v.id, v]));
  let order = 1;
  for (const id of ids) {
    const item = byId.get(id);
    if (item) { item.order = order++; byId.delete(id); }
  }
  for (const item of byId.values()) item.order = order++;
  saveDB();
  res.json({ ok: true });
});

app.delete('/api/admin/videos/:id', requireAuth, (req, res) => {
  const idx = db.videos.findIndex((v) => v.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Video not found.' });
  const [item] = db.videos.splice(idx, 1);
  if (item.source.kind === 'file' && item.source.provider === 'upload') removeStored(item.source.url);
  removeStored(item.poster);
  syncFeatured();
  saveDB();
  logActivity(`Deleted video “${item.title}”`);
  res.json({ ok: true });
});

/* ---- photos ---- */

app.get('/api/admin/photos', requireAuth, (_req, res) => {
  res.json({ photos: db.photos.slice().sort(byOrder) });
});

app.post('/api/admin/photos', requireAuth, upload.array('photos', 20), verifyUploads, async (req, res) => {
  const files = req.files || [];
  if (!files.length) return res.status(400).json({ error: 'Choose at least one photo.' });
  const bad = files.find((f) => !IMAGE_TYPES.includes(f.mimetype));
  if (bad) { cleanupUploads(files); return res.status(400).json({ error: 'Only images are allowed (JPG, PNG, WebP, GIF, AVIF).' }); }
  const added = [];
  let order = nextOrder(db.photos);
  for (const f of files) {
    const nice = path.basename(f.originalname, path.extname(f.originalname)).replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Untitled still';
    const item = { id: rid('ph'), src: await persistUpload(f), title: nice, order: order++, createdAt: nowISO() };
    db.photos.push(item);
    added.push(item);
  }
  saveDB();
  logActivity(`Added ${added.length} photo${added.length === 1 ? '' : 's'}`);
  res.json({ photos: added });
});

app.put('/api/admin/photos/:id', requireAuth, (req, res) => {
  const item = db.photos.find((p) => p.id === req.params.id);
  if (!item) return res.status(404).json({ error: 'Photo not found.' });
  const title = str(req.body.title, 120);
  if (!title) return res.status(400).json({ error: 'Caption cannot be empty.' });
  item.title = title;
  saveDB();
  logActivity('Updated photo caption');
  res.json({ photo: item });
});

app.post('/api/admin/photos/:id/replace', requireAuth, upload.single('file'), verifyUploads, async (req, res) => {
  const item = db.photos.find((p) => p.id === req.params.id);
  if (!item) { cleanupUploads(req.file); return res.status(404).json({ error: 'Photo not found.' }); }
  if (!req.file) return res.status(400).json({ error: 'Choose an image.' });
  if (!IMAGE_TYPES.includes(req.file.mimetype)) { cleanupUploads(req.file); return res.status(400).json({ error: 'Only images are allowed.' }); }
  const previous = item.src;
  item.src = await persistUpload(req.file);
  removeStored(previous);
  saveDB();
  logActivity('Replaced a photo');
  res.json({ photo: item });
});

app.post('/api/admin/photos/reorder', requireAuth, (req, res) => {
  const ids = Array.isArray(req.body.ids) ? req.body.ids : [];
  const byId = new Map(db.photos.map((p) => [p.id, p]));
  let order = 1;
  for (const id of ids) {
    const item = byId.get(id);
    if (item) { item.order = order++; byId.delete(id); }
  }
  for (const item of byId.values()) item.order = order++;
  saveDB();
  res.json({ ok: true });
});

app.delete('/api/admin/photos/:id', requireAuth, (req, res) => {
  const idx = db.photos.findIndex((p) => p.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Photo not found.' });
  const [item] = db.photos.splice(idx, 1);
  removeStored(item.src);
  saveDB();
  logActivity('Deleted a photo');
  res.json({ ok: true });
});

/* ---- messages ---- */

app.get('/api/admin/messages', requireAuth, (_req, res) => {
  res.json({ messages: db.messages.slice().sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)) });
});

app.patch('/api/admin/messages/:id', requireAuth, (req, res) => {
  const item = db.messages.find((m) => m.id === req.params.id);
  if (!item) return res.status(404).json({ error: 'Message not found.' });
  if (typeof req.body.read === 'boolean') item.read = req.body.read;
  saveDB();
  res.json({ message: item });
});

app.delete('/api/admin/messages/:id', requireAuth, (req, res) => {
  const idx = db.messages.findIndex((m) => m.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Message not found.' });
  db.messages.splice(idx, 1);
  saveDB();
  logActivity('Deleted a message');
  res.json({ ok: true });
});

/* ---- settings ---- */

app.put('/api/admin/settings', requireAuth, (req, res) => {
  const s = db.settings;
  const fields = {
    brand: str(req.body.brand, 40),
    tagline: str(req.body.tagline, 80),
    heroTitle: str(req.body.heroTitle, 90),
    heroSub: str(req.body.heroSub, 400),
    about: str(req.body.about, 1500),
    email: str(req.body.email, 120),
    whatsapp: str(req.body.whatsapp, 40),
    location: str(req.body.location, 100),
    availability: str(req.body.availability, 100),
  };
  if (!fields.brand) return res.status(400).json({ error: 'Brand name cannot be empty.' });
  if (fields.email && !validEmail(fields.email)) return res.status(400).json({ error: 'Contact email is invalid.' });
  const instagram = safeSocial(req.body.instagram);
  const youtube = safeSocial(req.body.youtube);
  const vimeo = safeSocial(req.body.vimeo);
  if (instagram === null || youtube === null || vimeo === null) {
    return res.status(400).json({ error: 'Social links must be full URLs (https://…) or empty.' });
  }
  Object.assign(s, fields, { instagram, youtube, vimeo });
  saveDB();
  logActivity('Updated site settings');
  res.json({ settings: s });
});

/* ---------------- static files ---------------- */

app.use('/uploads', express.static(UPLOAD_DIR, {
  maxAge: '1h',
  setHeaders(res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'inline');
  },
}));
app.use(express.static(PUBLIC_DIR, {
  extensions: ['html'],
  maxAge: '1h',
  setHeaders(res, filePath) {
    if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
  },
}));
app.get('/admin', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'admin.html')));

app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));

/* error handler */
app.use((err, _req, res, _next) => {
  if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'That request is too large.' });
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Malformed request.' });
  if (err && err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'That file is too large (videos max 300 MB, images max 15 MB).' });
  if (err && err.code === 'LIMIT_FILE_COUNT') return res.status(400).json({ error: 'Too many files at once.' });
  if (err && (err.status === 400 || err instanceof multer.MulterError)) return res.status(400).json({ error: err.message || 'Upload failed.' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server.' });
});

if (!process.env.VERCEL) { // Vercel imports the app instead of listening
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`HYPERCUT running at http://0.0.0.0:${PORT}`);
  });
}

module.exports = app;
