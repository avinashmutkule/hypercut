'use strict';

/**
 * Forgot the admin password? (There is no e-mail reset — by design, nobody can reset
 * it remotely. You need access to the server / hosting account.)
 *
 *   Local / VPS / Docker:   npm run reset-admin
 *   Vercel (cloud):         UPSTASH_REDIS_REST_URL=... UPSTASH_REDIS_REST_TOKEN=... npm run reset-admin
 *
 * It removes ONLY the admin account and all login sessions. Videos, photos, messages and
 * settings stay. Afterwards the "Create your admin account" screen appears again at /admin
 * (on a public site you must enter the SETUP_CODE again).  Add --yes to skip the question.
 */

const fs = require('fs');
const path = require('path');
const readline = require('readline');

const ROOT = path.join(__dirname, '..');
const DB_FILE = path.join(ROOT, 'data', 'db.json');
const KEY = 'hypercut:db';
const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const cloud = Boolean(url && token);

const ask = (q) => new Promise((res) => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.question(q, (a) => { rl.close(); res(a.trim()); });
});

(async () => {
  let db, redis;
  if (cloud) {
    const { Redis } = require('@upstash/redis');
    redis = new Redis({ url, token });
    const v = await redis.get(KEY);
    db = typeof v === 'string' ? JSON.parse(v) : v;
  } else {
    if (!fs.existsSync(DB_FILE)) { console.error('\n✖ No data/db.json here. Run this on the machine/folder where the site runs.\n'); process.exit(1); }
    try { db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); }
    catch { console.error('\n✖ data/db.json is damaged. Restore a backup first (npm run restore).\n'); process.exit(1); }
  }
  if (!db) { console.error('\n✖ No database found.\n'); process.exit(1); }
  if (!db.admin) { console.log('\nThere is no admin account yet — open /admin to create one.\n'); return; }

  console.log(`\nThis will remove the admin account "${db.admin.username}" and sign everyone out.`);
  console.log('Your videos, photos, messages and settings are NOT touched.\n');
  if (!process.argv.includes('--yes')) {
    if ((await ask('Type RESET to continue: ')) !== 'RESET') { console.log('Cancelled.\n'); return; }
  }

  db.admin = null;
  db.sessions = [];
  if (cloud) {
    await redis.set(KEY, JSON.stringify(db));
  } else {
    fs.copyFileSync(DB_FILE, `${DB_FILE}.before-reset-${Date.now()}`);
    fs.writeFileSync(DB_FILE + '.tmp', JSON.stringify(db, null, 2), { mode: 0o600 });
    fs.renameSync(DB_FILE + '.tmp', DB_FILE);
  }
  console.log('\n✔ Admin account removed. Open /admin to create a new one.');
  console.log('  (If the site is online, you will need your SETUP_CODE.)\n');
  if (!cloud) {
    console.log('  IMPORTANT: restart the site now so it reloads the data:');
    console.log('    Docker:  docker compose restart app');
    console.log('    Plain:   stop it (Ctrl+C) and run  npm start  again\n');
  }
})().catch((e) => { console.error('\n✖', e.message, '\n'); process.exit(1); });
