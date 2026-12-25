# HYPERCUT — Video Editor Portfolio + Admin Panel

A bold, cinematic portfolio site for a video editor, with a private admin panel for
managing videos, photos, messages and site content. No database server required —
content lives in a JSON file on disk.

```
hypercut/
├── server.js              Express server + API + security
├── public/                The website (served statically)
│   ├── index.html         Public portfolio
│   ├── admin.html         Admin panel  →  /admin
│   ├── css/, js/, fonts/  Self-hosted (no CDN dependency)
│   └── media/             Demo posters, stills, video loops
├── uploads/               Everything you upload through the admin panel
├── data/db.json           Your content (created on first run)
└── scripts/               Poster art generator
```

---

## 1. Run it locally

Requires **Node.js 18+**.

```bash
npm install
npm start
```

Open **http://localhost:3000** — and **http://localhost:3000/admin** for the panel.

On your very first visit to `/admin` you will see a **first-run setup screen**:
choose your own username and a password (10+ characters, any characters you like — longer
is better). That screen permanently disappears once the account exists. Nothing is hardcoded.

> **Going online? Set `SETUP_CODE` first.** On your own computer (`localhost`) no code is
> needed. On any public deployment the setup screen refuses to work until the host defines
> a `SETUP_CODE` environment variable (any long random text); you type it once on the setup
> screen. This stops a stranger from claiming your admin account before you do.

> **Password hashing:** bcrypt cost 12. **Sessions:** random 256-bit token in an
> `HttpOnly`, `SameSite=Strict` (and `Secure` on HTTPS) cookie that JavaScript cannot read;
> stored hashed; 8-hour idle timeout and a 7-day absolute maximum.
> **Lockout:** 5 login attempts per 15 minutes per IP, counted *before* the password is
> checked, so parallel bursts can't bypass it (shared across servers on Vercel).
> **CSRF:** SameSite cookie + same-origin check + `X-Requested-With: fetch` header on all
> changes. **Uploads:** MIME + extension whitelist **plus magic-byte check of the real file
> contents**, 300 MB video / 15 MB image caps, files renamed to UUIDs.
> **Database safety:** an unreadable or corrupt database is never replaced with demo data;
> the server answers 503 and leaves your file untouched.

---

## 2. Managing content (what you can do in `/admin`)

### Videos
- **Add** — drag in an MP4 / WebM / MOV (≤ 300 MB), or paste a **YouTube / Vimeo** link
  (or any direct `.mp4` URL). YouTube and Vimeo play inline with a privacy-friendly embed.
- **Edit** — title, category, year, client, description. Choosing a new link replaces the
  source; old uploaded files are deleted automatically (no orphaned storage).
- **Replace** — swap the video file without touching any metadata; or replace just the poster.
- **Feature ★** — one click makes a video the full-screen hero showreel on the site.
- **Reorder** — ↑ / ↓ buttons control the order they appear in the work grid.
- **Delete** — removes the entry and its files from disk.

### Photos
- **Upload** — drag & drop up to 20 at once (JPG / PNG / WebP / GIF / AVIF).
- **Caption**, **Replace**, **Delete**.
- **Reorder** — drag cards to rearrange the masonry wall.

### Inbox
Messages from the contact form land here: unread badge, full text, **reply by email**
(opens your mail client prefilled), mark read/unread, delete.

### Site settings
Brand name, tagline, hero headline + description, about text, email, WhatsApp,
location, availability line and social links — all live on the site instantly.
Leave a social field empty to hide that network.

### Security
Change your username or password any time (requires the current password).
Changing credentials signs out every other session.

---

## 3. Adding your real work

Everything can be done through `/admin`, but you can also pre-seed `data/db.json`.
Video entries look like this:

```json
{
  "id": "vid_12345",
  "title": "MIDNIGHT BLOOM",
  "category": "Music Video",
  "year": "2026",
  "client": "Nova Records",
  "description": "Short line about the cut.",
  "source": { "kind": "embed", "provider": "youtube", "url": "https://youtu.be/XXXX" },
  "poster": "/uploads/my-poster.jpg",
  "featured": true,
  "order": 1
}
```

`source.kind` is `"file"` (`"provider": "upload"` or `"direct"`) or `"embed"`.
Posters can also be any `https://` image URL, though uploading is recommended.

### Swapping the demo art
The bundled posters/stills are generated SVGs. To regenerate them with different
palettes or titles: `npm run posters` (edit `scripts/generate-posters.js` first).
Deleting `data/db.json` resets the whole site to the demo content — this also
removes your admin account, so you'll get the first-run setup screen again.

---

## 4. Deploying

The app ships with **two storage drivers** and picks one automatically:

| Host | Database | Media files |
|---|---|---|
| Local / VPS / Render / Railway / Fly | `data/db.json` on disk | `uploads/` on disk |
| **Vercel** (serverless) | Upstash Redis | Vercel Blob |

Serverless platforms have a read-only filesystem that resets between requests, so
Vercel **must** use the cloud driver. That is already built in — you only add two
environment variables.

### Option A — Vercel (free tier, public URL)

1. **Push the project to GitHub** (private repo is fine).
2. **Import it on Vercel** → https://vercel.com/new → pick the repo.
   Framework preset: **Other**. Build command: none. Output: none. Just Deploy.
3. **Add a Blob store:** Project → **Storage** → *Create* → **Blob** → Connect.
   This injects `BLOB_READ_WRITE_TOKEN` automatically.
4. **Add a Redis database:** Project → **Storage** → *Create* → **Upstash Redis**
   (marketplace) → Connect. This injects `UPSTASH_REDIS_REST_URL` and
   `UPSTASH_REDIS_REST_TOKEN` (older setups: `KV_REST_API_URL` / `KV_REST_API_TOKEN`;
   both are supported).
5. **Add two settings** (Project → Settings → **Environment Variables**), *before* the first visit:
   - `SETUP_CODE` = a long random text (e.g. from
     `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`).
     Without it, creating the admin on a public site is refused.
   - `EMPTY_SEED` = `1` for a clean start with no demo videos/photos.
   (If you opened the site before setting `EMPTY_SEED`, demo content was already saved —
   delete it in `/admin`, or delete the `hypercut:db` key in Upstash's Data Browser.)
6. **Redeploy** so the new env vars take effect (Deployments → ⋯ → Redeploy).
7. Open your `*.vercel.app` URL → go to `/admin` → enter your `SETUP_CODE` and
   **create your admin account immediately**, because the site is now public.
8. *(Optional)* Carry over your local content — account, branding, videos, photos:

   ```bash
   UPSTASH_REDIS_REST_URL="https://…upstash.io" \
   UPSTASH_REDIS_REST_TOKEN="AX…" \
   npm run push-db
   ```

   Copy both values from Vercel → Storage → your Redis database. Local sessions are
   stripped on purpose; files in `uploads/` are not copied, so re-upload those photos
   through `/admin`.

**What changes on Vercel**

- **Video files can't be uploaded through the panel.** Vercel caps serverless request
  bodies at **4.5 MB**, so a 300 MB video is impossible. The upload tab hides itself
  and the panel offers *Paste a link* instead — use **YouTube or Vimeo**, which play
  inline and are the better choice for a portfolio anyway (fast, adaptive, no
  bandwidth bill).
- **Photos** upload normally, but each file must be **under 4 MB** (the panel enforces
  and explains this). Export stills at ~2000px and they'll be well under.
- Bandwidth on the free tier is generous for a portfolio; video embeds come from
  YouTube/Vimeo, so they don't count against it.

### Option A2 — the $0 stack that does NOT lose your files

Free hosts have ephemeral disks, so the trick is simple: **keep the database and
photos off the host entirely.** The app already supports this — set `STORAGE=cloud`
and it uses Upstash Redis + Vercel Blob instead of local disk.

| Piece | Free allowance (verified Oct 2026) | Card needed |
|---|---|---|
| **Vercel Hobby** (site + functions) | 100 GB transfer, 1M invocations | No |
| **Vercel Blob** (photos) | **1 GB storage**, 10 GB transfer, 10K ops/month | No |
| **Upstash Redis** (database) | **256 MB**, 500K commands/month, 10 GB bandwidth | No |

Total: **$0**. Nothing lives on a disk that gets wiped, so nothing is ever lost.

**What 1 GB of Blob actually gets you:** roughly **4,000–5,000 photos** at typical
portfolio-web sizes (150–250 KB each). Your videos should be **YouTube/Vimeo links**,
which cost zero storage and stream far better than self-hosted files anyway.

#### Setup (about 10 minutes, no card)

1. Push the project to **GitHub** → import at **vercel.com/new**
2. Project → **Storage** → **Create Database** → **Upstash Redis** → Connect
   (injects `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`)
3. Project → **Storage** → **Create** → **Blob** → Connect
   (injects `BLOB_READ_WRITE_TOKEN`)
4. Project → **Settings → Environment Variables** → add `STORAGE` = `cloud`
5. **Redeploy** (env changes only apply to new builds)
6. Visit `/admin` → **create your admin account immediately**

#### The one catch you should know

Vercel's terms restrict the **Hobby (free) plan to non-commercial, personal use**.
Strictly read, a portfolio *advertising paid editing services* is commercial. Plenty of
freelancers run on Hobby anyway and Vercel rarely enforces it for low-traffic personal
sites — but if you want to be strictly compliant, use one of these instead:

| Free option | Commercial use | Trade-off |
|---|---|---|
| **Oracle Cloud Always Free** | allowed | Real VM, 200 GB disk, no cold starts, but a harder setup |
| **Render Free** + `STORAGE=cloud` | allowed | Spins down after 15 min, so first visit takes ~1 min to wake |
| Vercel Hobby | personal only | Fast, no cold starts, easiest to set up |

**Render Free + cloud storage** runs the same code — set `STORAGE=cloud` plus the
Upstash/Blob variables. The ephemeral disk stops mattering entirely because nothing is
written to it.

### Option B — a host with a disk (RECOMMENDED if you want to upload video files)

This is the right choice if you want to keep uploading real video files rather than
linking YouTube/Vimeo. The whole app runs unchanged; you just need **a persistent
disk**. Pricing checked October 2026:

| Host | Cost | Disk | Video uploads | Setup |
|---|---|---|---|---|
| **Railway** | $5/mo minimum (incl. $5 usage) + $0.15/GB/mo | 5 GB on Hobby | ✅ 300 MB | Easy — connect GitHub, add a Volume |
| **Render (paid)** | $7/mo + $0.25/GB/mo disk | any size | ✅ | Easy |
| **Hetzner / DigitalOcean VPS** | ~€4–6/mo | 20–40 GB included | ✅ | Medium — Docker, one command |
| **Oracle Cloud Always Free** | $0 (card for verification) | up to 200 GB block storage | ✅ | Harder — raw VM setup |
| ~~Render free~~ | $0 | ❌ **none — files erased on restart** | ❌ | Do not use for uploads |

⚠️ **The single most important rule:** never host this on a plan whose disk is
*ephemeral*. Render's free tier explicitly cannot attach a disk and wipes changes on
sleep, restart and redeploy — that is how portfolios lose their videos overnight.

#### Deploying to a VPS with Docker (one command)

`Dockerfile`, `docker-compose.yml` and `Caddyfile` are included. On a fresh Ubuntu server:

```bash
# 1. install Docker
curl -fsSL https://get.docker.com | sh

# 2. copy the project up (or git clone it), then:
cd hypercut

# 3. configure: copy .env.example to .env, then set SITE_DOMAIN (your domain) and SETUP_CODE
cp .env.example .env && nano .env

# 4. the app runs as an unprivileged user (uid 1000), so give it the data folders once
mkdir -p data uploads && sudo chown -R 1000:1000 data uploads

# 5. start — Caddy gets free HTTPS automatically
docker compose up -d --build
```

Your content lives in `./uploads` and `./data` on the **host**, mounted into the
container. Rebuilding, updating or restarting the app never touches them. Back up
with `npm run backup` (creates a `.tar.gz` of `data/` + `uploads/`, keeps the last 10; set
`BACKUP_PASSPHRASE` to encrypt it). Restore with `npm run restore -- backups/<file>`.

Use a free subdomain from DuckDNS if you don't own a domain — Caddy still issues
HTTPS for it.

#### Deploying to Railway

1. Push to GitHub → railway.app → **New Project → Deploy from GitHub**
2. Service → **Settings → Volumes → Add Volume**, mount path `/app/uploads`
3. Add a second volume at `/app/data`
4. Generate a domain in **Settings → Networking**

#### Deploying to Render (paid tier)

1. New **Web Service** → connect repo → Runtime Node → Build `npm ci` → Start `npm start`
2. **Add Disk** → mount `/app/uploads` (and a second at `/app/data`)
3. Render's disk requires a paid instance — the free instance cannot attach one.

### Option C — other disk hosts (Fly.io and similar)

Fly.io, or any VPS without Docker, run this app exactly as it is locally, including
300 MB video uploads:

1. Start command: `npm start`
2. **Attach a persistent disk** mounted at the project's `uploads/` and keep `data/`
   too — otherwise a redeploy wipes content on hosts with ephemeral disks.
3. Put it behind HTTPS (Caddy/nginx or the host's TLS). Passwords and session tokens
   travel in headers; plain HTTP is not acceptable in production.

Set `PORT` if your host requires it (defaults to 3000). Back up `data/db.json` and
`uploads/` together — the JSON references the files.

### Environment variables

| Variable | Needed on | Purpose |
|---|---|---|
| `STORAGE` = `cloud` | Render/Netlify free tiers | Forces cloud storage on a host with an ephemeral disk |
| `BLOB_READ_WRITE_TOKEN` | any cloud-storage host | Vercel Blob (photos) |
| `UPSTASH_REDIS_REST_URL` | any cloud-storage host | Database |
| `UPSTASH_REDIS_REST_TOKEN` | any cloud-storage host | Database auth |
| `SETUP_CODE` | **every online deployment** | Secret you type on the first-run screen so only you can create the admin |
| `SITE_DOMAIN` | Docker + Caddy | Your domain for automatic HTTPS (in `.env`) |
| `BACKUP_PASSPHRASE` | optional | Encrypts `npm run backup` files |
| `ALLOW_EMBED` = `1` | optional | Lets other sites frame yours (off by default) |
| `PORT` | non-Vercel hosts | Server port (default 3000) |

Storage mode is automatic: **Vercel** uses cloud, **`STORAGE=cloud`** forces cloud,
**everything else** uses local disk. Nothing is required for local development.

### Security checklist after going public

- Set `SETUP_CODE` **before** the first deploy, then create the admin account before sharing the URL.
- Without `SETUP_CODE`, remote setup is refused (it only works from localhost).
- Run `npm audit` now and then; keep dependencies updated.
- Consider a custom domain; `*.vercel.app` URLs are public and scannable.
- Changing credentials invalidates all sessions everywhere.

> **Sandbox preview note:** the built-in preview you're viewing right now can only
> render one page at a time and may block cross-page navigation. On a real server
> (localhost or deployed), all pages, uploads and the admin panel work normally.

---

## 5. Good next steps (optional)

- **Analytics** — a cookieless script (Plausible/Fathom) added before `</body>`.
- **Before/after grade slider** — two stills, drag to compare `Log → Graded`;
  the single most impressive feature a colourist can show.
- **Password reset by email** — only needed if you add a mail provider (Resend/Postmark).
- **Cloudflare R2 / S3 for video** — if you start hosting many large files, move
  `uploads/` to object storage so the app stays slim.
- **i18n** — copy strings are in `public/index.html` and the settings field defaults.

---

Built with Express 4, Multer, bcryptjs, Helmet. No tracking, no external CDNs,
fonts self-hosted.
