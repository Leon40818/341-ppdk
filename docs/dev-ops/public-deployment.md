# PPDK Classroom v2 — Public HTTPS Deployment & Grader Quickstart

- **Applies to**: PPDK Classroom v2 (`classroom-v2-r3`, Flyway `V9`, 41-operation OpenAPI `2.0.0-proposed`)
- **Companion Templates**: [`nginx-ppdk.conf`](nginx-ppdk.conf) · [`Caddyfile.example`](Caddyfile.example)
- **Architecture References**: [`ADR-0003-classroom-multi-device-kiosk.md`](../adr/ADR-0003-classroom-multi-device-kiosk.md) · [`design.md §6`](../../openspec/changes/classroom-multi-device/design.md)

---

## 1. Public Deployment Topology

```text
[Teacher Tablet A]    ──HTTPS (443)──┐
[Student Tablets B–F] ──HTTPS (443)──┼──▶ [Nginx or Caddy TLS Reverse Proxy]
[Grader PC Windows]   ──HTTPS (443)──┘        ├── /assets/*, /index.html       -> /srv/ppdk/dist-live/
                                              ├── /api/v1/classroom/events     -> unbuffered SSE -> 127.0.0.1:8091
                                              ├── /api/v1/kiosk/events         -> unbuffered SSE -> 127.0.0.1:8091
                                              ├── /api/v1/*, /content/*        -> HTTP proxy     -> 127.0.0.1:8091
                                              └── /actuator/*                  -> 404 (loopback-only probes)
                                                       │
                                                       ▼
                                          [Java 21 Spring Boot 4.1.1 (app.jar)]
                                                       │ (127.0.0.1:5432, private)
                                                       ▼
                                               [PostgreSQL 18]
```

All teacher and student browsers talk solely to **one public HTTPS origin** (e.g., `https://ppdk.example.edu`). No LAN server, WebRTC relay, Redis, or message broker is required.

---

## 2. TLS, `__Host-ppdk-session`, and `PPDK_HTTP_ORIGIN` Contract

1. **Mandatory Public HTTPS**:
   - PPDK issues `__Host-ppdk-session` (`Secure; HttpOnly; SameSite=Lax; Path=/`; session-only for `TEACHER`, `Max-Age=43200` for 12-hour school-day `KIOSK` persistence with instant server-side revocation on `Unpair`). Per RFC 6265bis, browsers silently reject `__Host-` cookies over plain `http://` or when `Domain` is set.
   - Service Worker offline caching (`/ppdk-live-worker.js`), Web Locks duplicate-tab protection, and one-click `Copy link` clipboard actions also require a secure HTTPS origin.
2. **Exact Origin Matching (`PPDK_HTTP_ORIGIN`)**:
   - `SecurityConfiguration` binds `ppdk.http.origin` (environment variable `PPDK_HTTP_ORIGIN`) to the exact canonical browser origin with **no trailing slash** (for example `PPDK_HTTP_ORIGIN=https://ppdk.example.edu`).
   - Mutating requests and `Origin`-bearing calls whose `Origin` header does not match `PPDK_HTTP_ORIGIN` are rejected with `403 ORIGIN_FORBIDDEN`.
   - Both `nginx-ppdk.conf` and `Caddyfile.example` forward the original `Origin`, `Host`, `X-Forwarded-Proto: https`, and `X-Forwarded-For` headers verbatim.
3. **Forwarded-Headers Trust (`application.yml`)**:
   - The backend sets `server.forward-headers-strategy: native` and trusts `SERVER_INTERNAL_PROXIES` (`127.0.0.0/8,::1/128,172.16.0.0/12,10.0.0.0/8,192.168.0.0/16` by default).
   - Keep `SERVER_ADDRESS=127.0.0.1` and `SERVER_PORT=8091` so Tomcat only accepts connections from your local Nginx/Caddy proxy and recognizes `X-Forwarded-Proto: https` as secure when issuing `__Host-ppdk-session`.
   - Never expose port `8091` or `/actuator/*` directly to the public internet.

---

## 3. Unbuffered SSE Proxy Requirements

Classroom v2 streams real-time pairing, dispatch, `< 1.5s` silent stage mirroring, *Ask teacher* alerts, and instant unpair revocation over two Server-Sent Events endpoints:
- `GET /api/v1/classroom/events` (`ROLE_TEACHER`)
- `GET /api/v1/kiosk/events` (`ROLE_KIOSK`)

The backend emits `Content-Type: text/event-stream;charset=UTF-8`, `Cache-Control: no-cache, no-store, no-transform`, `X-Accel-Buffering: no`, and a `: keepalive` comment frame every **15 seconds**. Your reverse proxy **must**:
1. Disable response buffering (`proxy_buffering off;` in Nginx; `flush_interval -1` in Caddy).
2. Disable gzip/brotli compression on `/api/v1/*/events` (`gzip off; proxy_set_header Accept-Encoding "";` in Nginx; `header_up Accept-Encoding identity` in Caddy), because compression buffers small SSE frames.
3. Disable short proxy read timeouts (`proxy_read_timeout 3600s;` in Nginx; `read_timeout 0` in Caddy) so 12-hour school-day Kiosk tablets stay connected.
4. **Cloudflare / CDN Caveat**: If fronted by a proxy CDN that imposes a 100s connection cap or buffers `text/event-stream`, either use DNS-only (recommended with Caddy/Nginx Let's Encrypt) or create a Cache/Transform Rule bypassing compression/buffering on `/api/v1/*/events`. If a strict institutional proxy blocks SSE altogether, PPDK clients automatically detect `200 OK` on `GET /api/v1/auth/session` and degrade cleanly to 5-second HTTP polling.

---

## 4. Production Environment Variables

Keep all secrets in an owner-only file (`chmod 600 /etc/ppdk/ppdk.env`) referenced by `EnvironmentFile=` in systemd. Never commit secrets to Git.

| Variable | Required | Example / Default | Purpose |
| :--- | :---: | :--- | :--- |
| `DB_URL` | Yes | `jdbc:postgresql://127.0.0.1:5432/ppdk_learning` | PostgreSQL 18 JDBC connection string |
| `DB_USER` | Yes | `ppdk_app` | Least-privilege PostgreSQL application role |
| `DB_PASSWORD` | Yes | *(32+ char secret)* | Database password |
| `DB_POOL_MAX` | No | `12` | HikariCP max pool size |
| `SERVER_ADDRESS` | No | `127.0.0.1` | Bind loopback only behind reverse proxy |
| `SERVER_PORT` | No | `8091` | Internal HTTP port behind Nginx/Caddy |
| `SERVER_SSL_ENABLED` | No | `false` | Terminate TLS at Nginx/Caddy (or `true` for end-to-end TLS) |
| `PPDK_HTTP_ORIGIN` | Yes | `https://ppdk.example.edu` | Exact canonical public HTTPS origin (no trailing `/`) |
| `PPDK_REGISTRATION_KEY_FILE` | Recommended | `/etc/ppdk/registration.key` | File holding teacher registration secret (preferred over env var) |
| `PPDK_MAX_PAIRED_DEVICES` | No | `10` | Per-teacher paired tablet cap (JKM PPDK 1:5 ratio × 2× buffer) |

> **Demo / Course Grading Seed Flags**: Always start with `--ppdk.seed.content=true` so the 5 bilingual EN/BM packs are verified. Enable `--ppdk.seed.identity=true --ppdk.seed.students=true` (with `PPDK_DEMO_PASSWORD_A` and `PPDK_DEMO_PASSWORD_B`) **only** on fictional demo/grading servers—never on a deployment holding real records.

---

## 5. Build, PostgreSQL Backup & Flyway `V9` Upgrade Runbook

### 5.1 Pre-Upgrade Backup (Mandatory Before Applying Flyway `V9`)

`V9__classroom_v2_kiosk_rewrite.sql` preserves `V1`–`V8` checksums and all historical students, plans, contexts, attempts, and rewards while creating 4 new Classroom tables (`classroom_device`, `device_pairing_token`, `device_live_state`, `device_help_request`) and migrating `browser_session` from legacy `LEARNER` to 3-mode `ANONYMOUS | TEACHER | KIOSK`.

```bash
# 1. Stop the previous backend cleanly so graceful shutdown completes in-flight requests
sudo systemctl stop ppdk-backend

# 2. Take a full compressed logical backup before Flyway runs V9
mkdir -p /var/backups/ppdk
pg_dump -h 127.0.0.1 -U ppdk_app -d ppdk_learning -Fc \
  -f "/var/backups/ppdk/ppdk_learning_pre_v9_$(date -u +%Y%m%dT%H%M%SZ).dump"

# 3. Verify the dump is readable before upgrading
pg_restore --list /var/backups/ppdk/ppdk_learning_pre_v9_*.dump | tail -n 10
```

### 5.2 Build Synchronized Backend (`app.jar`) & Frontend (`dist-live/`)

Deploy backend `app.jar` and frontend `dist-live/` together (Classroom v2 uses the unified 41-operation OpenAPI `2.0.0-proposed` contract).

```bash
# Backend (JDK 21 + Maven 3.9+)
mvn -B -Ppersistence -DskipTests package
cp ppdk-learning-app/target/app.jar /opt/ppdk/app.jar

# Frontend (Node 24.x)
cd app
PPDK_PROVIDER_REALM=ppdk-public-prod npm run build:live
rsync -a --delete dist-live/ /srv/ppdk/dist-live/
```

### 5.3 Systemd Service Example (`/etc/systemd/system/ppdk-backend.service`)

```ini
[Unit]
Description=PPDK Classroom v2 Backend (Java 21)
After=network.target postgresql.service

[Service]
Type=simple
User=ppdk
Group=ppdk
WorkingDirectory=/opt/ppdk
EnvironmentFile=/etc/ppdk/ppdk.env
ExecStart=/usr/lib/jvm/java-21/bin/java -Xms256m -Xmx768m -jar /opt/ppdk/app.jar \
  --spring.profiles.active=prod,db \
  --ppdk.seed.content=true
Restart=on-failure
RestartSec=5
TimeoutStopSec=35

[Install]
WantedBy=multi-user.target
```

### 5.4 Start, Verify Migration & Smoke-Test Live SSE

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now ppdk-backend

# 1. Confirm local readiness probe (loopback only)
curl -fsS http://127.0.0.1:8091/actuator/health/readiness

# 2. Confirm Flyway applied V9 (17 tables total)
psql -h 127.0.0.1 -U ppdk_app -d ppdk_learning -c \
  "SELECT version, description, success FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 3;"

# 3. Reload Nginx (or Caddy) after syntax validation
sudo nginx -t && sudo systemctl reload nginx
# Or: sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy

# 4. Confirm public HTTPS origin & Actuator blocked publicly
curl -fsS https://ppdk.example.edu/api/v1/auth/session
curl -s -o /dev/null -w "%{http_code}\n" https://ppdk.example.edu/actuator/health/readiness  # Expect 404
```

### 5.5 Rollback Procedure (If Needed)

```bash
sudo systemctl stop ppdk-backend
pg_restore -h 127.0.0.1 -U ppdk_app -d ppdk_learning --clean --if-exists \
  /var/backups/ppdk/ppdk_learning_pre_v9_<timestamp>.dump
# Restore prior /opt/ppdk/app.jar and /srv/ppdk/dist-live/ snapshot, then restart ppdk-backend
```

---

## 6. 60-Second Single-PC Multi-Window Grader Quickstart

Instructors and graders do **not** need physical iPads to test the full 1-to-N multi-device classroom loop on a single laptop:

1. **Window 1 — Teacher Tablet A (Normal Chrome/Edge Window)**:
   - Open `https://<public-domain>/login` and sign in as your teacher account (or register with the provided registration key).
   - Open the **Classroom** tab and click **Pair a tablet**.
2. **Window 2 — Student Tablet 1 (Chrome Incognito Window, `Ctrl+Shift+N`)**:
   - In Window 1, click **Copy link** (Option 2).
   - Paste the `/pair?code=...` URL into Window 2, optionally name it `Tablet 1`, and click **Pair this tablet**.
   - Window 2 enters **Kiosk Standby** (`Tablet 1 · Ready for your teacher`); Window 1 updates live in `< 1s`.
3. **Window 3 — Student Tablet 2 (Edge InPrivate or Firefox Private Window)**:
   - In Window 1, click **Pair another tablet** to generate a fresh single-use 6-character code (e.g., `K7M-4PX`).
   - In Window 3, open `https://<public-domain>/pair`, type the 6-character code, name it `Tablet 2`, and click **Pair this tablet**.
   - Click **Done** in Window 1. Both tablets appear side-by-side on the Classroom Monitor Wall.
4. **Batch Dispatch & Live Silent Observation**:
   - Open **Students**, select 2 students, click **Set activities** -> add 1–2 packs -> **Apply** -> click **Assign to paired tablets** -> **Send to 2 tablets**.
   - Both private windows automatically download assets and open the students' **Your activities** screens with zero password prompts.
   - Click **Observe** on `Tablet 1` in Window 1, then tap answers or **Help** in Window 2: Window 1 mirrors every card, selection, and hint step silently in `< 1.5s` while keeping controls strictly read-only (`inert`).
5. **Distraction-Free *Ask Teacher* & Clean Rotation**:
   - In Window 3, tap **Break** -> **Ask teacher**: Window 3 shows the calm bilingual EN/BM waiting card (zero teacher login UI), while Window 1 displays the persistent **Top Help Alert Strip** on any teacher tab.
   - Click **Acknowledge** in Window 1 -> Window 3 updates to *"Your teacher is on the way."* -> tap **Continue learning** in Window 3.
   - Click **End & release** in Window 1 to return a tablet cleanly to **Kiosk Standby** for the next student, or **Unpair** to verify immediate `401` Kiosk session revocation.
