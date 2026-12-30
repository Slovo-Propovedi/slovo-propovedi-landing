#!/usr/bin/env node

// Validates the landing page is self-contained and consistent with the
// release contract. Pure Node, no dependencies. Run via `npm run validate`.
//
// Checks:
//   1. index.html — lang="ru", required element ids, static forgejo releases
//      fallback link (no-JS; assets/js/main.js upgrades it adaptively to
//      GitHub when probed), no external RESOURCE references,
//      cache-busting ?v= matching package.json, og:image + twitter:card meta.
//   2. assets/js/main.js exists and references latest.json.
//   3. QR + icon + og.png exist (icon.png and og.png verified as PNG by magic
//      bytes); fonts dir has >= 8 .woff2.
//   4. nginx.conf — APK MIME, caching, JSON, hidden-file deny FIRST, the
//      security headers REPEATED inside every add_header location, the CSP
//      strings byte-identical with form-action 'none', and the screenshots
//      image + manifest locations present with the right caching.
//   5. CHANGELOG.md has a section for the current package.json version.
//   6. package-lock.json exists and its version matches package.json.
//   7. assets/js/theme-init.js exists and index.html ships the
//      <meta name="color-scheme" content="light dark"> pre-paint hint.

import { readFileSync, existsSync, readdirSync } from 'node:fs'

const failures = []
const ok = (msg) => console.log(`✓ ${msg}`)
const bad = (msg) => {
  failures.push(msg)
  console.error(`✗ ${msg}`)
}

const read = (path) => readFileSync(path, 'utf-8')

// index.html is read by sections 1, 6 and 7 — read it once at the top.
const html = existsSync('index.html') ? read('index.html') : null

const SECURITY_HEADERS = [
  'X-Frame-Options',
  'X-Content-Type-Options',
  'Referrer-Policy',
  'Permissions-Policy',
  'Content-Security-Policy',
]

// Returns null when the location body repeats the full security-header set,
// otherwise a human-readable reason (add_header inheritance fix: nginx does
// not inherit server-level add_header into a location that defines its own).
function requiresHeaders(locationBody) {
  for (const header of SECURITY_HEADERS) {
    if (!locationBody.includes(header)) {
      return `missing security header ${header} (add_header inheritance fix)`
    }
  }
  return null
}

// --- 1. index.html ---
if (!html) {
  bad('index.html missing')
} else {
  if (!/<html[^>]*\blang="ru"/.test(html)) bad('index.html: missing lang="ru"')

  for (const id of ['download-btn', 'meta-version', 'meta-size', 'meta-date', 'meta-sha256', 'sha-copy', 'screenshots-list', 'alt-lead', 'alt-links']) {
    if (!new RegExp(`id="${id}"`).test(html)) bad(`index.html: missing id="${id}"`)
  }

  if (!html.includes('href="__REPOSITORY_URL__/__REPOSITORY_OWNER__/__MOBILE_REPOSITORY_NAME__/releases"')) {
    bad('index.html: missing forgejo releases fallback link (placeholder form)')
  }

  // No external resource references: src attributes and <link> href attributes
  // must be relative. Navigation <a href> links are not resources and are
  // allowed; rel="canonical" is a hint (not a fetched resource) and is an
  // absolute URL by definition — it uses the __LANDING_HOSTNAME__ placeholder.
  const srcs = [...html.matchAll(/\bsrc="([^"]+)"/g)].map((m) => m[1])
  const linkTags = [...html.matchAll(/<link\b[^>]*>/g)].map((m) => m[0])
  const linkHrefs = linkTags
    .filter((tag) => !/\brel="canonical"/.test(tag))
    .map((tag) => tag.match(/\bhref="([^"]+)"/)?.[1])
    .filter(Boolean)
  const external = [...srcs, ...linkHrefs].filter((u) => /^https?:\/\//.test(u))
  if (external.length > 0) {
    bad(`index.html: external resource link(s) found: ${external.join(', ')}`)
  }

  // Canonical URL — absolute https, home page, via the __LANDING_HOSTNAME__
  // placeholder (baked at image build alongside og:url).
  const canonical = html.match(/<link rel="canonical" href="([^"]+)">/)
  if (!canonical) {
    bad('index.html: missing <link rel="canonical">')
  } else if (canonical[1] !== 'https://__LANDING_HOSTNAME__/') {
    bad(`index.html: canonical must be https://__LANDING_HOSTNAME__/, got "${canonical[1]}"`)
  }

  // og:image must be an absolute https URL pointing at the committed og.png,
  // using the __LANDING_HOSTNAME__ placeholder (baked at image build).
  const ogImage = html.match(/<meta property="og:image" content="([^"]+)">/)
  if (!ogImage) {
    bad('index.html: missing og:image meta')
  } else if (!/^https:\/\/__LANDING_HOSTNAME__\/assets\/img\/og\.png$/.test(ogImage[1])) {
    bad(`index.html: og:image must be https://__LANDING_HOSTNAME__/assets/img/og.png, got "${ogImage[1]}"`)
  }
  if (!/<meta property="og:image:width" content="1200">/.test(html)) bad('index.html: missing og:image:width 1200')
  if (!/<meta property="og:image:height" content="630">/.test(html)) bad('index.html: missing og:image:height 630')
  if (!/<meta property="og:image:alt"/.test(html)) bad('index.html: missing og:image:alt')
  if (!/<meta name="twitter:card" content="summary_large_image">/.test(html)) {
    bad('index.html: missing twitter:card summary_large_image')
  }
}

// --- 2. main.js ---
if (!existsSync('assets/js/main.js')) {
  bad('assets/js/main.js missing')
} else if (!read('assets/js/main.js').includes('latest.json')) {
  bad('assets/js/main.js: does not reference latest.json')
}

// --- 3. images + fonts ---
for (const file of ['assets/img/qr.svg', 'assets/img/icon.png']) {
  if (!existsSync(file)) bad(`${file} missing`)
}
if (!existsSync('assets/img/icon.png')) {
  bad('assets/img/icon.png missing')
} else {
  // PNG magic bytes: 89 50 4E 47 0D 0A 1A 0A
  const head = readFileSync('assets/img/icon.png').subarray(0, 8)
  const isPng = Buffer.compare(head, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) === 0
  if (!isPng) bad('assets/img/icon.png: not a PNG (magic bytes mismatch)')
}
if (!existsSync('assets/img/og.png')) {
  bad('assets/img/og.png missing')
} else {
  // PNG magic bytes: 89 50 4E 47 0D 0A 1A 0A
  const head = readFileSync('assets/img/og.png').subarray(0, 8)
  const isPng = Buffer.compare(head, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) === 0
  if (!isPng) bad('assets/img/og.png: not a PNG (magic bytes mismatch)')
}
const woff2 = existsSync('assets/fonts')
  ? readdirSync('assets/fonts').filter((f) => f.endsWith('.woff2'))
  : []
if (woff2.length < 8) bad(`assets/fonts: expected >= 8 .woff2 files, found ${woff2.length}`)

// --- 4. nginx.conf ---
if (!existsSync('nginx.conf')) {
  bad('nginx.conf missing')
} else {
  const nginx = read('nginx.conf')

  for (const needle of [
    'application/vnd.android.package-archive',
    'immutable',
    'no-cache',
    'application/json',
    'deny all',
  ]) {
    if (!nginx.includes(needle)) bad(`nginx.conf: missing "${needle}"`)
  }

  // Extract every location block (closing brace at 4-space indent).
  const locations = [...nginx.matchAll(/location\s+([^{]+)\{([\s\S]*?)\n    \}/g)].map((m) => ({
    selector: m[1].trim(),
    body: m[2],
  }))
  if (locations.length === 0) bad('nginx.conf: no location blocks found')

  // add_header inheritance fix: the full security header set must be REPEATED
  // inside every location that declares its own add_header.
  const headerLocations = locations.filter((loc) => loc.body.includes('add_header'))
  if (headerLocations.length < 5) {
    bad(`nginx.conf: expected >= 5 locations with add_header, found ${headerLocations.length}`)
  }
  for (const loc of headerLocations) {
    const reason = requiresHeaders(loc.body)
    if (reason) bad(`nginx.conf: location ${loc.selector} ${reason}`)
  }

  // The eight CSP strings (server level + the seven repeating locations) must
  // be byte-identical and hardened with form-action 'none'.
  const cspStrings = [...nginx.matchAll(/add_header Content-Security-Policy "([^"]+)"/g)].map((m) => m[1])
  if (cspStrings.length !== 8) {
    bad(`nginx.conf: expected exactly 8 CSP strings (server + 7 locations), found ${cspStrings.length}`)
  } else {
    const [first, ...rest] = cspStrings
    if (rest.some((csp) => csp !== first)) {
      bad('nginx.conf: CSP strings are not byte-identical across server + locations')
    }
    if (!first.includes("form-action 'none'")) {
      bad("nginx.conf: CSP missing form-action 'none'")
    }
  }

  // Dotfile-deny must be the FIRST regex location so /apk/.tmp-*.apk,
  // /screenshots/.tmp-*.png and /assets/.secret.js are never served by
  // later-declared regexes.
  const denyIndex = nginx.indexOf('location ~ /\\.')
  const apkIndex = nginx.indexOf('location ~* ^/apk/')
  const shotsIndex = nginx.indexOf('location ~* ^/screenshots/')
  const assetIndex = nginx.indexOf('location ~* \\.(?:js|css|png|svg|ico|woff2)')
  if (denyIndex === -1) {
    bad('nginx.conf: dotfile-deny location (~ /\\.) not found')
  } else if (apkIndex === -1 || shotsIndex === -1 || assetIndex === -1) {
    bad('nginx.conf: apk, screenshots, or asset regex location not found')
  } else if (denyIndex > apkIndex || denyIndex > shotsIndex || denyIndex > assetIndex) {
    bad('nginx.conf: dotfile-deny location must appear BEFORE the apk, screenshots, and asset regex locations')
  }

  // Release zip location must serve application/zip, cache immutably and be
  // fail-closed (=404) so a missing archive never falls through to the SPA
  // fallback (index.html with HTTP 200). No attachment disposition: zips are
  // consumed by the app updater, not browsers.
  // Selector matching uses includes(): the block extractor can capture a
  // comment line containing the word "location" ahead of the real selector.
  const zipLoc = locations.find((loc) => loc.selector.endsWith('~* ^/apk/.+\\.zip$'))
  if (!zipLoc) {
    bad('nginx.conf: release zip location (~* ^/apk/.+\\.zip$) not found')
  } else {
    if (!zipLoc.body.includes('default_type application/zip;')) {
      bad('nginx.conf: release zip location missing default_type application/zip')
    }
    if (!zipLoc.body.includes('Cache-Control "public, max-age=31536000, immutable"')) {
      bad('nginx.conf: release zip location missing immutable Cache-Control')
    }
    if (!zipLoc.body.includes('try_files $uri =404;')) {
      bad('nginx.conf: release zip location must be fail-closed (try_files $uri =404)')
    }
    if (zipLoc.body.includes('Content-Disposition')) {
      bad('nginx.conf: release zip location must not set Content-Disposition')
    }
  }

  // Screenshots manifest location must exist and be served fresh (no-cache).
  if (!/location = \/screenshots\/manifest\.json \{[\s\S]*?Cache-Control "no-cache"/.test(nginx)) {
    bad('nginx.conf: screenshots manifest location missing no-cache')
  }

  // Screenshots image location must cache immutably (filenames embed the blob
  // sha, so a changed image is a new URL and old ones can be cached forever).
  const shotsImageLoc = locations.find((loc) => loc.selector.startsWith('~* ^/screenshots/'))
  if (!shotsImageLoc || !shotsImageLoc.body.includes('Cache-Control "public, max-age=31536000, immutable"')) {
    bad('nginx.conf: screenshots image location missing immutable Cache-Control')
  }
}

// --- 5 + 6. version consistency + cache-busting ---
if (!existsSync('package.json')) {
  bad('package.json missing')
} else {
  const pkg = JSON.parse(read('package.json'))

  if (!existsSync('CHANGELOG.md')) {
    bad('CHANGELOG.md missing')
  } else if (!read('CHANGELOG.md').includes(`## [${pkg.version}]`)) {
    bad(`CHANGELOG.md: missing section for version ${pkg.version}`)
  }

  if (!existsSync('package-lock.json')) {
    bad('package-lock.json missing')
  } else {
    const lock = JSON.parse(read('package-lock.json'))
    if (lock.version !== pkg.version) {
      bad(`package-lock.json: version ${lock.version} != package.json ${pkg.version}`)
    }
  }

  // Cache-busting: index.html must reference css/js with ?v=<package version>
  if (html) {
    for (const asset of ['/assets/css/main.css', '/assets/js/main.js', '/assets/js/theme-init.js']) {
      const ref = html.match(new RegExp(`${asset.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\?v=([0-9]+\\.[0-9]+\\.[0-9]+)`))
      if (!ref) {
        bad(`index.html: missing cache-busting ?v= on ${asset}`)
      } else if (ref[1] !== pkg.version) {
        bad(`index.html: ${asset} ?v=${ref[1]} != package.json version ${pkg.version}`)
      }
    }
  }
}

// --- 7. theme-init.js invariants ---
if (!existsSync('assets/js/theme-init.js')) {
  bad('assets/js/theme-init.js missing')
}

if (html) {
  if (!/<meta name="color-scheme" content="light dark">/.test(html)) {
    bad('index.html: missing <meta name="color-scheme" content="light dark">')
  }
}

// --- 8. Web-app fallback (/web redirect) + landing canonical URLs ---
// WEB_HOSTNAME is baked into nginx.conf at image build (Dockerfile sed, with
// https:// prepended); LANDING_HOSTNAME is baked into index.html's og:url and
// og:image. index.html links to the RELATIVE /web and opens it in a new tab.
// Both hostnames are validated as bare hostnames by vps-deploy.sh and
// re-guarded in the Dockerfile.
if (existsSync('nginx.conf')) {
  const nginx = read('nginx.conf')
  // Three consumers: the /web 302 redirect and the Access-Control-Allow-Origin
  // headers on /apk/latest.json and /apk/SHA256SUMS.txt — the web app origin is
  // the single allowed cross-origin consumer of the public metadata.
  const placeholderCount = (nginx.match(/__WEB_HOSTNAME__/g) || []).length
  if (placeholderCount !== 3) {
    bad(
      `nginx.conf: expected exactly 3 __WEB_HOSTNAME__ placeholders (/web redirect + 2 CORS headers), found ${placeholderCount}`
    )
  }
  if (!/location = \/web \{[\s\S]*?return 302 https:\/\/__WEB_HOSTNAME__;/.test(nginx)) {
    bad('nginx.conf: /web location must return 302 to https://__WEB_HOSTNAME__')
  }
  if (!/add_header Access-Control-Allow-Origin "https:\/\/__WEB_HOSTNAME__" always;/.test(nginx)) {
    bad('nginx.conf: latest.json CORS must allow only the baked web app origin (https://__WEB_HOSTNAME__)')
  }
  if (/Access-Control-Allow-Origin "\*"/.test(nginx)) {
    bad('nginx.conf: wildcard Access-Control-Allow-Origin must not return (least privilege)')
  }
  if (nginx.includes('WEB_APP_URL')) {
    bad('nginx.conf: stale WEB_APP_URL reference remains')
  }
}

if (!existsSync('Dockerfile')) {
  bad('Dockerfile missing')
} else {
  const dockerfile = read('Dockerfile')
  // ARGs must be declared WITHOUT defaults — the build must fail when a
  // hostname build-arg is absent, never assume a production host.
  if (!/^ARG WEB_HOSTNAME$/m.test(dockerfile)) {
    bad('Dockerfile: ARG WEB_HOSTNAME must be declared without a default')
  }
  if (/^ARG WEB_HOSTNAME=.+/m.test(dockerfile)) {
    bad('Dockerfile: ARG WEB_HOSTNAME must not have a default value')
  }
  if (!/^ARG LANDING_HOSTNAME$/m.test(dockerfile)) {
    bad('Dockerfile: ARG LANDING_HOSTNAME must be declared without a default')
  }
  if (/^ARG LANDING_HOSTNAME=.+/m.test(dockerfile)) {
    bad('Dockerfile: ARG LANDING_HOSTNAME must not have a default value')
  }
  if (!/^ARG DOCS_HOSTNAME$/m.test(dockerfile)) {
    bad('Dockerfile: ARG DOCS_HOSTNAME must be declared without a default')
  }
  if (/^ARG DOCS_HOSTNAME=.+/m.test(dockerfile)) {
    bad('Dockerfile: ARG DOCS_HOSTNAME must not have a default value')
  }
  if (!/RUN sed -i "s\|__WEB_HOSTNAME__\|\$\{WEB_HOSTNAME\}\|g" \/etc\/nginx\/conf\.d\/default\.conf && nginx -t/.test(dockerfile)) {
    bad('Dockerfile: missing sed RUN replacing __WEB_HOSTNAME__ in nginx.conf with nginx -t')
  }
  if (!/-e "s\|__LANDING_HOSTNAME__\|\$\{LANDING_HOSTNAME\}\|g"/.test(dockerfile)) {
    bad('Dockerfile: missing sed replacing __LANDING_HOSTNAME__')
  }
  if (!/-e "s\|__DOCS_HOSTNAME__\|\$\{DOCS_HOSTNAME\}\|g"/.test(dockerfile)) {
    bad('Dockerfile: missing sed replacing __DOCS_HOSTNAME__')
  }
  if (!dockerfile.includes('/usr/share/nginx/html/index.html /usr/share/nginx/html/robots.txt /usr/share/nginx/html/sitemap.xml')) {
    bad('Dockerfile: sed must target index.html, robots.txt and sitemap.xml')
  }
  // robots.txt and sitemap.xml also carry the __LANDING_HOSTNAME__ placeholder.
  if (!dockerfile.includes('COPY index.html robots.txt sitemap.xml /usr/share/nginx/html/')) {
    bad('Dockerfile: COPY must include index.html, robots.txt and sitemap.xml')
  }
  if (
    !dockerfile.includes('/usr/share/nginx/html/robots.txt') ||
    !dockerfile.includes('/usr/share/nginx/html/sitemap.xml')
  ) {
    bad('Dockerfile: sed must also bake __LANDING_HOSTNAME__ into robots.txt and sitemap.xml')
  }
  if (!dockerfile.includes('nginx -t')) {
    bad('Dockerfile: missing build-time nginx -t config check')
  }
  if (dockerfile.includes('WEB_APP_URL')) {
    bad('Dockerfile: stale WEB_APP_URL reference remains')
  }
}

// --- sitemap.xml + robots.txt Sitemap directive ---
if (!existsSync('sitemap.xml')) {
  bad('sitemap.xml missing')
} else {
  const sitemap = read('sitemap.xml')
  if (!sitemap.includes('<urlset')) {
    bad('sitemap.xml: must be a <urlset> sitemap')
  }
  const locs = [...sitemap.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1])
  if (locs.length === 0) {
    bad('sitemap.xml: no <loc> entries')
  }
  for (const loc of locs) {
    if (!/^https:\/\/__LANDING_HOSTNAME__\//.test(loc)) {
      bad(`sitemap.xml: <loc> must start with https://__LANDING_HOSTNAME__/ (got "${loc}")`)
    }
  }
  if (!locs.includes('https://__LANDING_HOSTNAME__/')) {
    bad('sitemap.xml: must list the home page https://__LANDING_HOSTNAME__/')
  }
}
if (existsSync('robots.txt')) {
  const robots = read('robots.txt')
  if (!/^Sitemap: https:\/\/__LANDING_HOSTNAME__\/sitemap\.xml$/m.test(robots)) {
    bad('robots.txt: missing "Sitemap: https://__LANDING_HOSTNAME__/sitemap.xml" line')
  }
}

if (html) {
  const webLinks = [...html.matchAll(/<a\b[^>]*href="\/web"[^>]*>/g)].map((m) => m[0])
  if (webLinks.length < 2) {
    bad(`index.html: expected 2 href="/web" links, found ${webLinks.length}`)
  }
  for (const link of webLinks) {
    if (!/\btarget="_blank"/.test(link)) bad('index.html: /web link missing target="_blank"')
    if (!/\brel="noopener"/.test(link)) bad('index.html: /web link missing rel="noopener"')
  }
  if (/https:\/\/slovo-propovedi\.ru/.test(html)) {
    bad('index.html: literal https://slovo-propovedi.ru URL remains (use __LANDING_HOSTNAME__ placeholder)')
  }
  if (/https:\/\/docs\.slovo-propovedi\.ru/.test(html)) {
    bad('index.html: literal https://docs.slovo-propovedi.ru URL remains (use __DOCS_HOSTNAME__ placeholder)')
  }
}

// --- 8b. Repository coordinates come from build args, never literals ---
// The coordinates are baked by the Dockerfile at image build: the primary
// Forgejo URL/org from the runner env (GITHUB_SERVER_URL /
// github.repository_owner, forwarded as build args by release.yml),
// MIRROR_GITHUB_URL and MOBILE_REPOSITORY_NAME from
// Forgejo org variables. A literal host or org in the served files would
// silently drift from the organisation settings.
const REPO_PLACEHOLDERS = [
  'REPOSITORY_URL',
  'REPOSITORY_OWNER',
  'MIRROR_GITHUB_URL',
  'MOBILE_REPOSITORY_NAME',
]
for (const file of ['index.html', 'assets/js/main.js', 'nginx.conf']) {
  if (!existsSync(file)) continue
  const text = read(file)
  if (/git\.lightnode\.ru|Slovo[_-]Propovedi|slovo-propovedi-mobile/.test(text)) {
    bad(`${file}: literal repository host/org/name remains (use the __REPOSITORY_*__ / __MIRROR_*__ placeholders)`)
  }
}
if (existsSync('nginx.conf') && !read('nginx.conf').includes("connect-src 'self' __REPOSITORY_URL__ https://api.github.com;")) {
  bad('nginx.conf: CSP connect-src must be the repository placeholders + https://api.github.com')
}
if (existsSync('Dockerfile')) {
  const dockerfile = read('Dockerfile')
  for (const name of REPO_PLACEHOLDERS) {
    if (!new RegExp(`^ARG ${name}$`, 'm').test(dockerfile)) {
      bad(`Dockerfile: ARG ${name} must be declared without a default`)
    }
    if (!dockerfile.includes(`-e "s|__${name}__|\${${name}}|g"`)) {
      bad(`Dockerfile: missing sed replacing __${name}__`)
    }
  }
}
// The deploy script only pulls the published image: it validates the baked
// hostnames (require_valid_hostname), but the build args live in release.yml.
if (existsSync('scripts/vps-deploy.sh')) {
  const deploy = read('scripts/vps-deploy.sh')
  for (const name of ['WEB_HOSTNAME', 'LANDING_HOSTNAME', 'DOCS_HOSTNAME']) {
    if (!deploy.includes(`require_valid_hostname ${name}`)) {
      bad(`scripts/vps-deploy.sh: missing require_valid_hostname invocation for ${name}`)
    }
  }
  if (deploy.includes('WEB_APP_URL')) {
    bad('scripts/vps-deploy.sh: stale WEB_APP_URL reference remains')
  }
  if (deploy.includes('--build-arg')) {
    bad('scripts/vps-deploy.sh: contains --build-arg — the image is built and pushed by release.yml; the deploy only pulls')
  }
}

// --- 8c. The release build passes every defaultless Dockerfile ARG ---
// The image is built and pushed by release.yml (buildx --push over SSH to the
// shared builder on the VPS). Every ARG the Dockerfile declares without a
// default — hostnames, repository coordinates and OCI_IMAGE_SOURCE — must be
// passed as --build-arg by that build step, or the placeholder sed bakes an
// empty value into the served files.
const RELEASE_WORKFLOW = '.forgejo/workflows/release.yml'
if (!existsSync(RELEASE_WORKFLOW)) {
  bad(`${RELEASE_WORKFLOW} missing`)
} else if (existsSync('Dockerfile')) {
  const release = read(RELEASE_WORKFLOW)
  const argNames = [...read('Dockerfile').matchAll(/^ARG ([A-Za-z_][A-Za-z0-9_]*)$/gm)].map((m) => m[1])
  const buildArgs = [...release.matchAll(/--build-arg ([A-Za-z_][A-Za-z0-9_]*)=/g)].map((m) => m[1])
  if (argNames.length === 0) {
    bad('Dockerfile: no defaultless ARG declarations found')
  }
  for (const name of argNames) {
    if (!buildArgs.includes(name)) {
      bad(`.forgejo/workflows/release.yml: build step is missing --build-arg ${name}= (Dockerfile ARG has no default)`)
    }
  }
  for (const name of new Set(buildArgs)) {
    if (!argNames.includes(name)) {
      bad(`.forgejo/workflows/release.yml: --build-arg ${name}= has no matching ARG in the Dockerfile (unknown build arg)`)
    }
  }
  if (!/--push\b/.test(release)) {
    bad('.forgejo/workflows/release.yml: build step must use buildx --push (vps-deploy.sh only pulls)')
  }
}

// --- 9. Local dev server ---
if (!existsSync('scripts/dev-server.mjs')) {
  bad('scripts/dev-server.mjs missing')
}

if (existsSync('package.json')) {
  const pkg = JSON.parse(read('package.json'))
  if (!pkg.scripts || !pkg.scripts.dev || !pkg.scripts.dev.includes('dev-server.mjs')) {
    bad('package.json: dev script must reference scripts/dev-server.mjs')
  }
}

if (!existsSync('.env.example')) {
  bad('.env.example missing')
} else {
  const example = read('.env.example')
  if (!example.includes('WEB_HOSTNAME')) bad('.env.example: missing WEB_HOSTNAME')
  if (!example.includes('LANDING_HOSTNAME')) bad('.env.example: missing LANDING_HOSTNAME')
  if (!example.includes('DOCS_HOSTNAME')) bad('.env.example: missing DOCS_HOSTNAME')
  for (const name of ['REPOSITORY_OWNER', 'MIRROR_GITHUB_URL', 'MOBILE_REPOSITORY_NAME']) {
    if (!example.includes(name)) bad(`.env.example: missing ${name}`)
  }
}

if (!existsSync('.gitignore')) {
  bad('.gitignore missing')
} else if (!/^\.env$/m.test(read('.gitignore'))) {
  bad('.gitignore: missing .env entry')
}

if (failures.length > 0) {
  console.error(`\nValidation failed (${failures.length} issue(s))`)
  process.exit(1)
}

console.log('\n✓ All checks passed')
