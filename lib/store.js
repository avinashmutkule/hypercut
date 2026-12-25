'use strict';

/**
 * Storage adapter.
 *
 * Local / VPS / Render / Railway  ->  filesystem (data/db.json + uploads/)
 * Vercel (serverless)             ->  Upstash Redis (JSON db) + Vercel Blob (media)
 *
 * Vercel functions have a read-only filesystem that resets between invocations,
 * so nothing can be persisted locally there.
 *
 * SAFETY RULES
 *  - readDB() returns null ONLY when no database exists yet. Any read or parse
 *    failure throws, so the app can never mistake an error for "first run" and
 *    overwrite your real data (or reset the admin account).
 *  - Rate-limit counters live in Redis on Vercel (serverless instances don't
 *    share memory) and in memory everywhere else.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CLOUD = process.env.STORAGE === 'cloud' || Boolean(process.env.VERCEL);
const ROOT = path.join(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const UPLOAD_DIR = path.join(ROOT, 'uploads');
const DATA_DIR = path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

const DB_KEY = 'hypercut:db';

let redisClient = null;
function getRedis() {
  if (!CLOUD) return null;
  if (redisClient) return redisClient;

  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (!url || !token) {
    throw Object.assign(new Error(
      'Cloud storage is not configured. Set UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN ' +
      '(or connect Vercel KV) in your project environment variables.'
    ), { code: 'NOT_CONFIGURED' });
  }
  const { Redis } = require('@upstash/redis');
  redisClient = new Redis({ url, token });
  return redisClient;
}

const corrupt = (where) => Object.assign(
  new Error(`${where} is not valid JSON. The data was NOT modified — restore it from a backup (npm run restore).`),
  { code: 'DB_CORRUPT' }
);

/* ---------------- JSON database ---------------- */

/** Returns the parsed database, or null if none exists yet. Throws on any failure. */
async function readDB() {
  if (!CLOUD) {
    let raw;
    try {
      raw = fs.readFileSync(DB_FILE, 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
    try { return JSON.parse(raw); } catch { throw corrupt(DB_FILE); }
  }
  const value = await getRedis().get(DB_KEY);
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    try { return JSON.parse(value); } catch { throw corrupt('The cloud database record'); }
  }
  return value;
}

/** Write the database. `json` is an already-serialised string. */
async function writeDB(json) {
  if (!CLOUD) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = DB_FILE + '.tmp';
    fs.writeFileSync(tmp, json, { mode: 0o600 });
    fs.renameSync(tmp, DB_FILE);
    return;
  }
  await getRedis().set(DB_KEY, json);
}

/** First-run only: create the database if (and only if) it still doesn't exist. */
async function createDBIfMissing(json) {
  if (!CLOUD) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    try { fs.writeFileSync(DB_FILE, json, { flag: 'wx', mode: 0o600 }); }
    catch (err) { if (err.code !== 'EEXIST') throw err; }
    return;
  }
  await getRedis().set(DB_KEY, json, { nx: true });
}

/* ---------------- rate limiting ---------------- */

const mem = new Map(); // key -> { count, resetAt }
setInterval(() => {
  const t = Date.now();
  for (const [k, v] of mem) if (v.resetAt <= t) mem.delete(k);
}, 5 * 60 * 1000).unref();

/**
 * Count one hit against `key` inside a fixed window.
 * Returns { count, retryMs } — retryMs = time until the window resets.
 * The increment happens BEFORE any slow work, so parallel requests can't slip past.
 */
async function hit(key, windowMs) {
  if (!CLOUD) {
    const t = Date.now();
    let e = mem.get(key);
    if (!e || e.resetAt <= t) {
      if (mem.size > 20000) mem.clear(); // hard memory cap
      e = { count: 0, resetAt: t + windowMs };
      mem.set(key, e);
    }
    e.count += 1;
    return { count: e.count, retryMs: e.resetAt - t };
  }
  const r = getRedis();
  const k = `hypercut:rl:${key}`;
  const count = await r.incr(k);
  if (count === 1) await r.pexpire(k, windowMs);
  let ttl = await r.pttl(k);
  if (!(ttl > 0)) { await r.pexpire(k, windowMs); ttl = windowMs; }
  return { count, retryMs: ttl };
}

async function clearHits(key) {
  if (!CLOUD) { mem.delete(key); return; }
  try { await getRedis().del(`hypercut:rl:${key}`); } catch { /* ignore */ }
}

/* ---------------- media files ---------------- */

/** Store an in-memory upload (cloud only). Returns a public URL. */
async function putFile(buffer, ext, mimetype) {
  const { put } = require('@vercel/blob');
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) throw new Error('BLOB_READ_WRITE_TOKEN is not configured.');
  const blob = await put(`media/${crypto.randomUUID()}${ext}`, buffer, {
    access: 'public',
    contentType: mimetype,
    token,
    addRandomSuffix: false,
  });
  return blob.url;
}

/** Delete a stored file by URL (cloud). Local deletion is handled by the caller. */
async function removeFile(url) {
  if (!CLOUD) return;
  if (typeof url !== 'string' || !/^https?:\/\//.test(url)) return;
  try {
    const { del } = require('@vercel/blob');
    await del(url, { token: process.env.BLOB_READ_WRITE_TOKEN });
  } catch (err) {
    console.warn('Could not delete blob:', err.message);
  }
}

/**
 * Local disk usage for the dashboard. In cloud mode the server sums the sizes it
 * recorded at upload time instead — Blob's list() call is an "advanced operation"
 * that would burn the free plan's small monthly allowance.
 */
function localStorageBytes() {
  let total = 0;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      else total += fs.statSync(p).size;
    }
  };
  try { walk(UPLOAD_DIR); } catch { /* ignore */ }
  return total;
}

module.exports = {
  CLOUD,
  ROOT,
  PUBLIC_DIR,
  UPLOAD_DIR,
  DATA_DIR,
  DB_FILE,
  readDB,
  writeDB,
  createDBIfMissing,
  hit,
  clearHits,
  putFile,
  removeFile,
  localStorageBytes,
};
