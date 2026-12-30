# AGENTS.md

Coding agent instructions for the **slovo-propovedi-landing** static site.

## Purpose

This repo is the landing page for the «Слово.Проповеди» Android app
(`ru.slovopropovedi`). It offers a direct APK download plus a web-version
fallback link (`/web`, a 302 redirect to the web app). It is a **fully static
site**: an `nginx:alpine` container serves `index.html` + assets on port 8080,
behind Traefik at `https://slovo-propovedi.ru`.

The APK files themselves are **not** in this repo or image. They live on the
host at `/slovo/landing/apk` and are bind-mounted read-only into the container
at `/usr/share/nginx/html/apk` by the systemd unit. `latest.json` (the download
metadata contract) is produced server-side and served from that same mount.

**Centralized verification:** full runs are NEVER part of an implementation task and NEVER run in parallel with each other. Agents working on delegated tasks must NOT run project-wide checks on their own (`npm run validate`). During implementation an agent runs only targeted checks, scoped to what it changed: one `npm run validate` pass after its edits, not repeated full passes.

The full verification pass runs ONCE as a SEPARATE dedicated task, AFTER all implementation tasks are finished: the orchestrator delegates it as a single task and routes any failures back to the responsible agent. Full runs are never executed concurrently — two concurrent full runs hang the machine (laptop freeze). This holds in single-agent and multi-agent sessions alike.

## Mandatory Workflows: SDD, Plan-Implement, TDD

Every non-trivial task runs through a workflow BEFORE implementation. Workflow skills live in `.opencode/skills/<name>/SKILL.md` with a byte-identical mirror in `.claude/skills/` (keep both copies in sync). Spec-driven commands live in `.opencode/commands/speckit.*.md` (mirrored in `.claude/commands/`).

| Situation | Workflow | How |
|-----------|----------|-----|
| New feature, API contract change, cross-cutting change, vague requirements | Spec-Driven Development | `/speckit.specify` → `/speckit.clarify` → `/speckit.plan` → `/speckit.tasks` → `/speckit.taskstoissues` (mirror tasks to the Forgejo board; needs `FORGEJO_TOKEN`) → `/speckit.implement` (`/speckit.constitution` once per repo; `/speckit.analyze` / `/speckit.checklist` when useful) |
| Clear requirements, multi-step change (no spec needed) | Plan → implement | `plan-implement` skill |
| Any bug, red test, unexpected behavior | Debug first | `systematic-debugging` skill |
| Any code/behavior change (inside any workflow) | Test-Driven Development | `tdd` skill (verification-first Mode B when no test runner) |
| Pure refactor (no behavior change) | TDD, suite stays green | `tdd` skill — add a characterization test first if coverage is missing |
| Docs-only change | Verification-first | `tdd` skill Mode B (lint/build/link check as the failing check) |
| Generated code (`api:generate`, prebuild, dependency bumps) | Exempt from the Iron Law | Run the generator, review the diff, run the full verification suite |
| Always, on every task | Minimal diff | `ponytail` skill |
| Before claiming ANY task done | Done-gate | `verification-before-completion` skill |

Rules:

1. Load the workflow skill via the `skill` tool BEFORE writing code and announce it ("Using <skill> to <purpose>"). Spec-level features start with the `/speckit.*` commands instead.
2. No production code without a failing check first (`tdd` Iron Law).
3. Specs, plans and task lists are repo artifacts: spec-kit features live under `specs/<NNN-slug>/`; commit them together with the implementation.
4. Opt-out only when the user explicitly says so ("skip workflow", "just do it") — and name the skip in the completion report.
5. Verification commands for this repo: `npm run validate`, `bash .opencode/tools/check-skills-sync.sh`.
6. This repo has no debt ledger — a shortcut with a known limit gets the `shortcut: ...` comment only.

The `specify` CLI is NOT required at runtime — it is a scaffolder used only to (re)generate `.specify/` templates and the speckit commands. Contributors need only OpenCode/Claude Code + bash.

**Template maintenance (maintainer-only):** refreshing the spec-kit scaffolding (`.specify/` + `speckit.*` commands) to a new spec-kit release is a periodic task for the designated template maintainer — never a routine contributor or agent task. The canonical copy of the workflow skills, speckit commands and this scaffolding lives in **slovo-propovedi-mobile**: make changes there first, verify with `bash .opencode/tools/check-skills-sync.sh`, then propagate copies to the other repos and re-run the check in each. When editing a workflow skill, edit the mobile copy first and re-propagate.

## Repository layout

```
index.html            # Landing page (Russian, lang="ru")
robots.txt            # Crawler rules + Sitemap: directive (__LANDING_HOSTNAME__ baked)
sitemap.xml           # <urlset> (__LANDING_HOSTNAME__ baked); add a <url> per new page
nginx.conf            # Server config: port 8080, APK MIME, security headers, CSP
Dockerfile            # nginx:alpine static image (no /apk placeholder — the
                      #   bind mount creates the mountpoint automatically)
assets/
  css/main.css        # All styles (no inline styles — CSP forbids them)
  js/main.js          # Vanilla JS: fetches /apk/latest.json, populates metadata
  fonts/*.woff2       # Self-hosted Unbounded + Onest (latin + cyrillic subsets)
  img/                # favicon.svg, qr.svg, og.png (social card, committed)
scripts/
  bump-version.mjs    # Version bump: package.json + package-lock.json + CHANGELOG.md
                      #   + index.html ?v= cache-busting, commit -s, tag
  dev-server.mjs      # Zero-dependency Node dev server: .env support,
                      #   __LANDING_HOSTNAME__ substitution, /web 302
  generate-qr.mjs     # Regenerates assets/img/qr.svg via npx qrcode
  generate-og.mjs     # Regenerates assets/img/og.png (rsvg-convert/ImageMagick)
  validate.mjs        # Consistency checks (extended: nginx headers, CSP, og:image)
  vps-deploy.sh       # Runs ON the VPS as root: builds/starts the container,
                      #   writes Traefik labels, installs refresh units
  vps-refresh-apk.sh  # Runs ON the VPS as `slovo` (sandboxed unit): fetches the
                      #   latest mobile release (Forgejo → GitHub),
                      #   verifies the pinned APK signer, publishes the phone APK
                      #   (+ the optional TV APK), release zips + SHA256SUMS.txt
                      #   + latest.json into the /apk bind mount
  vps-refresh-screenshots.sh # Runs ON the VPS as `slovo` (sandboxed unit): polls the mobile repo
                      #   git tree, syncs screenshots + manifest.json into the
                      #   /screenshots bind mount
.forgejo/workflows/
  ci.yml              # Validate on push/PR to main
  release.yml         # Tag deploy: version check, SSH deploy,
                      #   APK refresh trigger, Forgejo release creation
  refresh-apk.yml     # Manual (workflow_dispatch) APK refresh trigger
docs/seo.md           # SEO / indexing runbook (webmaster verification, sitemap,
                      #   backlinks) + on-page SEO status and gaps
.husky/commit-msg     # Enforces conventional commits
```

## SEO / indexing

On-page SEO (title, description, Open Graph, `og:image`, Twitter Card,
`<link rel="canonical">`, `robots.txt`, `sitemap.xml`) ships with the site —
every absolute URL is baked from `__LANDING_HOSTNAME__` at image build
(Dockerfile `sed` over `index.html`, `robots.txt`, `sitemap.xml`); the dev
server substitutes the same placeholder. **Adding a page → add a `<url>` to
`sitemap.xml` and a per-page `<link rel="canonical">` / `og:url` in the same
commit** (validated: every sitemap `<loc>` uses the placeholder; `index.html`
canonical is exactly `https://__LANDING_HOSTNAME__/`). Verifying the domain in
webmaster tools, submitting the sitemap and backlinks is a one-time manual
runbook: **`docs/seo.md`**.

## Build, Lint, and Deploy Commands

```bash
# Install dev deps (husky) and set up hooks
npm install

# Sanity check that required files exist and are consistent
npm run validate

# Version bump — updates package.json + package-lock.json + CHANGELOG.md +
# index.html ?v=, commits with signoff (-s) and tags v<version> automatically. Then push:
npm run bump-version <version|patch|minor|major>
git push --follow-tags origin main

# Regenerate the QR code (if the landing URL ever changes)
npm run generate-qr

# Regenerate the social-card image (needs rsvg-convert or ImageMagick)
npm run generate-og

# Local preview server (port 8377, Ctrl+C to stop). Node, zero deps:
# reads .env (see .env.example; precedence: env > .env > defaults),
# substitutes __LANDING_HOSTNAME__ into index.html on the fly, answers
# /web with the same 302 as prod, and serves only the files the
# production image contains.
npm run dev

# Build and run the image locally
docker build -t slovo-propovedi-landing .
docker run --rm -p 8080:8080 slovo-propovedi-landing
```

## APK serving

- `location ~* ^/apk/.+\.apk$` in `nginx.conf` maps the correct Android MIME
  type (`application/vnd.android.package-archive`), forces `Content-Disposition:
  attachment`, and caches immutably.
- `location = /apk/latest.json` serves the metadata contract with `no-cache`
  and `Access-Control-Allow-Origin: https://__WEB_HOSTNAME__` (baked at image
  build by the same sed as the /web redirect) — the mobile web build at the web
  hostname is the single allowed cross-origin consumer: it fetches the public
  metadata to offer the APK download (GET-only, no credentials; no wildcard —
  least privilege; the `*.apk` downloads are navigations and need no CORS).
- `location = /apk/SHA256SUMS.txt` serves the release-zip checksums as
  `text/plain` with `no-cache`, the same least-privilege CORS header as
  `latest.json`, and `try_files $uri =404`. The exact match is **fail-closed**:
  without it the sums path falls through to the SPA fallback (`location /`),
  which answers HTTP 200 with `index.html` even when the file is missing —
  masking an updater failure as a confusing parse error.
- `location ~* ^/apk/.+\.zip$` serves the release ZIP archives
  (`slovo-propovedi-vX.Y.Z.zip`, `slovo-propovedi-tv-vX.Y.Z.zip`) consumed by
  the mobile app updater: `application/zip`, immutable caching mirroring the
  APK location, no `Content-Disposition` (the downloader, not a browser, reads
  them), and `try_files $uri =404` — **fail-closed** for the same reason as the
  sums location (without it a missing zip falls through to the SPA fallback and
  returns `index.html` with HTTP 200, masking the updater failure).
- The Dockerfile does **not** create `/usr/share/nginx/html/apk`; the systemd
  unit's read-only bind mount from `/slovo/landing/apk` creates the mountpoint
  automatically. **Do not COPY apk files into the image.**
- The dotfile-deny location (`location ~ /\.`) is deliberately the FIRST regex
  location so mid-copy partials (`/apk/.tmp-<pid>.apk`) and hidden files are
  never served by later-declared regexes.

## Screenshots serving

- Screenshots are **never committed to this repo**. `scripts/vps-refresh-screenshots.sh`
  polls the mobile repo's git tree (`assets/screenshots/`, branch `main`) twice
  daily via `slovo-landing-refresh-shots.timer` (04:30 / 16:30 UTC, randomized)
  and publishes verified PNGs + `manifest.json` into `/slovo/landing/screenshots`,
  bind-mounted read-only at `/usr/share/nginx/html/screenshots`.
- Every PNG is verified before publish: PNG magic bytes AND git-blob sha1
  (`sha1("blob <size>\0" + content)` must equal the tree sha). Filenames embed
  the blob sha prefix (`<stem>-<sha8>.png`) so nginx can cache them immutably.
- `manifest.json` is written LAST (the commit point) and is the gallery's
  contract: `fingerprint`, `updatedAt`, `sourceUrl`, `sourcePath`, `images`
  (each `{file, sha, size}`). The UI renders only from this manifest.
- The gallery must keep the credit line «Скриншоты: © 2026 Slovo.Propovedi,
  GPL-3.0-or-later» (REUSE.toml in the mobile repo covers `assets/**` as
  GPL-3.0-or-later).
- The dotfile-deny location also protects `/screenshots/.tmp-<pid>-*.png`
  mid-copy partials and the `.sync.lock` concurrency guard.

## VPS deployment & APK refresh

- `scripts/vps-deploy.sh` runs on the VPS as root (triggered by the release
  workflow over SSH). It pulls the published image (the release workflow
  builds/pushes it via the SSH builder), writes Traefik labels
  (apex + www hostnames, www→apex redirect), starts the container, installs the
  refresh systemd units, and triggers one initial refresh.
- **Boundary:** the script owns only the `slovo-landing` container, its
  `slovo-landing` network and the refresh units. Shared infra (Docker, the
  `slovo` user, the `slovo-constrained` buildx builder, Traefik and the
  `traefik` network) is owned by the external `slovo-propovedi-playbook`
  (`just setup-all`); the script only verifies it and fails fast if it is
  missing — it never auto-provisions it.
- `scripts/vps-refresh-apk.sh` runs on the VPS as the `slovo` user in a
  sandboxed unit, twice daily via `slovo-landing-refresh.timer` (04:30 / 16:30
  UTC, randomized). It fetches the latest mobile release from Forgejo
  (primary), then the GitHub mirror, verifies the
  archive (https-only downloads, zip-bomb bounds) and the **APK signing
  certificate** — `apksigner` must verify it and the signer digest must equal
  one of the digests in the `APK_SIGNER_SHA256` org variable (the mobile release
  key, also listed in the mobile repo's `public/.well-known/assetlinks.json`;
  public by nature, so a variable, not a secret). Comma-separated digests are
  accepted for a key rotation window. Fail-closed: a missing or malformed value
  aborts the refresh instead of skipping the check. A foreign-signed APK is
  never served from any source.
  It then atomically publishes `slovo-propovedi-vX.Y.Z.apk`, the release zips
  (`slovo-propovedi-vX.Y.Z.zip` + optional `slovo-propovedi-tv-vX.Y.Z.zip`) and
  `SHA256SUMS.txt` (for the mobile updater, which downloads the zip from the
  landing and verifies it against the sums — a release without the sums asset
  fails the source, fail-closed), then `latest.json` (written last, after every
  file it promises is in place). If the served version already matches the
  latest release (and its zips + sums are present on disk) it
  exits 0 early without re-downloading the ~30MB archive. A notes-only release
  (mobile OTA-only mode, no APK asset) also exits 0 with a clear log line —
  nothing to refresh, and it must not fall through to an older mirror release.
- The refresh script also publishes the **optional Android TV build**: when the
  release carries a second asset `slovo-propovedi-tv-vX.Y.Z.zip`, it goes
  through the same download path, zip-bomb bounds and pinned-signer check
  (`fetch_verified_apk` is shared by both assets) and lands as
  `slovo-propovedi-tv-vX.Y.Z.apk`; `latest.json` gains
  `tv: {filename, downloadUrl, size, sha256}`. No TV asset in the release means
  no `tv` field (phone flow unchanged, and the landing serves the regular APK
  to TV visitors). A present-but-invalid TV archive fails the whole refresh —
  a half-release (phone updated, TV missing) is never published. Recovery is
  release-side: delete the offending TV asset from the release (or wait for
  the next release); the next timer run publishes the phone APK and drops
  `tv` from `latest.json` automatically, while visitors keep the previously
  verified APK. The no-op
  early gate and the sha256 deep check both verify the TV half of the served
  state and the presence of the release zips + sums, so a release that starts
  shipping TV archives (or a served state from before zips were published)
  refreshes even when the phone version is already current. Old files are pruned per family
  (`slovo-propovedi-v*.apk` / `slovo-propovedi-tv-v*.apk` and the matching
  `*.zip` families; `SHA256SUMS.txt` is a single overwritten file, never pruned): a mixed glob would
  be harmless for the phone build — under `sort -V` every `tv` name sorts
  before every phone name (`t` < `v`, decided before any digit run), so the
  kept tail is always pure phone — but it would retain zero TV builds (all TV
  files prune from the front while stale phone files survive). Until the
  mobile workflow attaches the TV archive this path is a no-op.
- `scripts/vps-refresh-screenshots.sh` runs on the VPS as the `slovo` user in a
  sandboxed unit, twice daily via `slovo-landing-refresh-shots.timer` (same
  cadence). It polls the mobile repo git tree (Forgejo → GitHub; all
  URLs are baked from runner-provided repository coordinates and the mirror org
  variables), verifies each PNG, and atomically publishes the gallery +
  `manifest.json`. If the served fingerprint already matches the remote tree it
  exits 0 early without re-downloading or rewriting anything (stale files are
  still pruned, so the gallery self-heals).
- The screenshots bind mount (`/slovo/landing/screenshots` →
  `/usr/share/nginx/html/screenshots`, read-only) is added to the container
  unit by `vps-deploy.sh`, next to the `/apk` mount.
- The mobile repositories are public: both refresh scripts read releases and
  the git tree anonymously, so no API tokens are provisioned (a leftover
  `/slovo/landing/tokens` from older deploys is unused).
- Repository coordinates: the primary Forgejo URL/owner are provided by the
  runner (`GITHUB_SERVER_URL` / `github.repository_owner` — no org variable
  needed); `MIRROR_GITHUB_URL` (GitHub hosts are fixed,
  only its owner slug varies) and `MOBILE_REPOSITORY_NAME` remain Forgejo org
  variables shared with the mobile repo. The primary is a bare https origin
  plus a plain slug owner; the mirror travels as ONE https URL whose only
  path segment is the owner — validated identically by release.yml, the
  Dockerfile, the refresh scripts and the dev server. They reach the scripts via
  `/etc/default/slovo-landing` (written from runner-derived values on every
  deploy; the `REPOSITORY_URL`/`REPOSITORY_OWNER` *names* are kept for the env
  file and vps-deploy.sh) and the static site via build-time placeholders
  (`__REPOSITORY_URL__` etc. in index.html, main.js and the nginx CSP);
  `validate.mjs` rejects literal hosts/orgs in those files.
- Shared infra names (`TRAEFIK_NETWORK`, `TRAEFIK_SERVICE`, `BUILDX_BUILDER`)
  are org variables mirroring the playbook; `vps-deploy.sh` requires them (no
  hardcoded defaults).
- Both refresh units run with `User=slovo`, `EnvironmentFile=` (config is data,
  never sourced as shell — manual runs parse the same file without `eval`),
  `ProtectSystem=strict` + `ReadWritePaths=` of their own output dir only,
  `NoNewPrivileges`, an empty capability set and the usual `Protect*`/`Restrict*`
  options. `MemoryDenyWriteExecute` is intentionally off: `apksigner` is a JIT
  JVM. Packages (`curl`, `jq`, `unzip`, `apksigner`) are installed by
  `vps-deploy.sh` as root; the scripts only check for them.
- Traefik adds HSTS (`stsSeconds=31536000`, no `includeSubDomains`/preload —
  other subdomains belong to other services) via the `slovo-landing-hsts`
  middleware; nginx hides its version (`server_tokens off`).
- The refresh timer/units are installed by `vps-deploy.sh` and survive deploys
  (the script is copied into `$BASE_PATH`).

## Web-app fallback (`/web`)

- The landing links to the **relative** path `/web` (never the absolute URL),
  opening in a new tab (`target="_blank" rel="noopener"`). nginx answers it
  with a `302` redirect to the web app.
- The target hostname comes from `WEB_HOSTNAME` (Forgejo repo variable,
  required). Baking happens in the release build: release.yml validates the
  hostname shape and passes it to the Docker build — `--build-arg
  WEB_HOSTNAME=...` → Dockerfile `sed` replaces the `__WEB_HOSTNAME__`
  placeholder in nginx.conf at image build, with the `https://` prefix added
  at bake time. On the VPS `vps-deploy.sh` only re-validates the bare
  hostname and pulls the already-baked image → nginx serves
  `location = /web { return 302 https://<host>; }`.
- `WEB_HOSTNAME` (and `LANDING_HOSTNAME`) are **hostname-only** by contract:
  no protocol/scheme, no `://`, no path, no trailing slash, no port. The bare
  hostname charset (`[A-Za-z0-9.-]`, no leading/trailing `-`/`.`) makes the
  metacharacters that used to break sed/nginx — `& \ | ; " ' $` — structurally
  unrepresentable, so the old separate metacharacter guard is subsumed.
- Both hostnames are validated in `vps-deploy.sh` (`require_valid_hostname`,
  `LC_ALL=C` so the ranges are ASCII-deterministic in ru_RU.UTF-8) and
  re-guarded in the Dockerfile (empty/invalid value → BUILD failure), then
  `nginx -t` runs after the sed so a bad baked value fails loudly at BUILD
  time, never at runtime.
- `LANDING_HOSTNAME` (Forgejo repo variable, still required for Traefik labels)
  feeds the landing's own canonical URLs — `og:url`/`og:image` in index.html
  via the `__LANDING_HOSTNAME__` placeholder, `https://` prepended at bake time.
- The values are baked at **build time** because the container rootfs is
  read-only in production — runtime templating is not an option.
  The release build re-bakes the variables into the image on every tag, so a
  changed variable takes effect on the next release.
- `302` (not `301`) is deliberate: browsers must not pin the redirect forever,
  so a changed `WEB_HOSTNAME` applies immediately.

## Commit Convention

Conventional commits (enforced by `.husky/commit-msg`):

- `feat` - New feature
- `fix` - Bug fix
- `refactor` - Code change without feature/fix
- `docs` - Documentation only
- `style` - Formatting only
- `chore` - Maintenance tasks
- `build` - Build system changes
- `ci` - CI configuration changes
- `perf` - Performance improvements
- `revert` - Reverting changes

**Signoff (DCO) обязателен:** `git commit -s`. Максимальная длина заголовка —
100 символов.

## Code Style Guidelines

- **HTML/CSS/JS:** no inline `<script>` or `<style>` — the CSP is strict
  (`script-src 'self'; style-src 'self'`). All JS lives in `assets/js/main.js`,
  all CSS in `assets/css/main.css`.
- **No external runtime dependencies / CDN links** — the page must be 100%
  self-contained (fonts are committed as woff2).
- **JS (`main.js`):** vanilla, no frameworks. Guard clauses at the top of
  functions; parse the `latest.json` payload into trusted fields at the boundary
  (filename/downloadUrl are validated — the CTA must never point off-site).
- **nginx.conf / Dockerfile:** inline comments explain WHY, not WHAT.
- **Scripts (`.mjs`):** ESM (`import`), single quotes, no semicolons (match
  `bump-version.mjs`).

## Gotchas

1. **CSP forbids inline scripts/styles.** Never add `unsafe-inline`; keep all
   JS/CSS external. The QR is an `<img>` (or inline SVG element in HTML), which
   is fine.
2. **`bump-version.mjs` commits (`git commit -s`) AND tags (`git tag -a`)
   automatically.** Check `git diff --cached` before running; after, push
   manually with `git push --follow-tags origin main`. The script verifies the
   tag actually landed. It also rewrites the `?v=` cache-busting query on the
   css/js references in `index.html` and syncs the version in
   `package-lock.json` (root + `packages[""]`) — keep those references
   versioned.
3. **Stock nginx has no `.apk` MIME mapping** — the scoped `types { }` block in
   the `/apk` location is required or Android downloads will be served as
   `application/octet-stream`.
4. **`latest.json` is produced server-side** (not in this repo). The UI is built
   against its contract: `version`, `filename`, `size`, `sha256`, `date`,
   `downloadUrl`, `sourceUrl`, plus the optional `tv` object
   (`filename`, `downloadUrl`, `size`, `sha256`) that appears only when the
   release published the Android TV build. `main.js` validates it with the same
   regex family as the phone fields; absent `tv` is the pre-TV state (TV
   visitors get the regular APK), present-but-malformed fails closed. The hero
   CTA is three-way: Android TV → TV APK + TV icon + «Скачать APK для Android
   TV», other Android → phone APK + Android logo, non-Android → web version.
   TV detection is UA-based (`TV_UA_RE`: standalone `TV` — also inside
   `AndroidTV`/`Google TV` — `AFT\w*` Fire TV codes, `Bravia`, `Chromecast`,
   `SmartTV`, `MiTV`, `Mi Box`, `SHIELD TV/Android`, `Projector`) and can be
   overridden manually: `?target=tv|phone` is persisted in localStorage
   (`landing_target`) and wins at boot, and clicks on the alt-line APK links
   persist the chosen target for the next visit through a delegated listener on
   `#alt-links` (the current page keeps the CTA it booted with).
   The alt line under the CTA lists the remaining alternatives without ever
   duplicating the CTA artifact: desktop → «Скачайте APK» + «APK для Android
   TV» (lead «Хотите установить приложение на Android?»), Android TV →
   «Скачать APK для телефона» + web, other Android → «Скачать APK для Android
   TV» + web (lead «Также доступно:»). A TV/phone alternative appears only
   once `latest.json` confirms the `tv` field; until metadata loads (or if the
   fetch fails) the line degrades like the CTA — the desktop APK alternative
   keeps the releases-page fallback, Android shows just the web link. The
   static no-JS markup is the Android-phone variant with the TV link pointing
   at the releases page (`main.js` rebuilds the container for every platform).
5. **nginx `add_header` is not inherited** into a location that defines its own
   `add_header` — the security headers (incl. CSP) are repeated in every such
   location and must stay byte-identical (validate.mjs enforces this).
6. **The refresh script must never shadow `TMPDIR`** — it uses `WORKDIR` for its
   temp workspace so tools honouring the env var are not confused.
7. **`__WEB_HOSTNAME__`/`__LANDING_HOSTNAME__` and the repository placeholders
   (`__REPOSITORY_URL__`, `__REPOSITORY_OWNER__`, `__MIRROR_GITHUB_URL__`,
   `__MOBILE_REPOSITORY_NAME__`)
   are replaced at image build** — never commit a real hostname or org there; keep `/web` links
   relative. Both are hostname-only by contract (no protocol, path, trailing
   slash or port), and the bare-hostname charset makes the metacharacters that
   broke the old `WEB_APP_URL` scheme (`& \ | ; " ' $`) unrepresentable.
   `vps-deploy.sh` validates both via `require_valid_hostname` (`LC_ALL=C`),
   and the Dockerfile re-guards + runs `nginx -t` so a bad value fails at BUILD
   time, never at runtime. No defaults anywhere: the build ARGs are
   defaultless and enforced by the Dockerfile guard, and `vps-deploy.sh`
   requires both hostnames.
   Forgejo vars are `WEB_HOSTNAME` and `LANDING_HOSTNAME`.
