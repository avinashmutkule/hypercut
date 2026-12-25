'use strict';

/**
 * Push your local data/db.json into the cloud database (Upstash Redis).
 *
 * Use this once after deploying to Vercel so your existing admin account,
 * site settings, videos and photos carry over instead of starting blank.
 *
 * Usage:
 *   UPSTASH_REDIS_REST_URL="https://xxx.upstash.io" \
 *   UPSTASH_REDIS_REST_TOKEN="AX..." \
 *   npm run push-db
 *
 * You can copy both values from the Vercel dashboard:
 *   Project → Storage → your Redis database → .env.local / "REST API"
 */

const fs = require('fs');
const path = require('path');

async function main() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

  if (!url || !token) {
    console.error('\n✖ Missing credentials.\n');
    console.error('  Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN first.');
    console.error('  Copy them from Vercel → Storage → your Redis database.\n');
    process.exit(1);
  }

  const dbFile = path.join(__dirname, '..', 'data', 'db.json');
  if (!fs.existsSync(dbFile)) {
    console.error(`✖ No local database found at ${dbFile}`);
    process.exit(1);
  }

  const db = JSON.parse(fs.readFileSync(dbFile, 'utf8'));

  // Never copy local sessions to the server — they'd let anyone with the file
  // sign in without the password.
  db.sessions = [];

  const { Redis } = require('@upstash/redis');
  const redis = new Redis({ url, token });

  // Safety: never silently wipe a live cloud database.
  const existing = await redis.get('hypercut:db');
  if (existing && !process.argv.includes('--overwrite')) {
    const e = typeof existing === 'string' ? JSON.parse(existing) : existing;
    console.error('\n✖ The cloud database already has content:');
    console.error(`   videos: ${(e.videos || []).length}, photos: ${(e.photos || []).length}, admin: ${e.admin ? e.admin.username : 'none'}`);
    console.error('\n  Pushing would REPLACE all of it. If that is what you want, run:');
    console.error('    npm run push-db -- --overwrite\n');
    process.exit(1);
  }

  await redis.set('hypercut:db', JSON.stringify(db));

  const counts = {
    videos: (db.videos || []).length,
    photos: (db.photos || []).length,
    messages: (db.messages || []).length,
    admin: db.admin ? db.admin.username : 'none',
  };

  console.log('\n✔ Pushed to cloud database:');
  console.log(`   videos:   ${counts.videos}`);
  console.log(`   photos:   ${counts.photos}`);
  console.log(`   messages: ${counts.messages}`);
  console.log(`   admin:    ${counts.admin}`);
  console.log('\n  Note: uploaded photo files still need to be re-uploaded, because');
  console.log('  local /uploads files are not copied by this script.\n');
}

main().catch((err) => {
  console.error('\n✖ Push failed:', err.message, '\n');
  process.exit(1);
});
