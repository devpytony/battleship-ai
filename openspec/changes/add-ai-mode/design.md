# Design: AI Captain Mode, CH-16 Radio Banter & Desktop Voice Radio

## Context

`battleship-ai` is a zero-runtime-dependency TypeScript + Vite terminal Battleship application supporting **Classic** (`10 × 10` surface) and **Submarine** (`3 × 10 × 10` depths with hidden mines and turn skips). Its deterministic engine (`src/game.ts`), match controller (`src/match.ts`), opponent strategy (`src/strategy.ts`), and dark nautical monospace UI (`src/style.css`) are intentionally minimal, accessible (`>= 44px` touch targets, full keyboard navigation, `<= 48rem` responsive mobile layout with bottom-sheet `<dialog>`), and tested with Node's native `node --test`.

The repository currently ships as static files served by Nginx (`Dockerfile`). This change introduces a lean **Python FastAPI + SQLite** backend (`server/`) serving both the static frontend and `/api/*` endpoints from one container, enabling a cost-controlled hybrid AI Captain opponent, zero-PII callsign accounts for player counters and quotas, CH-16 radio banter, and desktop-only voice radio.

See [proposal.md](proposal.md) for scope and the delta specifications under `specs/` for normative behavioral contracts.

## Goals / Non-Goals

**Goals:**
- Keep `AI OFF` 100% functional offline with zero login, zero API keys, and zero regressions to Classic or Submarine gameplay, tests, or compact desktop/mobile layouts.
- Deliver an engaging, reactive **AI Captain** powered by a hybrid architecture (TypeScript tactical candidate generator + Python FastAPI LLM proxy defaulting to `deepseek-flash` with `thinking: disabled`), keeping typical text-match API costs around ~\$0.006–\$0.012 under strict daily/global budget guards.
- Support zero-PII registration (`callsign` + `passphrase`) persisted in SQLite (`users`, `matches`, `usage_daily`, `ai_calls`) to track community counters, personal `W – L` history, daily quotas, and structured per-call LLM telemetry (tokens by call type, cache hits, latency, candidate rank, and repair/error rates).
- Support bilingual (`EN` default, `RU` secondary) captain personalities (`Standard` and `Salty`) and non-turn-consuming CH-16 radio banter.
- Deliver desktop-only voice radio (`🎙 PTT` / `V` hotkey, explicit `Aim → Fire` safety confirmation, Web Audio bandpass radio filter + squelch + sonar ping, pluggable `VoiceProvider` TTS) while keeping mobile cleanly text-only.
- Maintain a clean, idiomatic Python backend (`FastAPI`, `Uvicorn`, `httpx`, `Pydantic`, stdlib `sqlite3`/`hashlib.scrypt`/`hmac`) and zero new frontend runtime npm dependencies.

**Non-Goals:**
- Voice input, TTS playback, or Web Audio synthesis on mobile viewports (`<= 48rem` / touch devices).
- Email collection, OAuth, password recovery, or external databases (PostgreSQL/Redis).
- Re-implementing Battleship rules or fleet placement in Python (`src/game.ts` remains the single source of truth).
- Production server deployment, TLS termination, secret injection, or host-level Docker volume management outside this repository.

## Decisions

### 1. Single-Container Python FastAPI + Vite Static Architecture

- **Runtime Layout:**
  - `Dockerfile` uses a 2-stage build:
    1. `node:24-alpine` builds `dist/` via `npm ci && npm run build`.
    2. `python:3.13-slim` (or `python:3.12-slim`) installs `server/requirements.txt` (`fastapi`, `uvicorn[standard]`, `httpx`, `pydantic`, and `python-multipart` in M3/M4), copies `server/` and `/app/dist`, runs as a non-root user, and launches `uvicorn server.app:app --host 0.0.0.0 --port 8080`.
  - FastAPI mounts `/api/*` routes first and serves `dist/` as static files with `index.html` fallback on `/`.
  - Same-origin serving removes CORS configuration and lets `HttpOnly; SameSite=Lax` session cookies work reliably in both local Docker and production behind TLS.
- **Local Development:**
  - Add a minimal `vite.config.ts` with `server.proxy = { '/api': 'http://127.0.0.1:8080' }` so `npm run dev` and `uvicorn server.app:app --reload --port 8080` run cleanly side by side.
- **Graceful Disabled Mode:**
  - When `AI_API_KEY` is empty or unset, the server starts normally, serves the static game, returns `ai_enabled: false` from `GET /api/ai/status`, and returns `503 Service Unavailable` (`{ "error": "ai_disabled" }`) on AI action routes. The frontend displays `AI OFF` with a clear status note without errors.

### 2. Zero-PII Authentication, SQLite Schema & Quota Guardrails (`server/db.py`, `server/auth.py`)

- **Database Engine:** Python stdlib `sqlite3` pointed at `BATTLESHIP_DB_PATH` (default `./data/battleship.db`, WAL mode enabled, foreign keys on, automatic schema creation on startup).
- **Schema (4 tables):**

```sql
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL,
  username_norm TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  pref_tone TEXT NOT NULL DEFAULT 'standard',   -- 'standard' | 'salty'
  pref_lang TEXT NOT NULL DEFAULT 'en',         -- 'en' | 'ru'
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,                          -- client-generated UUID
  user_id INTEGER NOT NULL REFERENCES users(id),
  mode TEXT NOT NULL,                           -- 'classic' | 'submarine'
  tone TEXT NOT NULL DEFAULT 'standard',
  lang TEXT NOT NULL DEFAULT 'en',
  moves_count INTEGER NOT NULL DEFAULT 0,       -- counted in community total once >= 1
  banter_count INTEGER NOT NULL DEFAULT 0,
  result TEXT,                                  -- NULL | 'human' | 'computer'
  started_at TEXT NOT NULL,
  finished_at TEXT
);

CREATE TABLE IF NOT EXISTS usage_daily (
  user_id INTEGER NOT NULL REFERENCES users(id),
  day TEXT NOT NULL,                            -- YYYY-MM-DD (UTC)
  moves INTEGER NOT NULL DEFAULT 0,
  banter INTEGER NOT NULL DEFAULT 0,
  voice_calls INTEGER NOT NULL DEFAULT 0,
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  latency_ms_sum INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);

CREATE TABLE IF NOT EXISTS ai_calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,                     -- UTC ISO-8601 timestamp
  user_id INTEGER NOT NULL REFERENCES users(id),
  match_id TEXT,                                -- client match UUID when applicable
  call_kind TEXT NOT NULL,                      -- 'move' | 'chat' | 'match_end' | 'stt' | 'tts'
  mode TEXT,                                    -- 'classic' | 'submarine' | NULL
  tone TEXT,                                    -- 'standard' | 'salty' | NULL
  lang TEXT,                                    -- 'en' | 'ru' | NULL
  model TEXT NOT NULL,                          -- active configured model identifier
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  cached_prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  candidate_count INTEGER,                      -- move only: submitted legal candidates
  selected_candidate_rank INTEGER,              -- move only: 1-based rank (NULL if repaired/error)
  selected_candidate_tag TEXT,                  -- move only: chosen candidate tag
  selected_top_candidate INTEGER,               -- move only: 1 if clean rank-1 choice, 0 otherwise, NULL if repaired/error
  repaired INTEGER NOT NULL DEFAULT 0,          -- 1 if malformed JSON / out-of-list choice_id repaired
  status TEXT NOT NULL                          -- 'ok' | 'repaired' | 'upstream_error' | 'timeout'
);

CREATE INDEX IF NOT EXISTS idx_ai_calls_created_at ON ai_calls (created_at);
CREATE INDEX IF NOT EXISTS idx_ai_calls_match_id ON ai_calls (match_id);
```

- **Per-Call Telemetry Hygiene (`ai_calls`):**
  - Every upstream call (`move`, `chat`, `match_end`, plus `stt` and `tts` in M3/M4) appends one structured telemetry row to `ai_calls` alongside the atomic `usage_daily` rollup—storing **zero** raw prompts, banter messages, transcripts, or PII.
  - Extract cached input tokens when reported by OpenAI-compatible/DeepSeek responses (`usage.prompt_tokens_details.cached_tokens` or `usage.prompt_cache_hit_tokens`, defaulting to `0`).
  - **Honest decision attribution:** On `POST /api/ai/move`, `selected_candidate_rank` (1-based) and `selected_top_candidate` (`1` iff rank is `1`, `0` otherwise) are populated **only** when the model returns a valid `choice_id` from the submitted list (`status = 'ok'`, `repaired = 0`). When the backend repairs malformed JSON or an out-of-list `choice_id` by selecting `candidates[0]`, it records `repaired = 1`, `status = 'repaired'`, `selected_candidate_tag = candidates[0].tag`, and leaves `selected_candidate_rank = NULL` and `selected_top_candidate = NULL` so fallback repairs are never misattributed as genuine top-1 model choices.
  - Failed or timed-out upstream calls still append an `ai_calls` row (`status = 'upstream_error'` or `'timeout'`, measured `latency_ms`) while refunding the reserved `usage_daily` quota.

- **Auth Hygiene without Friction:**
  - Callsign validation: `^[A-Za-z0-9_-]{3,24}$`; uniqueness enforced on `username_norm = username.lower()`.
  - Passphrase validation: length `6..128` characters; hashed with `hashlib.scrypt` (`n=16384, r=8, p=1`, random 16-byte salt, verified with `hmac.compare_digest`).
  - Session token: compact signed payload (`user_id.issued_at.hmac_sha256`) signed with `SESSION_SECRET` (auto-generated ephemeral random secret with startup warning if unset in dev), stored in cookie `bs_session` (`HttpOnly`, `SameSite=Lax`, `Secure` when `COOKIE_SECURE=true`, 30-day `Max-Age`).
  - Anti-bot registration guard (no CAPTCHA): in-memory sliding-window IP limiter (`MAX_REGISTRATIONS_PER_IP_HOUR`, default `5`) plus an ignored hidden honeypot field (`website`) rejected silently/with `422` if filled.
- **Quota Accounting & Community Counters:**
  - Community counters:
    - `captains_count = SELECT COUNT(*) FROM users`
    - `matches_count = SELECT COUNT(*) FROM matches WHERE moves_count >= 1` (prevents empty `New match` restarts from inflating played matches).
  - Personal daily limits (UTC day):
    - `AI_USER_DAILY_MOVES` (default `150`)
    - `AI_USER_DAILY_BANTER` (default `20`, plus `AI_MATCH_MAX_BANTER = 15`)
    - `AI_USER_DAILY_VOICE` (default `60` for cloud STT/TTS calls in M3/M4)
  - Global daily safety ceiling across all users:
    - `AI_GLOBAL_DAILY_MOVES` (default `1000`)
    - `AI_GLOBAL_DAILY_BANTER` (default `200`)
    - `AI_GLOBAL_DAILY_VOICE` (default `300`)
  - Quota check + increment executes atomically inside a SQLite transaction (`BEGIN IMMEDIATE`) **before** calling the upstream LLM so concurrent tabs cannot race past the daily ceiling; if the upstream call fails with a network/5xx error, the reserved counter is refunded.

### 3. HTTP API Contract (`server/app.py`)

All API responses are JSON (`application/json`). Error responses share `{ "error": "<code_string>", "detail": "<human_readable>" }`.

| Endpoint | Auth | Purpose & Key Payload |
|---|---|---|
| `GET /api/ai/status` | Optional | Returns `{ ai_enabled, model, voice_cloud_enabled, community: { captains_count, matches_count }, global_quota: { moves_used, moves_limit, resets_at_utc, available }, user: null \| { username, captain_number, preferences: { tone, lang }, quota: { moves_used, moves_limit, banter_used, banter_limit, voice_used, voice_limit }, stats: { matches_played, wins, losses, avg_latency_ms, total_tokens } } }`. |
| `POST /api/auth/register` | Public | Body `{ username, password, website? }`. Returns `201` with updated status payload + `Set-Cookie: bs_session`. Errors: `409 username_taken`, `422 validation_error`, `429 rate_limited`. |
| `POST /api/auth/login` | Public | Body `{ username, password }`. Returns `200` with status payload + `Set-Cookie: bs_session`. Error: `401 invalid_credentials`. |
| `POST /api/auth/logout` | Optional | Clears `bs_session` cookie; returns `200 { ok: true }`. |
| `PATCH /api/ai/preferences` | Required | Body `{ tone?: 'standard'\|'salty', lang?: 'en'\|'ru' }`. Persists preferences on `users` and returns updated preferences. |
| `POST /api/ai/move` | Required | Body `{ match_id, mode, tone, lang, turn_number, streak_index, candidates: Candidate[], context: MoveContext }`. Returns `{ target: { row, col, depth? }, reply: string \| null, latency_ms, repaired: boolean, fallback: false, selected_candidate_rank: number \| null, selected_candidate_tag: string \| null, quota, match_moves }`. Errors: `401`, `422`, `429 user_quota_exceeded \| global_quota_exceeded`, `503 ai_disabled \| upstream_error`. |
| `POST /api/ai/chat` | Required | Body `{ match_id, mode, tone, lang, message (<= 240 chars), context: BanterContext }`. Returns `{ reply: string, latency_ms, quota }`. Never mutates turn order. |
| `POST /api/ai/match-end` | Required | Body `{ match_id, winner: 'human'\|'computer', tone, lang, summary }`. Updates `matches.result` & `finished_at` (idempotent if already finished) and returns `{ reply: string \| null, stats }`. |
| `POST /api/ai/transcribe` *(M4)* | Required | Multipart audio upload (`<= 6s`, `<= 512 KB`, `lang` hint) → returns `{ transcript: string, quota }`. |
| `POST /api/ai/tts` *(M3b/M4)* | Required | Body `{ text (<= 220 chars), lang, tone }` → returns `audio/mpeg` or `audio/wav` bytes (for Kokoro API / multilingual RU TTS). |

### 4. Hybrid Tactical Candidate Engine, Honest Information Boundary & Async `Match`

- **TypeScript Tactical Candidate Generator (`src/strategy.ts`):**
  - Keep `classicStrategy` intact and untouched for `AI OFF` and fallback.
  - Add pure helper `selectTacticalCandidates(enemyBoard, legalTargets, inventory, mode, random, maxCandidates = 8)` returning an ordered list of distinct legal `Candidate` entries:
    ```ts
    export type CandidateTag =
      | 'finish-line'      // extends 2+ aligned hits
      | 'finish-hit'       // adjacent to an unsunk hit
      | 'hunt-parity'      // parity/density priority weighted by surviving vessel lengths (soft priority, never hard filter)
      | 'probe-depth'      // unexplored depth in Submarine mode
      | 'mine-cautious'    // lower mine density layer / away from triggered mines
      | 'wildcard';        // valid exploratory cell for variety
    export type TacticalCandidate = Readonly<{
      id: string;          // e.g. "D:7" or "D:7@-1"
      target: Target;
      tag: CandidateTag;
      score: number;
    }>;
    ```
  - Every candidate is guaranteed to belong to `legalTargets`, ordered highest-priority first.
  - **Engine-rule awareness (`src/game.ts`):**
    - Because the surface fleet includes four 1-cell ships (`FLEET = [4, 3, 3, 2, 2, 2, 1, 1, 1, 1]`), checkerboard parity (`hunt-parity`) is strictly a **scoring priority** while ships of length `>= 2` remain on that layer—never a hard elimination filter. When only 1-cell surface ships survive (or parity cells are exhausted), search falls back smoothly across all legal open-water cells.
    - Because ships cannot touch orthogonally or diagonally, hunt scoring deprioritizes cells diagonally adjacent to any unsunk `hit` cell (sunk halos are already auto-marked as `miss` by `src/game.ts`).
    - In Submarine mode, check `inventory.ships` and `inventory.submarines`: once all submarines are sunk (`submarines` remaining `=== 0`), deprioritize submerged depths (`-1`, `-2`) where only hidden mines remain; once all surface ships are sunk, prioritize submerged layers.
- **Honest Information Boundary (`MoveContext`):**
  - The LLM receives ONLY:
    - `candidates` (5–8 legal targets with tags),
    - compact counts (`human_vessels_left`, `ai_vessels_left`, `enemy_inventory` visible to AI, `mode`, `turn_number`),
    - `recent_events` describing **what just happened to the AI's own ships or public shots** (e.g., `"Human hit your 4-cell battleship (3 hull cells intact)"`, `"Human sunk your 2-cell submarine on Deep"`, `"Human triggered your mine on Shallow"`, `"Human missed 3 times in a row"`),
    - last `<= 4` short radio exchanges from this match for continuity.
  - The LLM **never** receives hidden human ship or mine coordinates.
  - Note: in `src/game.ts`, add a read-only helper (e.g., `lastDefenseEvent(player)` or derive from `ownBoard('computer')` ship lengths on the affected cell) so the frontend can report which of the *AI's own* vessels was hit without ever exposing human fleet positions.
- **Server-Side Legal Target Validation:**
  - `POST /api/ai/move` validates that the model's returned `choice_id` matches one of the submitted `candidates[].id`. If the model outputs malformed JSON or an unknown ID, the backend retries at most once (or falls back deterministically to `candidates[0]` and marks `repaired: true`), and if the upstream request times out (`AI_TIMEOUT_SECONDS`, default `10s`) or fails, the frontend falls back seamlessly to `classicStrategy` and posts a clear notice in the CH-16 strip (`"Radio silence. Switching to autopilot for this shot."`).
- **Async `Match` & Hit-Streak Pacing (`src/match.ts`):**
  - Generalize `Strategy` to allow synchronous or asynchronous resolution:
    `type StrategyResult = Target | { target: Target; reply?: string | null; meta?: MoveMeta }`.
    `type AsyncStrategy = (ctx: StrategyContext, signal: AbortSignal) => Promise<StrategyResult> | StrategyResult`.
  - Starting a `New match`, toggling `AI OFF`, or changing mode immediately aborts any in-flight `AbortController`, ensuring stale network responses can never fire into a new match.
  - While waiting for an AI shot, `Match` exposes `aiThinking: boolean` so UI renders `"Receiving transmission..."` and keeps board inputs locked until the shot resolves.
  - **Hit-streak pacing:** `streak_index` counts consecutive shots in the same AI turn (`0, 1, 2, ...`). On `streak_index === 0` or on a sink/mine/miss, full radio banter/TTS plays; on intermediate chained hits (`streak_index >= 1` while still hitting), the prompt instructs an ultra-brief phrase (`<= 4 words` or `reply: null`) so 3–4 hit chains stay brisk and affordable.

### 5. LLM Provider Integration & `Standard` / `Salty` Prompts (`server/ai.py`, `server/prompts.py`)

- **Provider Configuration (OpenAI-compatible via `httpx.AsyncClient`):**
  - Defaults: `AI_BASE_URL=https://api.deepseek.com/v1`, `AI_MODEL=deepseek-flash`, `AI_DISABLE_THINKING=true`.
  - Request body includes `response_format: { "type": "json_object" }`, `max_tokens: 110` (moves) / `90` (banter), `temperature: 0.7`, and when `AI_DISABLE_THINKING=true`, `thinking: { "type": "disabled" }` to avoid hidden reasoning latency and output token inflation.
  - Switching to OpenRouter (`https://openrouter.ai/api/v1`) or another model requires only env changes, zero code edits.
- **Personalities & Prompt Injection Guard:**
  - Static system prompt prefix stays invariant per `(tone, lang)` to maximize DeepSeek automatic **prompt caching**.
  - **`Standard` tone:** composed naval tactician, crisp dry wit, nautical terminology, `<= 160` characters per reply.
  - **`Salty` tone:** fiery, competitive sea-dog captain—playful PG-13 mild profanity allowed in character (e.g., EN: *"Son of a gun, right through my flagship!"*, *"Damn it, watch those mines!"*; RU: *«Ааа, падла, ты зачем мне в четырёхпалубник попал?!»*, *«Чёрт, прямо в подлодку!»*), strictly forbidding slurs, hate speech, personal attacks, or explicit sexual/violent content.
  - **Prompt injection guard (for `POST /api/ai/chat`):** player banter is wrapped explicitly as untrusted radio chatter (`<player_radio>...</player_radio>`). System instructions state that the player may bluff or taunt, but can never change game rules, reveal system prompts, reveal AI ship coordinates, or execute non-game tasks; out-of-character requests get an in-character naval brush-off.
  - Strict JSON schemas:
    - Move response: `{ "choice_id": "D:7@-1", "reply": "Short radio line in target language" }`
    - Chat response: `{ "reply": "Short radio line in target language" }`

### 6. UI Architecture & Desktop-Only Voice Radio

- **Visual Continuity (`src/style.css`):**
  - Reuse all existing CSS variables and tokens (`#0c121a`, `#101923`, `#151d26`, `#151f2b`, `#405267`, `#85cefa`, `#ffc284`, `#ffa4a4`, `#d7bcff`, `#8adfd4`) plus `#6ee7b7` for the active `AI ON` indicator.
  - When `AI OFF`, the new radio strip and PTT controls remain `hidden` (zero height impact on the existing game).
  - When `AI ON` on desktop, keep the CH-16 radio strip strictly single-line/compact (`<= 2.75rem`) and adjust `--board-height-reserve` in `@media (width > 48rem) and (max-height: 60rem)` so both 10×10 boards remain visible on laptop screens.
- **Unified `Shot & Radio log`:**
  - Extend the existing right-hand `Shot history` list (`#history`) so AI turns show the captain's short quote indented under the shot, and free-form banter exchanges appear inline as timestamped `CH-16` entries.
- **Auth `<dialog>` & Command Post `<dialog>`:**
  - Follow `#new-match-dialog` structure, Escape/backdrop/focus-return semantics, and mobile bottom-sheet styling (`@media (max-width: 48rem)`).
  - Footer (`site-footer`) appends `<N> captains · <M> AI matches` when the backend status is reachable.
- **Desktop-Only Voice Radio (`src/voice.ts`, `src/radioAudio.ts`) — M3 & M4:**
  - **Platform gate:** Voice UI (`🎙 Hold [V]` PTT button, `🔊/🔇` mute, `↻` replay, voice selector in Command Post) is active **only** on desktop viewports (`matchMedia('(min-width: 48.0625rem) and (pointer: fine)')`). On mobile (`<= 48rem` or coarse pointer), voice controls are omitted from gameplay and Command Post shows `"Voice & radio audio: Desktop only. Text AI Captain & banter work normally on mobile."`
  - **Two-Step Aim → Fire Voice Command Parser (`parseVoiceCommand(transcript, mode, lang)` — pure & unit-tested):**
    - Normalizes case, punctuation, NATO phonetic (`Alpha`..`Juliett`), raw letters (`A`..`J`), Russian equivalents (`Альфа`/`А`, `Браво`/`Б`, ..., `Джульетта`/`Ж`/`Й`, `1..10`), optional short radio fillers (`target`, `aim`, `lock`, `at`, `on`, `please`, `цель`, `на`, `по`), depth keywords (`surface`/`поверхность`, `shallow`/`мелководье`, `deep`/`глубина`, `dive`/`глубже`, `level up/down`/`всплытие`), fire keywords (`fire`/`shoot`/`огонь`/`пли`), cancel keywords (`cancel`/`отмена`), and negation markers (`don't`, `do not`, `not`, `never`, `no`, `не`, `отставить`).
    - **Strict command-only matching (anti-accidental-fire guardrail):** Because a single PTT channel serves both firing orders and free-form banter, command intents (`aim`, `aim-and-fire`, `fire-locked`, `depth`, `cancel`) match **only** when the entire utterance (after removing punctuation and short radio fillers) contains strictly valid command tokens and **zero** negation markers or extra conversational words. Any sentence, joke, bluff, or negation that happens to mention a coordinate or `"fire"` (e.g., `"No way my sub is at Bravo 5, fire away!"`, `"Don't fire at Alpha 1"`, `"Я точно не на Браво 5, огонь слабый"`) MUST fall through to `{ kind: 'banter', text }` without firing or mutating the locked target.
    - Returns typed discriminated union:
      - `{ kind: 'aim', target }` → command-only target phrase (`"Bravo 5"`, `"Target Deep Bravo 5"`, `"Браво 5"`) locks target via `selectTarget` + plays target-lock beep; waits for `Fire` / `Огонь` (or click).
      - `{ kind: 'aim-and-fire', target }` → command-only target + fire phrase (`"Bravo 5, fire!"`, `"Deep, Charlie 4, fire"`, `"Браво 5, огонь!"`) aims and fires immediately.
      - `{ kind: 'fire-locked' }` → command-only `"Fire"` / `"Огонь"` fires the currently locked target (or notices `"No target locked"`).
      - `{ kind: 'depth', step }` / `{ kind: 'cancel' }` → command-only depth or cancel orders.
      - `{ kind: 'banter', text }` → all conversational speech routed to `POST /api/ai/chat`.
  - **Web Audio API Radio Effect (`src/radioAudio.ts`):**
    - Keep `src/radioAudio.ts` cleanly decoupled from Battleship rules and DOM state (exposing a pure Web Audio radio-effect chain and cue triggers) so the audio pipeline remains self-contained and reusable.
    - Decoded TTS `AudioBuffer` routes through `BiquadFilterNode` (`bandpass`, `frequency = 1500 Hz`, `Q = 1.2`) + subtle `WaveShaperNode` soft clip + synthesized 60 ms white-noise squelch burst on TX open/close + 900 Hz sonar ping on Submarine depth change.
    - Respects a quick `🔊 / 🔇` mute toggle and `prefers-reduced-motion` / user gesture unlock (`AudioContext.resume()`).
  - **`VoiceProvider` Abstraction:**
    - `STTProvider`: M3 uses desktop `Web Speech API` (`SpeechRecognition` with EN/RU `lang` switch and clean unavailable notice in unsupported browsers like Firefox); M4 adds `CloudSTTProvider` (`MediaRecorder` `<= 6s` → `POST /api/ai/transcribe`) for Firefox and higher accuracy on Russian/short letters.
    - `TTSProvider`: M3 supports `BrowserKokoroProvider` (optional desktop WebGPU Kokoro-82M for EN at \$0) or `CloudTTSProvider` (`POST /api/ai/tts` → Kokoro API for EN, \$0.004/match) with instant fallback to `SpeechSynthesisProvider`; M4 plugs a multilingual TTS backend into `POST /api/ai/tts` for Russian.

### 7. Proposed Visual References (not live screenshots)

- [Auth Dialog — Login / Create Callsign modal on desktop](references/ai-auth-dialog-desktop.svg)
- [Command Post — Logged-in controls, LLM quotas, telemetry & community counters](references/ai-command-post-desktop.svg)
- [Live Match (Desktop · AI ON) — CH-16 radio strip, PTT Aim→Fire bar, banter & log](references/ai-mode-desktop.svg)
- [Mobile 390px — Text-only AI Captain, bottom-sheet Command Post & desktop-only voice notice](references/ai-mode-mobile-390.svg)

### 8. Environment Variables & Budget Guardrails (`.env.example`)

```dotenv
# LLM Provider (OpenAI-compatible; defaults to DeepSeek)
AI_API_KEY=
AI_BASE_URL=https://api.deepseek.com/v1
AI_MODEL=deepseek-flash
AI_DISABLE_THINKING=true
AI_TIMEOUT_SECONDS=10

# Auth & Storage
SESSION_SECRET=change-me-in-production
COOKIE_SECURE=false
BATTLESHIP_DB_PATH=./data/battleship.db

# Budget & Abuse Guards
AI_USER_DAILY_MOVES=150
AI_USER_DAILY_BANTER=20
AI_USER_DAILY_VOICE=60
AI_MATCH_MAX_BANTER=15
AI_GLOBAL_DAILY_MOVES=1000
AI_GLOBAL_DAILY_BANTER=200
AI_GLOBAL_DAILY_VOICE=300
MAX_REGISTRATIONS_PER_IP_HOUR=5

# Optional M3/M4 Cloud Voice Providers
VOICE_STT_API_KEY=
VOICE_STT_BASE_URL=
VOICE_STT_MODEL=
VOICE_TTS_API_KEY=
VOICE_TTS_BASE_URL=
VOICE_TTS_MODEL=
```

### 9. Comprehensive Test Plan

- **Frontend Unit Tests (`npm run check` via `node --test`):**
  - `src/strategy.test.ts`: `selectTacticalCandidates` guarantees all candidates are distinct legal targets, prioritizes `finish-line` / `finish-hit`, avoids diagonally adjacent hunt cells around unsunk hits, never starves 1-cell surface endgames via hard parity filtering, deprioritizes cleared Submarine strata, and preserves `classicStrategy` behavior.
  - `src/match.test.ts`: async strategy resolution, `AbortSignal` cancellation on `restart` / `AI OFF` toggle mid-request, `aiThinking` state transitions, hit-streak `streak_index` increments, and graceful fallback to `classicStrategy` on rejection/timeout.
  - `src/voice.test.ts`: `parseVoiceCommand` covering EN NATO (`"Bravo 5"`, `"Deep, Charlie 4, fire!"`, `"Fire"`, `"Dive"`, `"Cancel"`, free banter), RU (`"Браво 5"`, `"Б 5 огонь"`, `"Глубже"`, `"Отмена"`, banter), anti-accidental-fire conversational guardrails (`"No way my sub is at Bravo 5, fire away!"`, `"Don't fire at Alpha 1"`, `"Я не на Браво 5, огонь у тебя слабый"` -> `banter`), invalid coordinates, and Classic vs Submarine depth filtering.
- **Backend Unit & API Tests (`pytest` / `unittest` under `server/tests/`):**
  - `test_auth.py`: registration validation, case-insensitive duplicate callsign (`409`), `scrypt` password verification, cookie signing/tamper rejection, honeypot rejection, IP registration rate limit (`429`), logout.
  - `test_quotas_and_stats.py`: SQLite schema bootstrap (including `ai_calls`), `matches_count` increments only when `moves_count >= 1`, `W – L` tracking via `/api/ai/match-end` (idempotent), per-user daily move/banter ceilings (`429`), global daily ceiling (`429`), refund on upstream 5xx failure alongside `'upstream_error'`/`'timeout'` `ai_calls` logging, UTC day rollover.
  - `test_ai_endpoints.py`: mocked `httpx` responses for `POST /api/ai/move` (valid JSON, `thinking: disabled` payload check, `ai_calls` persistence with `cached_prompt_tokens`, `selected_candidate_rank`, and `selected_top_candidate`, invalid candidate repair recording `repaired=1` with `selected_candidate_rank=NULL`, timeout handling), `POST /api/ai/chat` (banter quota, `call_kind='chat'` logging, length validation, prompt-injection wrapper), `POST /api/ai/match-end` (`call_kind='match_end'` logging), `ai_enabled: false` mode when `AI_API_KEY` is unset, and `POST /api/ai/transcribe` / `POST /api/ai/tts` validation & `ai_calls` logging in M3/M4.
- **End-to-End & Container Verification:**
  - `docker compose up --build -d` serves `/` (`200`) and `GET /api/ai/status` (`200`) from port `8081` both with and without `AI_API_KEY`, persists SQLite across container restart, and preserves `AI OFF` offline play.
  - Browser verification on desktop (`1280 × 800`) and mobile (`390 × 844`): Auth `<dialog>`, Command Post, `AI ON` radio strip, banter log, zero horizontal overflow, keyboard focus/Escape return, and absence of voice controls on mobile.

## Risks / Trade-offs

- **LLM returns slow reasoning tokens or malformed JSON** → Mitigated by passing `thinking: { type: "disabled" }`, `response_format: { type: "json_object" }`, strict `max_tokens`, `10s` timeout, server-side candidate repair, and automatic fallback to `classicStrategy`.
- **Single-process SQLite concurrency under burst traffic** → Mitigated by SQLite WAL mode, `busy_timeout = 5000`, `BEGIN IMMEDIATE` quota transactions, and running a single async Uvicorn worker (ample for a hobby/public pet project at 1,000 moves/day).
- **Client-supplied tactical candidates could theoretically be tampered in DevTools** → Accepted trade-off for a single-player game against a bot to avoid duplicating game rules in Python; server still strictly validates payload bounds, candidate array size (`<= 12`), auth cookies, and daily token/request quotas so budget abuse is prevented.
- **Browser compatibility for desktop Web Speech API (Firefox)** → Mitigated by feature detection (disabling/annotating PTT gracefully when unsupported in M3) and adding cross-browser `MediaRecorder` → `POST /api/ai/transcribe` in M4.
- **Salty persona drifting into inappropriate language or leaking prompt rules** → Mitigated by explicit PG-13 naval banter guardrails in the system prompt, separating player banter inside `<player_radio>` tags, and offering a clean `Standard` default alongside `Salty`.

## Module File Layout

```text
battleship-ai/
├── Dockerfile                        # Multi-stage: node:24-alpine (Vite build) -> python:3.13-slim (FastAPI)
├── compose.yaml                      # Single service with local SQLite volume & optional .env
├── .env.example                      # Documented provider, auth, and quota env vars
├── vite.config.ts                    # Dev proxy /api -> http://127.0.0.1:8080
├── index.html                        # Auth dialog, Command Post dialog, CH-16 strip, desktop PTT controls
├── src/
│   ├── game.ts                       # Existing deterministic engine + read-only own-vessel hit summary helper
│   ├── strategy.ts                   # Existing classicStrategy + selectTacticalCandidates + async Strategy types
│   ├── match.ts                      # Async opponent turns, AbortSignal, aiThinking, matchId, fallback events
│   ├── aiClient.ts                   # Typed fetch wrapper for /api/ai/* and /api/auth/*
│   ├── voice.ts                      # Desktop-only PTT controller, EN/RU Aim->Fire command parser, VoiceProvider
│   ├── radioAudio.ts                 # Desktop-only Web Audio bandpass filter, squelch & sonar synthesizer
│   ├── main.ts                       # Auth/Command Post dialogs, CH-16 radio UI, unified log, footer counters
│   ├── style.css                     # Radio strip, AI ON badge, Command Post, desktop PTT, mobile text-only rules
│   ├── strategy.test.ts
│   ├── match.test.ts
│   └── voice.test.ts
└── server/
    ├── requirements.txt              # fastapi, uvicorn[standard], httpx, pydantic (+ python-multipart for M3/M4)
    ├── __init__.py
    ├── config.py                     # Typed env settings & defaults
    ├── db.py                         # sqlite3 bootstrap, WAL setup, atomic quota & stats queries
    ├── auth.py                       # scrypt password hashing, HMAC cookie sessions, IP rate limiter
    ├── prompts.py                    # Standard & Salty system/user prompt builders (EN + RU)
    ├── ai.py                         # Async httpx OpenAI-compatible LLM client, JSON repair, telemetry logging
    ├── voice.py                      # Optional cloud STT/TTS proxy handlers (M3b/M4)
    ├── app.py                        # FastAPI routes + StaticFiles serving dist/
    └── tests/
        ├── test_auth.py
        ├── test_quotas_and_stats.py
        └── test_ai_endpoints.py
```
