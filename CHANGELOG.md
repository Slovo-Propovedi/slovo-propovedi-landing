# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.11.0] - 2026-12-30

### Added

- Tv target detection and manual target memory
- Publish release zips and sums for the mobile updater

### Changed

- Share the alt apk download label const

### Fixed

- Validate sums rows cover the published zips
- Serve release zips with dedicated nginx location
- Serve sha256 sums with explicit nginx location
- Pin alt line ids in the validator

### Maintenance

- Update agents guide for sums location and tv target memory
- Drop codeberg mirror source
- Replace pinned ubuntu runs-on with ubuntu-latest
- Log the final push attempt failure too
- Skip buildx provenance attestation on image push
- Retry image push on registry rate limit

## [0.10.0] - 2026-12-14

### Added

- Serve apk metadata cross-origin to the web app
- Show all platform alternatives in the landing alt line
- Conditional tv download on the landing page
- Publish tv apk from mobile releases on the vps
- Live run link in remote job (port from mobile)
- Sync push mirrors before dispatch
- Run Renovate on GitHub-hosted runners
- Run checks on GitHub-hosted runners with local fallback

### Fixed

- Restrict apk metadata cors to the web app origin

### Maintenance

- Correct tv prune rationale and document tv asset recovery
- Bump forgejo runner to ubuntu-26.04
- Run full verification once as a dedicated final task
- Drop push_mirrors-sync step
- Extend CI wait window for hosted runner queue
- Fix workflow tool
- Use real MCP names in researcher example
- Remove dead exa/kagi MCP references

## [0.9.5] - 2026-11-04

### Maintenance

- Collapse per-mirror URL/org variables into owner-bearing URL
- Group ci/chore commits under maintenance in bump-version

## [0.9.4] - 2026-11-04

## [0.9.3] - 2026-10-26

### Added

- Read the pinned APK signer from APK_SIGNER_SHA256

### Changed

- Take repository and infra names from org variables

## [0.9.2] - 2026-10-26

### Fixed

- Verify APK signer, add Codeberg mirror, sandbox refresh units

## [0.9.1] - 2026-10-25

### Fixed

- Skip APK refresh on OTA-only releases

## [0.9.0] - 2026-10-24

### Added

- Probe release hosts adaptively for download links

### Changed

- Remove hardcoded hosts/URLs, require env vars with fail-fast

### Fixed

- Make bump-version independent of deployment env vars

## [0.8.1] - 2026-09-24

### Fixed

- Natural-sort screenshots gallery (client collator + sort -V in refresh)

## [0.8.0] - 2026-09-24

### Added

- Notify session when model failover activates
- Profile plugin with adaptive model failover
- Profile plugin with adaptive model failover

### Fixed

- Change reviewer model in opencode profile configs
- Bound failover error-body read to 2KB
- Pin markdown-defined subagents via frontmatter, not registry

## [0.7.0] - 2026-09-15

### Added

- Wire DOCS_HOSTNAME through the hostname-baking pipeline

## [0.6.3] - 2026-09-09

### Added

- Add <link rel=canonical> to index.html

## [0.6.2] - 2026-09-09

### Added

- Add sitemap.xml

## [0.6.1] - 2026-09-09

## [0.6.0] - 2026-09-08

### Added

- Prune dangling images and cap buildx cache after deploy

### Changed

- Make vps-deploy.sh verify infra instead of provisioning it

## [0.5.1] - 2026-09-05

### Fixed

- Reliable CTA icon swap on iOS/desktop and meta copy for web version

## [0.5.0] - 2026-09-05

### Added

- Platform-aware hero CTA (web version on iOS and desktop)

## [0.4.1] - 2026-09-05

### Fixed

- Address review nits — docs accuracy, BOM stripping, execFileSync, EOF newline

## [0.4.0] - 2026-09-05

### Added

- Local dev server with .env support replacing python http.server
- Drive /web and landing URLs from hostname env vars, open /web in new tab
- Add web-app fallback link via /web redirect (WEB_APP_URL)

### Fixed

- Harden WEB_APP_URL validation and add build-time nginx check

## [0.3.0] - 2026-09-01

### Added

- Brand identity, light/dark/system themes, and site polish

### Fixed

- Use the real app icon instead of the traced SVG

## [0.2.0] - 2026-09-01

### Added

- Screenshots gallery synced from mobile repo

### Fixed

- Harden screenshots validation, docs, and manifest-failure UX

## [0.1.0] - 2026-09-01

### Added

- Static landing page for the «Слово.Проповеди» Android app with direct APK download
- Self-hosted Cyrillic-capable typography (Unbounded display + Onest body) with latin/cyrillic subsets
- Ink-navy + gold manuscript-inspired theme with layered radial-gradient and grain atmosphere
- Staggered hero reveal animation (CSS-only, respects `prefers-reduced-motion`)
- Download metadata block populated from `/apk/latest.json` (version, size, date, SHA-256 with copy button)
- Android UA detection to switch CTA copy between «Установить приложение» and «Скачать APK»
- QR code block encoding `https://slovo-propovedi.ru` for on-phone download
- Feature cards, install instructions for Android 8+, and footer with docs/repo/license links
- nginx config with APK MIME mapping, security headers, and strict CSP (no inline scripts/styles)
- Dockerfile (nginx:alpine) with read-only `/apk` bind-mount placeholder and healthcheck
- Version bump script (`bump-version.mjs`) and QR regeneration script (`generate-qr.mjs`)

[0.11.0]: https://git.lightnode.ru/Slovo_Propovedi/slovo-propovedi-landing/src/tag/v0.11.0
[0.10.0]: https://git.lightnode.ru/Slovo_Propovedi/slovo-propovedi-landing/src/tag/v0.10.0
[0.9.5]: https://git.lightnode.ru/Slovo_Propovedi/slovo-propovedi-landing/src/tag/v0.9.5
[0.9.4]: https://git.lightnode.ru/Slovo_Propovedi/slovo-propovedi-landing/src/tag/v0.9.4
[0.9.3]: https://git.lightnode.ru/Slovo_Propovedi/slovo-propovedi-landing/src/tag/v0.9.3
[0.9.2]: https://git.lightnode.ru/Slovo_Propovedi/slovo-propovedi-landing/src/tag/v0.9.2
[0.9.1]: https://git.lightnode.ru/Slovo_Propovedi/slovo-propovedi-landing/src/tag/v0.9.1
[0.9.0]: https://git.lightnode.ru/Slovo_Propovedi/slovo-propovedi-landing/src/tag/v0.9.0
[0.8.1]: https://git.lightnode.ru/Slovo_Propovedi/slovo-propovedi-landing/src/tag/v0.8.1
[0.8.0]: https://git.lightnode.ru/Slovo_Propovedi/slovo-propovedi-landing/src/tag/v0.8.0
[0.7.0]: https://git.lightnode.ru/Slovo_Propovedi/slovo-propovedi-landing/src/tag/v0.7.0
[0.6.3]: https://git.lightnode.ru/Slovo_Propovedi/slovo-propovedi-landing/src/tag/v0.6.3
[0.6.2]: https://git.lightnode.ru/Slovo_Propovedi/slovo-propovedi-landing/src/tag/v0.6.2
[0.6.1]: https://git.lightnode.ru/Slovo_Propovedi/slovo-propovedi-landing/src/tag/v0.6.1
[0.6.0]: https://git.lightnode.ru/Slovo_Propovedi/slovo-propovedi-landing/src/tag/v0.6.0
[0.5.1]: https://git.lightnode.ru/Slovo_Propovedi/slovo-propovedi-landing/src/tag/v0.5.1
[0.5.0]: https://git.lightnode.ru/Slovo_Propovedi/slovo-propovedi-landing/src/tag/v0.5.0
[0.4.1]: https://git.lightnode.ru/Slovo_Propovedi/slovo-propovedi-landing/src/tag/v0.4.1
[0.4.0]: https://git.lightnode.ru/Slovo_Propovedi/slovo-propovedi-landing/src/tag/v0.4.0
[0.3.0]: https://git.lightnode.ru/Slovo_Propovedi/slovo-propovedi-landing/src/tag/v0.3.0
[0.2.0]: https://git.lightnode.ru/Slovo_Propovedi/slovo-propovedi-landing/src/tag/v0.2.0
[0.1.0]: https://git.lightnode.ru/Slovo_Propovedi/slovo-propovedi-landing/src/tag/v0.1.0
