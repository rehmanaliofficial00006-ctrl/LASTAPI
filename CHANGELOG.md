# Changelog — Abdul MD & ABDUL X TECH APIs (Phases 1–10)

## Phase 1 — Core Boot & Owner Hardening (`FINALMD-main`)
- **Pinned all dependencies (`package.json`):** Replaced every `"latest"` and `"*"` version with real pinned versions; pinned `"@whiskeysockets/baileys"` to `"npm:@itsliaaa/baileys@0.5.6"`.
- **Removed hardcoded owner fallback (`923079908206`):** Removed from `config.js`, `settings.js`, `lib/pairverify.js`, `lib/watchdog.js`, `lib/webadmin-ui.js`, `.env.example`, `RAILWAY_DEPLOY.txt`, and `test/bot-security.test.js`. `config.js` now validates `OWNER_NUMBER` and exits with a clear fatal error if missing or invalid.
- **Persistent storage & reconnects:** Updated `bot.js` (`settingsFile` via `resolveDataPath`, atomic saves, bounded exponential reconnect backoff) and `clean-session.js` (`resolveDataPath`).
- **Tests:** Updated existing test files for strict `OWNER_NUMBER` and added `test/phase1-core.test.js`. `lib/integrity.js` left untouched.

## Phase 2 — Groups & Channels (`FINALMD-main`)
- **WhatsApp LID & `participantAlt` compatibility:** Added `senderCandidates`, `participantAliases`, `resolveParticipant`, and `canonicalId` to `lib/utils.js`; upgraded `getGroupInfo`, `getTargets`, `bot.js`, `lib/antilink.js`, `lib/antispam.js`, `lib/anticall.js`, `lib/groups.js`, `lib/guard.js`, `lib/grouptools.js`, and `plugins/group/warn.js`.
- **Atomic `database/*.json` writes under `DATA_DIR`:** Created `lib/atomicjson.js` and migrated `lib/store.js`, `lib/jstore.js`, `lib/db.js`, `lib/groups.js`, `lib/survival.js`, `lib/adapter/dbshim.js`, `lib/i18n.js`, `lib/channelreact.js`, and group DB plugins (`cngroup.js`, `onlyadmingc.js`, `resettopaktif.js`, `notifmagma.js`).

## Phase 3 — Offline Content (`FINALMD-main`)
- **Broken paths & game bug fixes:** Fixed `lib/adapter/quiz.js` (`data/engine2/*.json` → `lib/adapter/data/*.json` + expiry guard + send-error cleanup), `plugins/game/quiz.js` (`.skip`/`.surrender` aliases), `lib/quizgame.js`, `lib/richgame.js` (`createSessions` TTL sweep/cap), `lib/hangman.js` (lowercase words), `lib/survival.js` (lowercased `FREE_CAT`/`ESSENTIAL`), `plugins/game/survival.js` & `bbsearch.js` (DATA_DIR atomic paths), `game-suitpvp-ans.hook.js`, `game-bom-ans.hook.js`, and `lib/adapter/rpg.js` (auto `st.save()`).
- **Duplicate trigger fixes:** Resolved critical Native-vs-Native collisions (`grouptools.js` `getnote` → `getgcnote`, `rpg-core.js` `makan` → `rpgmakan`, `qrkit.js` `qrwa` → `qrchat`) and added `scripts/audit-duplicates.js` + `test/phase23-core.test.js`.

## Phase 4 — Media & Missing Dependencies (`FINALMD-main`)
- **Replaced / Disabled missing packages:**
  - `canvas` → `@napi-rs/canvas` only (`lib/haimiya/lib/amNotifCard.js`).
  - `better-sqlite3` → kept JSON/`node:sqlite` fallback in `lib/kernel/lib/db/database.js`; rewrote `lib/ext/src/lib/haimiya-sqlite-store.js` to `node:sqlite` + atomic JSON fallback.
  - `puppeteer`, `puppeteer-core`, `puppeteer-extra`, `puppeteer-extra-plugin-stealth`, `puppeteer-screen-recorder`, `@sparticuz/chromium` → rewrote `lib/kernel/plugins/ai/dola.js` to FULLMDAPI `/api/aichat`; kept HTTP paths in `bypass.js` and `claudeshare.js`; disabled `recordweb.js`, `radarmbg.js`, and `JHICog` in `scraper.js` with clear user messages.
  - `abot-scraper` → rewrote `lib/ext/src/scraper/remini2.js` to `sharp`.
  - `bycf` → deleted dead `lib/ext/src/scraper/spotify.js`.
  - `@itsliaaa/starcore` → removed dead optional require in `lib/ext/src/connection.js`.
- **Media stack & Dockerfile:** Added `@ffprobe-installer/ffprobe` to `lib/ffpath.js`, offline bundled font fallback to `lib/canvasfont.js`, and `fontconfig fonts-dejavu-core fonts-liberation` + `fc-cache -f` to `Dockerfile`.

## Phase 5 — Network & API (`FINALMD-main` & `FULLMDAPI-main`)
- **API auth & endpoints:** Confirmed `ABDUL_API_KEY` (`x-api-key`) matches `FULLMDAPI-main/lib/core.js` and all 21 bot-called endpoints exist in `FULLMDAPI-main`; fixed Axios `baseURL` resolution in `lib/abdulapi.js`.
- **Shared HTTP helper & YouTube:** Added `lib/safefetch.js` (timeout, 1 retry, SSRF guard, `x-api-key`, provider fallback) and wired `YTDLP_PATH` in `lib/ytdlp.js`.
- **AI routing:** Routed `plugins/ai/chatgpt.js` and `dola.js` through `FULLMDAPI /api/aichat` (Gemini → Groq → OpenRouter) first.
- **Retired APIs replaced:** Removed `api.remove.bg` / `REMOVEBG_API_KEY` in favor of `PIXELAPI_KEY` across both repos; retired Google Custom Search in `FULLMDAPI-main/tools/search.js` (routes to DuckDuckGo).

## Phase 6 — Blue / White / Black UI Redesign (`FINALMD-main` & `FULLMDAPI-main`)
- Applied the exact Dark (`#000000` / `#0A0A0A` / `#141414` / `#1E6BFF`) and Light (`#FFFFFF` / `#F5F8FF` / `#0052FF`) palette, `"Inter"` font (`15px / 1.55`), `12px` card radius, `1px` borders, solid black/white headers with `2px` blue bottom border, focus outlines, reduced-motion support, and 360px mobile polish across `lib/webadmin-ui.js`, `lib/railway-server.js`, `public/index.html`, and `public/yt-cookies.html` with zero route/JS behavior changes.

## Phase 7 — New Features (`FINALMD-main`)
- Command health tracking & 10-fails/1h auto-disable (`lib/cmdstats.js`, `lib/webadmin.js`, `/admin` Commands tab).
- Command/category ON/OFF panel in `/admin` enforced in `bot.js`.
- Lite menu (`.menu lite` top 100 most-used commands) + full `.allmenu`.
- "Did you mean" top-3 command suggestions via `similarity` on prefixed unknown commands (`bot.js`).
- Per-group category settings via `.groupset` (`lib/groupset.js`, `plugins/group/groupset.js`).
- API key status (Set/Not Set, never revealing secrets) + live provider "Test" button in `/admin` (`APIs` tab).
- Throttled owner WhatsApp alerts (reconnect, crash restart, FULLMDAPI `/health` 3x fail; max 1/10 min) via `lib/owneralert.js` + `lib/watchdog.js`.
- Anti-ban per-user & per-group rate limiter via `rate-limiter-flexible` (`lib/ratelimit.js`, owner exempt, single warning per window).
- Validated backup restore with in-page confirmation & pre-restore snapshot (`lib/backup.js`, `/admin` System tab).
- Per-user language switch `.lang ur` / `.lang en` (`lib/userlang.js`, `plugins/info/lang.js`, `lib/i18n.js`).
- Added `test/phase7-features.test.js`.

## Phase 8 — WhatsApp Channel Integration (`FINALMD-main`)
- Added `lib/channelctx.js` (`DATA_DIR/channel-settings.json`, atomic writes, validation, seeding from `settings.js`, `channelContext()`).
- Added `/admin` `📢 Channel` tab (CRUD table, Default badge, in-page delete confirmation, instant toggles for View Channel button, Forwarded label, and Menu-only vs. All-replies scope).
- Added `btn.url()` (`cta_url`) `"📢 View Channel"` button and `channelContext()` in `lib/modernmenu.js` + `plugins/info/menu.js` + `lib/adapter/send.js`.
- Added `test/channel.test.js`.

## Phase 9 — No-Repeat Random Content + 100-Item Lists (`FINALMD-main`)
- Built `lib/norepeat.js` (per-command/per-chat shuffle bag with hard 10-item gap, atomic `DATA_DIR/norepeat.json`, 30-day pruning, `pickApi()` 50-item deduper).
- **Batch 1 (10 commands × 100 unique items each):** Created `lib/data/content/{lateefa,jokes,dadjokeur,roast,truth,dare,pickupline,riddleur,motivasi,scifact}.json`, migrated all 10 plugins + `lib/pack3500.js` + `plugins/game/quiz.js` to `norepeat.pick()`.
- Added `test/norepeat.test.js`.

## Phase 10 — Simple Clean Menu Look (`FINALMD-main`)
- Simplified `lib/haimiyamenu.js`, `lib/modernmenu.js`, and `plugins/info/menu.js`: removed all numbering (`00.`, `01.`, `151.`, `seqMap`), removed frame lines so `lib/fmt.js` `restyleFrames()` never rewrites bullets, standardized `𓍼 .cmd` A–Z lists with `↩️ .menu` footer, and added 150-command pagination with `"Next page ▶️"` / `"◀️ Prev page"` buttons.
- Added `test/menu-format.test.js`.

## Final Deliverables
- Added `FINALMD-main/scripts/check-plugins.js`.
- Finalized `.env.example` and `CHANGELOG.md` in both repositories.

## Voice Transcribe (Roman Urdu + English)
- **FINALMD-main:** Added reply-to-voice dual transcription (`voice transcribe`, `.voice transcribe`, `.voicetranscribe`, `.vt`, `.transcribe`, `.stt`) returning both **Roman Urdu** and **English** text in a single fast reply (`lib/voiceai.js`, `plugins/ai/voiceai.js`, `plugins/system/voicetranscribe-hook.js`, `test/voicetranscribe.test.js`). Supports quoted normal, view-once, ephemeral, and audio document messages.
- **FULLMDAPI-main:** Upgraded `POST /api/transcribe` (`server.js`, `tools/ai.js`, `lib/extapis.js`) with `dual: true` for single-round-trip Roman Urdu + English output (Groq Whisper Turbo + AI formatter, or single-call Gemini Audio fallback).
