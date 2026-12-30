/* Слово.Проповеди — landing page behaviour.
   Vanilla JS, no frameworks. Populates download metadata from /apk/latest.json
   and adjusts the hero CTA for the visitor's platform: Android TV visitors get
   the TV APK, other Android visitors the phone APK; iOS and desktop visitors
   get the web-app link. The alt line under the CTA lists the remaining
   platform-appropriate alternatives. */

'use strict'

/* --- Adaptive releases link: Forgejo → GitHub ---
   The static hrefs in index.html point at the Forgejo releases page, so
   no-JS visitors (and visitors whose probes all fail) get the primary host.
   At boot we probe each host in priority order and upgrade the release links
   to the first one that answers. A fetch that RESOLVES counts as responding:
   any HTTP status is fine (404 just means "no releases yet", the host is up);
   only network errors and timeouts are failures. */
// Repository coordinates reach these placeholders as Dockerfile build-args:
// the primary Forgejo URL/owner come from the runner (GITHUB_SERVER_URL,
// github.repository_owner — no org variable needed), the mirrors travel as ONE
// owner-bearing https URL each (the owner is the only path segment, so
// different owner spellings per host are natural) plus the repo name — all
// Forgejo org variables (see release.yml); the dev server substitutes the same
// placeholders from .env. GitHub's hosts are fixed.
const MOBILE_REPO = {
  forgejoUrl: '__REPOSITORY_URL__',
  forgejoOwner: '__REPOSITORY_OWNER__',
  githubUrl: '__MIRROR_GITHUB_URL__',
  name: '__MOBILE_REPOSITORY_NAME__',
}
const forgejoRepoPath = (url, owner) => `${url}/${owner}/${MOBILE_REPO.name}`
const forgejoReleaseApi = (url, owner) => `${url}/api/v1/repos/${owner}/${MOBILE_REPO.name}/releases/latest`

// A mirror URL carries its owner as the only path segment (one URL = one
// variable): origin and owner are parsed out of
// the variable at the boundary, so a host or owner rename stays a variable
// change, not a code change.
const parseHostedUrl = (url) => {
  const parsed = new URL(url)
  const owner = parsed.pathname.replace(/^\/+/, '').replace(/\/+$/, '')
  if (!owner) throw new Error(`mirror URL without owner path: ${url}`)
  return { origin: parsed.origin, owner }
}
const github = parseHostedUrl(MOBILE_REPO.githubUrl)

const RELEASES_FALLBACK_URL = `${forgejoRepoPath(MOBILE_REPO.forgejoUrl, MOBILE_REPO.forgejoOwner)}/releases`
const RELEASE_SOURCES = [
  {
    api: forgejoReleaseApi(MOBILE_REPO.forgejoUrl, MOBILE_REPO.forgejoOwner),
    page: RELEASES_FALLBACK_URL,
  },
  {
    api: `https://api.github.com/repos/${github.owner}/${MOBILE_REPO.name}/releases/latest`,
    page: `https://github.com/${github.owner}/${MOBILE_REPO.name}/releases`,
  },
]
const RELEASE_PROBE_TIMEOUT = 4000

// Current releases page; showNotice reads it at the moment the notice shows,
// so the message is correct whether loadRelease wins or loses the race.
let resolvedReleasesUrl = RELEASES_FALLBACK_URL

const $ = (id) => document.getElementById(id)

/* --- Parse the latest.json payload into trusted fields --- */
const APK_FILENAME_RE = /^[\w.\-]+\.apk$/
const APK_DOWNLOAD_URL_RE = /^\/apk\/[\w.\-]+\.apk$/
const SHA256_RE = /^[0-9a-f]{64}$/i

// Optional TV build. The release contract grows a `tv` object once the mobile
// workflow starts attaching the TV archive; absence is the pre-TV state and is
// not an error (the CTA then serves the phone APK to TV visitors too). A
// present-but-malformed object is a producer bug and fails closed like every
// other trusted field — the button must never point nowhere or off-site.
function parseTvArtifact(tv) {
  if (tv === undefined || tv === null) return null
  if (typeof tv !== 'object') throw new Error('latest.json: invalid tv')
  const { filename, size, sha256, downloadUrl } = tv
  if (typeof filename !== 'string' || !APK_FILENAME_RE.test(filename)) {
    throw new Error('latest.json: invalid tv.filename')
  }
  if (typeof size !== 'number' || size < 0) throw new Error('latest.json: invalid tv.size')
  if (typeof sha256 !== 'string' || !SHA256_RE.test(sha256)) throw new Error('latest.json: invalid tv.sha256')
  // Same trust chain as the phone URL: a same-origin /apk path or the derived
  // one; an absolute/foreign URL never reaches the DOM.
  const trustedDownloadUrl =
    typeof downloadUrl === 'string' && APK_DOWNLOAD_URL_RE.test(downloadUrl)
      ? downloadUrl
      : `/apk/${filename}`
  return { filename, size, sha256, downloadUrl: trustedDownloadUrl }
}

function parseRelease(data) {
  if (!data || typeof data !== 'object') throw new Error('latest.json: payload is not an object')
  const { version, filename, size, sha256, date, downloadUrl } = data
  if (typeof version !== 'string' || !version) throw new Error('latest.json: missing version')
  // filename is used verbatim as the download attribute and must never carry a
  // path separator or whitespace (trust-chain: the CTA points wherever it says).
  if (typeof filename !== 'string' || !APK_FILENAME_RE.test(filename)) {
    throw new Error('latest.json: invalid filename')
  }
  if (typeof size !== 'number' || size < 0) throw new Error('latest.json: invalid size')
  if (typeof sha256 !== 'string' || !SHA256_RE.test(sha256)) throw new Error('latest.json: invalid sha256')
  if (typeof date !== 'string' || Number.isNaN(Date.parse(date))) throw new Error('latest.json: invalid date')
  // downloadUrl must be a same-origin path under the /apk mount; anything else
  // (absolute URLs, other origins, non-strings) falls back to the derived path.
  const trustedDownloadUrl =
    typeof downloadUrl === 'string' && APK_DOWNLOAD_URL_RE.test(downloadUrl)
      ? downloadUrl
      : `/apk/${filename}`
  return {
    version,
    filename,
    size,
    sha256,
    date,
    downloadUrl: trustedDownloadUrl,
    tv: parseTvArtifact(data.tv),
  }
}

/* --- Pure formatters --- */
function formatSize(bytes) {
  return `${(bytes / (1024 * 1024)).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} МБ`
}

function formatDate(iso) {
  return new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })
}

/* --- Render metadata into the DOM --- */
function renderRelease(release) {
  // The artifact this visitor's button serves: Android TV gets the TV build
  // when the release publishes one (latest.json `tv`); every other visitor —
  // including a TV visitor while the release has no TV asset — gets the phone
  // APK. The metadata card describes the served artifact, so TV visitors see
  // the TV build's size/hash.
  const artifact = IS_TV && release.tv ? release.tv : release

  $('meta-version').textContent = release.version
  $('meta-size').textContent = formatSize(artifact.size)
  $('meta-date').textContent = formatDate(release.date)
  const sha = $('meta-sha256')
  sha.textContent = artifact.sha256
  sha.title = artifact.sha256

  // On Android the primary button is the APK download; on iOS/desktop the
  // alt-line below the button carries the APK links instead.
  if (IS_ANDROID) {
    const cta = $('download-btn')
    cta.href = artifact.downloadUrl
    cta.setAttribute('download', artifact.filename)

    // Now that the artifact is known, settle the Android CTA: the TV variant
    // only when the TV build is actually being served.
    applyAndroidCtaVariant(Boolean(IS_TV && release.tv))
  }

  // Alt line: every alternative that is NOT the artifact the CTA serves; the
  // TV build is offered only once latest.json confirms it.
  renderAltLine(release)

  // SHA copy is only meaningful once real metadata is rendered.
  $('sha-copy').disabled = false
}

/* --- Gentle notice when metadata cannot be fetched --- */
function showNotice(message) {
  const note = $('download-note')
  note.textContent = message
  note.hidden = false
}

/* --- Adaptive releases link resolution (see RELEASE_SOURCES above) --- */
async function probeReleaseHost(source) {
  const controller = new AbortController()
  // ~4s per source: enough for a slow host, short enough to move on quickly.
  const timer = setTimeout(function () { controller.abort() }, RELEASE_PROBE_TIMEOUT)
  try {
    await fetch(source.api, { cache: 'no-store', signal: controller.signal })
    return true
  } catch (error) {
    console.warn(error)
    return false
  } finally {
    clearTimeout(timer)
  }
}

function applyReleasesUrl(url) {
  resolvedReleasesUrl = url
  // Anchors still carrying the static fallback href: the «Другие версии»
  // button, the footer «Релизы» link, and download-btn only while latest.json
  // has not replaced it with the APK link (the non-Android CTA points at /web).
  document.querySelectorAll(`a[href="${RELEASES_FALLBACK_URL}"]`).forEach(function (link) {
    link.href = url
  })
}

async function resolveReleasesUrl() {
  for (const source of RELEASE_SOURCES) {
    if (await probeReleaseHost(source)) {
      applyReleasesUrl(source.page)
      return
    }
  }
  // All probes failed — keep the static primary fallback.
}

/* --- Platform detection (once at boot, reused in renderRelease) ---
   Android TV is Android plus a TV device token; UA sniffing is the only signal
   a static page has. Covered: Android TV UAs carrying "TV" as the device
   (wrapped or glued into AndroidTV), Fire TV model codes (AFTMM, AFTJM,
   AFTKA, AFTV2, ...), Sony Bravia, Chromecast / Google TV set-top boxes,
   SmartTV/MiTV/Mi Box vendor tokens, Nvidia Shield TV (SHIELD TV/Android — not
   the phone-class SHIELD Tablet) and UAs that self-identify as "Projector".
   Limits: a TV browser that spoofs a plain phone UA, and generic Android
   projectors without a token of their own, still fall through to the phone APK
   unless the visitor sets the manual target below; conversely, a phone UA that
   happens to carry one of these tokens would be served the TV build. */
const IS_ANDROID = /android/i.test(navigator.userAgent)
const TV_UA_RE = /\b(TV|AFT\w*|Bravia|Chromecast|Google\s?TV|Android\s?TV|SmartTV|MiTV|Mi\s?Box|SHIELD\s+(?:TV|Android)|Projector)\b/i
const UA_TV = IS_ANDROID && TV_UA_RE.test(navigator.userAgent)

/* --- Manual target with memory ---
   ?target=tv|phone makes the TV/phone choice explicit for undetectable
   devices (e.g. generic Android projectors) and persists it in localStorage
   so the next visit follows the same choice. A 'phone' override on a real TV
   is intentional — the user picked the phone link. localStorage is wrapped:
   some TV browsers block storage. */
const TARGET_STORAGE_KEY = 'landing_target'
const parseTarget = (value) => (value === 'tv' || value === 'phone' ? value : null)
const persistTarget = (target) => {
  try { localStorage.setItem(TARGET_STORAGE_KEY, target) } catch {}
}
const readStoredTarget = () => {
  try { return parseTarget(localStorage.getItem(TARGET_STORAGE_KEY)) } catch { return null }
}
const readTargetOverride = () => {
  const fromQuery = parseTarget(new URLSearchParams(location.search).get('target'))
  if (fromQuery) {
    persistTarget(fromQuery)
    return fromQuery
  }
  return readStoredTarget()
}
const TARGET_OVERRIDE = readTargetOverride()
const IS_TV = (TARGET_OVERRIDE ?? (UA_TV ? 'tv' : 'phone')) === 'tv'

const APK_LABEL = 'Скачать APK'
const TV_APK_LABEL = 'Скачать APK для Android TV'
const ALT_APK_LABEL = 'Скачайте APK'
const ALT_LEAD_DESKTOP = 'Хотите установить приложение на Android?'
const ALT_LEAD_ANDROID = 'Также доступно:'
const ALT_WEB = { label: 'Открыть веб-версию', href: '/web', external: true }

/* --- Android CTA variant: label + icon match the artifact the button serves ---
   `hidden` is toggled with toggleAttribute (not the .hidden property): as an
   IDL reflector it lives on HTMLElement and is not inherited by SVG elements,
   so a plain assignment would never reach the attribute the CSS guard matches. */
function applyAndroidCtaVariant(useTv) {
  $('download-btn-label').textContent = useTv ? TV_APK_LABEL : APK_LABEL
  $('icon-download').toggleAttribute('hidden', true)
  $('icon-android').toggleAttribute('hidden', useTv)
  $('icon-tv').toggleAttribute('hidden', !useTv)
}

/* --- Alt line: all platform-appropriate alternatives, CTA-deduplicated ---
   An alternative never repeats the artifact the CTA already serves, so each
   case reduces to the spec matrix (tv = latest.json `tv`, null while absent):

     desktop (CTA = web)  → «Скачайте APK» + tv ? «APK для Android TV» : —
     TV      (CTA = tv ? tv APK : phone APK) → tv ? «Скачать APK для телефона» : — + web
     phone   (CTA = phone APK) → tv ? «Скачать APK для Android TV» : — + web

   Before metadata arrives (and if the fetch fails entirely) the line degrades
   like the CTA: the desktop APK alternative keeps the releases-page fallback,
   and on Android the unconfirmed TV/phone alternative is simply not shown.
   Rebuilt with createElement/textContent only; the «·» separators (main.css)
   are aria-hidden — the links alone carry the meaning. */
const altApk = (label, artifact) => ({ label, href: artifact.downloadUrl, download: artifact.filename })

function altAlternatives(release) {
  const tv = release ? release.tv : null
  const alternatives = []
  if (IS_TV) {
    // The CTA serves the phone APK when no TV build exists, so the phone
    // alternative is only offered once the TV build is confirmed.
    if (tv) alternatives.push(altApk('Скачать APK для телефона', release))
    alternatives.push(ALT_WEB)
  } else if (IS_ANDROID) {
    if (tv) alternatives.push(altApk(TV_APK_LABEL, tv))
    alternatives.push(ALT_WEB)
  } else {
    // The CTA is the web version, so both APK builds are alternatives.
    alternatives.push(release
      ? altApk(ALT_APK_LABEL, release)
      : { label: ALT_APK_LABEL, href: resolvedReleasesUrl, download: '' })
    if (tv) alternatives.push(altApk('APK для Android TV', tv))
  }
  return alternatives
}

function renderAltLine(release) {
  const lead = $('alt-lead')
  const container = $('alt-links')
  if (!lead || !container) return

  lead.textContent = IS_ANDROID ? ALT_LEAD_ANDROID : ALT_LEAD_DESKTOP
  // Replacing the whole container also drops the static no-JS variant.
  container.textContent = ''
  altAlternatives(release).forEach(function (alt, index) {
    if (index > 0) {
      const sep = document.createElement('span')
      sep.className = 'alt-sep'
      sep.setAttribute('aria-hidden', 'true')
      sep.textContent = '·'
      container.appendChild(sep)
    }
    const link = document.createElement('a')
    link.href = alt.href
    link.textContent = alt.label
    if (alt.download) link.setAttribute('download', alt.download)
    if (alt.external) {
      link.target = '_blank'
      link.rel = 'noopener'
    }
    container.appendChild(link)
  })
}

/* --- Platform-aware CTA: swap button & alt-line for the visitor's platform --- */
function adjustCtaForPlatform() {
  // Conservative pre-metadata alt line on every platform (see altAlternatives):
  // the static no-JS markup is replaced before the first paint can rely on it.
  renderAltLine(null)

  // Static HTML is the Android/no-JS variant: the APK link already points the
  // right way, only the icon (and, on TV, the optimistic label) change here.
  if (IS_ANDROID) {
    applyAndroidCtaVariant(IS_TV)
    return
  }

  const btn = $('download-btn')
  const btnLabel = $('download-btn-label')
  const iconDl = $('icon-download')
  const iconWeb = $('icon-web')

  // Primary button → web-app link
  btn.href = '/web'
  btn.target = '_blank'
  btn.rel = 'noopener'
  btn.removeAttribute('download')
  btnLabel.textContent = 'Открыть веб-версию'
  // toggleAttribute (not the .hidden property) — see applyAndroidCtaVariant.
  iconDl.toggleAttribute('hidden', true)
  iconWeb.toggleAttribute('hidden', false)
}

/* --- Remember the manual target chosen via the alt-line APK links ---
   Delegated on the container (renderAltLine wipes its children, the container
   itself survives). The click only affects the next visit: the current page
   keeps the CTA it booted with. */
function setupTargetMemory() {
  const container = $('alt-links')
  if (!container) return
  container.addEventListener('click', function (event) {
    const link = event.target instanceof Element ? event.target.closest('a') : null
    if (!link) return
    const href = link.getAttribute('href') || ''
    if (href.includes('/slovo-propovedi-tv-')) persistTarget('tv')
    else if (href.includes('/apk/slovo-propovedi-v')) persistTarget('phone')
  })
}

/* --- Copy SHA-256 to clipboard with feedback --- */
function setupShaCopy() {
  const button = $('sha-copy')
  const sha = $('meta-sha256')
  if (!button || !sha) return

  // aria-live on the button itself: its text swaps between the label and the
  // feedback, so screen readers announce the change without a separate region.
  button.setAttribute('aria-live', 'polite')
  button.disabled = true

  button.addEventListener('click', async () => {
    const value = sha.title || sha.textContent
    try {
      await navigator.clipboard.writeText(value)
      button.textContent = 'Скопировано ✓'
    } catch {
      button.textContent = 'Ошибка'
    }
    setTimeout(() => {
      button.textContent = 'Копировать'
    }, 2000)
  })
}

/* --- Theme toggle --- */
function applyTheme(mode) {
  // Parse, Don't Validate: accept only known literals at the boundary.
  const parsed = (mode === 'light' || mode === 'dark' || mode === 'system')
    ? mode
    : 'system'
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches
  const theme = parsed === 'light' ? 'light'
    : parsed === 'dark' ? 'dark'
    : (prefersDark ? 'dark' : 'light')
  document.documentElement.dataset.theme = theme
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.content = theme === 'dark' ? '#000' : '#fff'
  const buttons = document.querySelectorAll('.theme-toggle button[data-mode]')
  buttons.forEach(function (btn) {
    btn.setAttribute('aria-pressed', String(btn.dataset.mode === parsed))
  })
}

function setupThemeToggle() {
  const buttons = document.querySelectorAll('.theme-toggle button[data-mode]')
  if (!buttons.length) return

  // Parse, Don't Validate: read localStorage once at boot; corrupt or
  // unknown values fall back to 'system'.
  let persistedMode = 'system'
  try {
    const stored = localStorage.getItem('theme-mode')
    if (stored === 'light' || stored === 'dark' || stored === 'system') {
      persistedMode = stored
    }
  } catch {}
  applyTheme(persistedMode)

  buttons.forEach(function (btn) {
    btn.addEventListener('click', function () {
      const mode = btn.dataset.mode
      persistedMode = mode
      try { localStorage.setItem('theme-mode', mode) } catch {}
      applyTheme(mode)
    })
  })

  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () {
    if (persistedMode === 'system') applyTheme('system')
  })
}

/* --- Boot --- */
async function loadRelease() {
  try {
    const response = await fetch('/apk/latest.json', { cache: 'no-store' })
    if (!response.ok) throw new Error(`latest.json: HTTP ${response.status}`)
    const release = parseRelease(await response.json())
    renderRelease(release)
  } catch (error) {
    // Keep the no-JS fallback href (releases page) and inform the visitor.
    showNotice(`Не удалось получить данные о версии. Скачайте APK со страницы релизов: ${resolvedReleasesUrl}`)
    console.warn(error)
  }
}

/* --- Parse the screenshots manifest into trusted fields --- */
const SCREENSHOT_FILE_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]*\.png$/
const SHA40_RE = /^[0-9a-f]{40}$/i
// The manifest order is not guaranteed natural (old manifests are lexicographic,
// and `sort -V` / ICU collation can disagree), so the gallery enforces natural
// order (…, 9, 10, 11) itself.
const SCREENSHOT_ORDER = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

function parseScreenshotsManifest(data) {
  if (!data || typeof data !== 'object') throw new Error('manifest.json: payload is not an object')
  const { images } = data
  if (!Array.isArray(images)) throw new Error('manifest.json: images is not an array')
  // Fail-closed: any malformed entry rejects the whole manifest so the gallery
  // never renders a file that could point outside the /screenshots mount.
  return images
    .map((entry, index) => {
      if (!entry || typeof entry !== 'object') throw new Error(`manifest.json: images[${index}] is not an object`)
      const { file, sha, size } = entry
      if (typeof file !== 'string' || !SCREENSHOT_FILE_RE.test(file)) {
        throw new Error(`manifest.json: images[${index}] invalid file`)
      }
      if (typeof sha !== 'string' || !SHA40_RE.test(sha)) {
        throw new Error(`manifest.json: images[${index}] invalid sha`)
      }
      if (typeof size !== 'number' || !Number.isFinite(size) || size <= 0) {
        throw new Error(`manifest.json: images[${index}] invalid size`)
      }
      return { file, sha, size }
    })
    .sort((a, b) => SCREENSHOT_ORDER.compare(a.file, b.file))
}

/* --- Caption map keyed by stem (may drift; the fallback always applies) --- */
const SCREENSHOT_CAPTIONS = {
  'about-screen': 'О приложении',
  'fullscreen-player': 'Плеер на весь экран',
  'history-screen': 'История прослушивания',
  'listen-screen-dark': 'Слушать (тёмная тема)',
  'listen-screen-white': 'Слушать (светлая тема)',
  'menu-in-fullscreen-player': 'Меню в полноэкранном плеере',
  'more-screen': 'Ещё',
  'playlist-in-bottomsheet': 'Плейлист в нижней панели',
  'playlist-screen-dark': 'Плейлист (тёмная тема)',
  'playlists-list-screen': 'Список плейлистов',
  'search-screen-dark': 'Поиск (тёмная тема)',
  'settings-screen': 'Настройки',
  'share-screen': 'Поделиться',
}

function screenshotSrc(file) {
  return `/screenshots/${file}`
}

function screenshotAlt(file) {
  // Manifest filenames are <stem>-<sha8>.png; strip the sha suffix to recover
  // the original stem the caption map is keyed by.
  const stem = file.replace(/-[0-9a-fA-F]{8}\.png$/, '')
  return SCREENSHOT_CAPTIONS[stem] || 'Скриншот интерфейса'
}

/* --- Render the gallery into the DOM (createElement/textContent only) --- */
function renderScreenshots(images) {
  const list = $('screenshots-list')
  if (!list) return
  const fragment = document.createDocumentFragment()
  for (const entry of images) {
    const li = document.createElement('li')
    li.className = 'screenshot-item'

    const frame = document.createElement('figure')
    frame.className = 'screenshot-frame'

    const img = document.createElement('img')
    img.className = 'screenshot-img'
    img.src = screenshotSrc(entry.file)
    img.alt = screenshotAlt(entry.file)
    img.loading = 'lazy'
    img.decoding = 'async'
    // Intrinsic size matches the mobile repo's canonical screenshot resolution
    // (assets/screenshots/*.png, 1080×2340) — update both if that ever changes.
    img.width = 1080
    img.height = 2340
    // Fade the frame in once the image is ready (reduced-motion handled in CSS)
    const reveal = () => frame.classList.add('is-loaded')
    img.addEventListener('load', reveal, { once: true })
    img.addEventListener('error', reveal, { once: true })

    frame.appendChild(img)
    li.appendChild(frame)
    fragment.appendChild(li)
  }
  list.appendChild(fragment)
}

/* --- Boot --- */
async function loadScreenshots() {
  try {
    const response = await fetch('/screenshots/manifest.json', { cache: 'no-store' })
    if (!response.ok) throw new Error(`manifest.json: HTTP ${response.status}`)
    renderScreenshots(parseScreenshotsManifest(await response.json()))
    // Gallery rendered — reveal the section and its nav link.
    const section = $('screenshots')
    const nav = $('nav-screenshots')
    if (section) section.hidden = false
    if (nav) nav.hidden = false
  } catch (error) {
    // Fail-closed: hide the whole section and its nav link so there is no empty
    // gallery or dead anchor when the manifest cannot be fetched.
    const section = $('screenshots')
    const nav = $('nav-screenshots')
    if (section) section.hidden = true
    if (nav) nav.hidden = true
    console.warn(error)
  }
}

adjustCtaForPlatform()
setupShaCopy()
setupThemeToggle()
setupTargetMemory()
loadRelease()
loadScreenshots()
// Non-blocking: links keep the static Forgejo fallback until a probe resolves.
resolveReleasesUrl()
