# Add AI Captain mode, CH-16 radio banter, and desktop voice radio

## Why

Battleship AI currently ships as a static browser game where both Classic and Submarine modes play exclusively against the deterministic built-in bot and the **AI** control beside the title remains **OFF** as a development placeholder. Adding an interactive **AI Captain** mode turns the terminal battleship experience into a lively naval radio duel (CH-16): a hybrid tactical LLM captain reacts to hits, sinks, and mines in character, banters with the player between shots, and supports Push-to-Talk voice commands with radio-filtered speech on desktop—while keeping per-match API costs near a few cents under strict server-side quotas and preserving offline `AI OFF` gameplay untouched.

## What Changes

- **Python FastAPI + SQLite backend service (same-origin single container):**
  - Replace the static-only Nginx runtime stage in `Dockerfile` with a lean Python 3.12/3.13 FastAPI + Uvicorn server (`server/`) that serves the Vite-built `dist/` frontend alongside `/api/*` endpoints from port `8080` (eliminating CORS complexity while keeping a single container in `compose.yaml`).
  - Persist zero-PII accounts, played AI matches, daily quota rollups, and append-only per-call AI telemetry in a single SQLite database (`data/battleship.db` via Python stdlib `sqlite3`) with four tables: `users`, `matches`, `usage_daily`, and `ai_calls` (recording call kind, model, prompt/cached/completion tokens, latency, candidate rank/tag, and repair/error status without storing prompts or PII).
  - When `AI_API_KEY` is unset, the server reports `ai_enabled: false` and the site operates identically to the offline `AI OFF` experience.
- **Lightweight zero-PII registration, counters, quotas, and LLM telemetry (M1):**
  - Provide callsign + passphrase registration and sign-in (`POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`) with no email, no tracking, and no password recovery—storing only `hashlib.scrypt` password hashes, signed `HttpOnly` session cookies, IP registration rate limits, and a hidden honeypot field.
  - Expose public community counters (`registered_captains`, `ai_matches_played`, counting matches once `moves_count >= 1`), personal daily quotas (`AI moves` and `Radio banter` tracked separately, resetting at `00:00 UTC`), global daily server budget, active model, average latency, account token usage, and personal `W – L` record against the AI Captain via `GET /api/ai/status`.
- **Hybrid AI Captain opponent & CH-16 radio banter (M1–M2):**
  - Upgrade the frontend opponent strategy contract (`src/strategy.ts`, `src/match.ts`) to support async resolution with `AbortSignal` cancellation and seamless, transparent fallback to `classicStrategy` on timeout, provider error, invalid output, or quota exhaustion.
  - Build a local tactical candidate selector in TypeScript that evaluates visible boards, `EnemyInventory`, and Submarine depth/mine state (treating checkerboard parity as a priority rather than a hard filter so 1-cell surface ships remain reachable) to send 5–8 diverse tagged legal candidates plus a summary of recent turn events (including damage to the AI's *own* vessels, never hidden player ship positions) to `POST /api/ai/move`.
  - Integrate an OpenAI-compatible LLM client defaulting to DeepSeek (`deepseek-flash` with `thinking: disabled`, strict JSON output, and bounded `max_tokens`), supporting two captain personalities (**Standard** and **Salty** playful PG-13 naval banter) and bilingual architecture (**EN** default, **RU** ready).
  - Add non-turn-consuming CH-16 radio banter (`POST /api/ai/chat`) with per-match and daily caps plus prompt-injection boundary rules, and a match completion endpoint (`POST /api/ai/match-end`) recording win/loss results and delivering a closing captain line.
- **Updated game UI, Command Post, and mobile text-only ergonomics (M1–M2):**
  - Replace the `#ai-info-button` placeholder with an interactive **AI OFF / ON** control opening either the **Login / Register** `<dialog>` (guests) or the **Command Post** `<dialog>` (signed-in users: master AI toggle, `Standard / Salty` tone, `EN / RU` language, desktop voice settings, daily quota progress bars, LLM & W/L stats, and community counters).
  - Add a compact **CH-16 Captain's Radio** strip (visible only when `AI ON`), inline desktop banter input, unified **Shot & Radio log**, and community counters in the footer without breaking existing compact desktop height budgets.
  - Keep mobile (`<= 48rem`) fully functional in **text-only AI mode** (compact 2-line radio strip, bottom-sheet Auth and Command Post dialogs, banter inside the collapsed command panel) with an explicit `Voice & radio audio: Desktop only` notice.
- **Desktop-only voice radio & bilingual expansion (M3–M4):**
  - Add Push-to-Talk (`🎙` button and `V` hotkey) with a two-step **Aim → Fire** safety protocol (`Bravo 5` locks target on the board → `Fire` executes; strict command-only `Bravo 5, Fire!` fires immediately while conversational chatter or negations mentioning coordinates route safely to banter; plus `Dive`, `Surface`, `Cancel`).
  - Synthesize nautical radio atmosphere on desktop via Web Audio API (bandpass 400–2800 Hz filter, squelch clicks, and Submarine sonar ping) paired with a pluggable `VoiceProvider` TTS interface (starting with English Kokoro WebGPU / Kokoro API in M3, then adding Russian prompts, Russian command parser `Браво 5 / Б 5` + `Огонь`, and cross-browser cloud STT/TTS adapters `/api/ai/transcribe` and `/api/ai/tts` in M4).
- **Explicitly out of scope:**
  - Voice input, TTS playback, or Web Audio radio synthesis on mobile viewports (`<= 48rem` / touch phones).
  - Email verification, OAuth/SSO, password reset flows, or storing any personal identifiable information (PII).
  - Changing Classic or Submarine gameplay rules, fleet compositions, mine mechanics, or degrading offline `AI OFF` play.
  - Production server provisioning, TLS/reverse-proxy configuration, secret management, and persistent Docker volume setup in external infrastructure repositories.
  - Standalone AI-vs-AI spectator mode, MCP game server, or cross-match opponent behavioral profiling.

## Capabilities

### New Capabilities

- `ai-access-and-quotas`: Zero-PII callsign/passphrase registration and session auth, SQLite persistence (`users`, `matches`, `usage_daily`, `ai_calls`), IP anti-abuse registration throttling, community counters (registered captains and played AI matches), per-user and global daily LLM quotas, personal `W – L` record, and per-call/aggregate LLM telemetry.
- `ai-captain-opponent`: Hybrid TypeScript tactical candidate engine paired with a FastAPI OpenAI-compatible LLM proxy (`deepseek-flash` default, `thinking: disabled`), strict legal-target enforcement, honest information boundaries, `Standard` and `Salty` personalities across `EN` and `RU`, async `Match` integration with `AbortSignal` and `classicStrategy` fallback, CH-16 radio banter without consuming turns, and match-end closing lines.
- `ai-mode-ui-and-radio`: Interactive `AI OFF / ON` header control, Auth `<dialog>`, logged-in Command Post `<dialog>` with LLM usage and community counters, live CH-16 radio strip and `Shot & Radio log`, text-only mobile (`<= 48rem`) layout with bottom-sheets and desktop-only audio notice, and desktop-only Push-to-Talk voice commands (`Bravo 5` → `Fire` / `Огонь`), Web Audio radio filter/squelch/sonar, and pluggable TTS (`EN` first, `RU` second).

### Modified Capabilities

*(None — no prior OpenSpec capabilities exist in `battleship-ai`.)*

## Impact

- **New Python backend (`server/`):** `server/app.py`, `server/config.py`, `server/db.py`, `server/auth.py`, `server/ai.py`, `server/prompts.py`, `server/voice.py`, `server/requirements.txt`, and automated backend test suite (`server/tests/`).
- **Frontend updates (`src/`, `index.html`, `src/style.css`):** `src/strategy.ts` (enhanced hybrid candidate generator + async strategy interface), `src/match.ts` (async opponent turn lifecycle, `AbortSignal`, streak pacing, `matchId`, fallback events), `src/aiClient.ts` (typed `/api/*` client), `src/radioAudio.ts` & `src/voice.ts` (desktop-only Web Audio radio filter, PTT recognition, `Aim -> Fire` EN/RU parser, `VoiceProvider`), `src/main.ts` (Auth/Command Post dialogs, CH-16 radio strip, banter input, unified log, footer counters), `index.html`, `src/style.css`, and `vite.config.ts` (local dev `/api` proxy).
- **Packaging & docs:** `Dockerfile` (Node 24 build stage + Python 3.12/3.13 FastAPI runtime stage), `compose.yaml` (local SQLite volume and optional env file), `.env.example`, `.gitignore` (`data/`, `.venv/`, `__pycache__/`), and `README.md`.
- **Design references:** Proposed vector UI mockups under `openspec/changes/add-ai-mode/references/`.
- **Verification:** Extended `node --test` TypeScript unit tests (`npm run check`), Python `pytest`/`unittest` backend & mocked-LLM test suite, Docker Compose runtime smoke test, and desktop/390px visual & keyboard accessibility checks.
