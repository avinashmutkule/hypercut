'use strict';

/**
 * Backup: bundles data/db.json + everything in uploads/ into one timestamped archive.
 *
 *   npm run backup                              -> backups/hypercut-backup-<date>.tar.gz
 *   BACKUP_PASSPHRASE="long secret" npm run backup   -> ...tar.gz.enc (AES-256-GCM encrypted)
 *
 * Uses the `tar` command (built into macOS, Linux and Windows 10+), so nothing extra
 * to install. Login sessions are stripped from the copy. The database still holds your
 * admin password HASH, so set BACKUP_PASSPHRASE if the backup leaves your machine.
 * Restore with:  npm run restore -- backups/<file>
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const DATA = path.join(ROOT, 'data');
const UPLOADS = path.join(ROOT, 'uploads');
const OUT_DIR = path.join(ROOT, 'backups');

const human = (b) => (b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(1)} KB` : b < 1073741824 ? `${(b / 1048576).toFixed(1)} MB` : `${(b / 1073741824).toFixed(2)} GB`);

function encrypt(buf, passphrase) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(passphrase, salt, 32);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(buf), cipher.final()]);
  return Buffer.concat([Buffer.from('HCB1'), salt, iv, cipher.getAuthTag(), body]);
}

function main() {
  if (!fs.existsSync(DATA) && !fs.existsSync(UPLOADS)) {
    console.error('✖ Nothing to back up — no data/ or uploads/ folder found.');
    process.exit(1);
  }
  fs.mkdirSync(OUT_DIR, { recursive: true, mode: 0o700 });

  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'hypercut-bk-'));
  try {
    if (fs.existsSync(path.join(DATA, 'db.json'))) {
      fs.mkdirSync(path.join(stage, 'data'));
      let db;
      try { db = JSON.parse(fs.readFileSync(path.join(DATA, 'db.json'), 'utf8')); }
      catch { console.error('\n✖ data/db.json is not valid JSON, so it was not backed up. Restore a previous backup first.\n'); process.exit(1); }
      db.sessions = []; // never put live sign-in sessions in a backup
      fs.writeFileSync(path.join(stage, 'data', 'db.json'), JSON.stringify(db, null, 2));
    }
    if (fs.existsSync(UPLOADS)) {
      fs.cpSync(UPLOADS, path.join(stage, 'uploads'), {
        recursive: true,
        filter: (src) => !src.split(path.sep).includes('.chunks'), // skip unfinished uploads
      });
    }

    const stamp = new Date().toISOString().replace(/[:T]/g, '-').replace(/\..+$/, '').replace(/-(\d{2})-(\d{2})$/, '_$1$2');
    const tarPath = path.join(stage, 'bundle.tar.gz');
    try {
      execFileSync('tar', ['-czf', tarPath, '-C', stage, ...['data', 'uploads'].filter((d) => fs.existsSync(path.join(stage, d)))]);
    } catch {
      console.error('\n✖ The "tar" command is missing or failed. It ships with macOS, Linux and Windows 10+.\n');
      process.exit(1);
    }

    const pass = process.env.BACKUP_PASSPHRASE || '';
    let out = path.join(OUT_DIR, `hypercut-backup-${stamp}.tar.gz`);
    const raw = fs.readFileSync(tarPath);
    if (pass) {
      out += '.enc';
      fs.writeFileSync(out, encrypt(raw, pass), { mode: 0o600 });
    } else {
      fs.writeFileSync(out, raw, { mode: 0o600 });
    }

    console.log('\n✔ Backup created\n');
    console.log(`   file:      ${path.relative(process.cwd(), out)}`);
    console.log(`   size:      ${human(fs.statSync(out).size)}`);
    console.log(`   encrypted: ${pass ? 'yes (AES-256-GCM)' : 'NO — set BACKUP_PASSPHRASE to encrypt'}`);
    console.log('\n   Keep a copy off this machine (Google Drive, Dropbox, USB).');
    console.log('   Restore:   npm run restore -- <that file>\n');

    const all = fs.readdirSync(OUT_DIR).filter((f) => f.startsWith('hypercut-backup-')).sort().reverse();
    for (const old of all.slice(10)) {
      fs.unlinkSync(path.join(OUT_DIR, old));
      console.log(`   pruned old backup: ${old}`);
    }
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

main();
