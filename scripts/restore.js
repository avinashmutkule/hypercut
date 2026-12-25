'use strict';

/**
 * Restore a backup made by `npm run backup`.
 *
 *   npm run restore -- backups/hypercut-backup-2026-12-04_1030.tar.gz
 *   BACKUP_PASSPHRASE="..." npm run restore -- backups/<file>.tar.gz.enc
 *
 * Your current data/ is first moved aside to data.before-restore-<time>, never deleted.
 * Stop the server before restoring.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const file = process.argv[2];
if (!file || !fs.existsSync(file)) {
  console.error('\nUsage: npm run restore -- <backup file>\n');
  process.exit(1);
}

let buf = fs.readFileSync(file);
if (buf.subarray(0, 4).toString() === 'HCB1') {
  const pass = process.env.BACKUP_PASSPHRASE;
  if (!pass) { console.error('\n✖ This backup is encrypted. Set BACKUP_PASSPHRASE first.\n'); process.exit(1); }
  try {
    const salt = buf.subarray(4, 20), iv = buf.subarray(20, 32), tag = buf.subarray(32, 48), body = buf.subarray(48);
    const d = crypto.createDecipheriv('aes-256-gcm', crypto.scryptSync(pass, salt, 32), iv);
    d.setAuthTag(tag);
    buf = Buffer.concat([d.update(body), d.final()]);
  } catch {
    console.error('\n✖ Wrong passphrase, or the backup file is damaged.\n');
    process.exit(1);
  }
}

const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'hypercut-rs-'));
try {
  const tarPath = path.join(stage, 'b.tar.gz');
  fs.writeFileSync(tarPath, buf);
  execFileSync('tar', ['-xzf', tarPath, '-C', stage]);
  const stamp = Date.now();
  for (const dir of ['data', 'uploads']) {
    if (!fs.existsSync(path.join(stage, dir))) continue;
    const target = path.join(ROOT, dir);
    if (fs.existsSync(target)) fs.renameSync(target, `${target}.before-restore-${stamp}`);
    fs.cpSync(path.join(stage, dir), target, { recursive: true });
    console.log(`✔ restored ${dir}/`);
  }
  console.log('\nDone. Previous folders (if any) were kept as *.before-restore-*. Start the server again.\n');
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
}
