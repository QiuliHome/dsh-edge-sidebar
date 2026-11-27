# Changelog

All notable changes will be documented here. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), versioning: [SemVer](https://semver.org/).

## [2.0.0] - 2026-11-22

### Added
- Browser bridge: local HTTP service (127.0.0.1:65400) + extension polling
- `dsh-browser` CLI for DSH agents: `read / selection / click / fill / press / scroll / eval / tabs / open`
- Content script actions: page extraction (title/text/links/forms), click, form fill (React-compatible), key press, scroll, JS eval via `chrome.scripting`
- Side panel "Ask this page" button: reads the active tab into the DSH composer (clipboard fallback)
- Bridge status indicator in the side panel toolbar
- Bridge keep-alive alarm; auto-reconnect after Service Worker idle

### Changed
- Manifest v2.0.0: added `nativeMessaging` reserve, `scripting`, `webNavigation`, `<all_urls>` host permission
- Port auto-scan covers 49152-65535 plus common dev ports

### Fixed
- Tab targeting when the side panel has focus (3-level fallback)
- Content script first-injection retry (150 ms) — no more "read failed" on first use
- `[hidden]` CSS specificity overriding flex overlay
- Service Worker cold boot now restores auth and polling

## [1.0.0] - 2026-11-21

### Added
- Initial release: DSH Web GUI embedded in the Edge side panel
- Local session-cookie minting (HMAC-SHA256, same algorithm as the DSH server)
- `declarativeNetRequest` cookie injection for cross-site iframes and WebSocket handshakes
- Port auto-scan and one-minute health watch
- "Reference page" button (copy title+URL as Markdown)
