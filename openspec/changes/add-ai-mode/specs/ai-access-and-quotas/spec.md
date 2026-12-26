# Spec Delta

## Purpose

Provides zero-PII callsign/passphrase registration and session authentication, SQLite persistence for users, played AI matches, daily quota rollups, and append-only per-call AI telemetry (`ai_calls`), community counters, and strict per-user and global daily quota guardrails for Battleship AI.

## ADDED Requirements

### Requirement: Zero-PII callsign registration and cookie authentication
The backend SHALL support account registration and sign-in with only a callsign (`3-24` chars, `[A-Za-z0-9_-]`, case-insensitive unique) and passphrase (`6-128` chars), storing only salted `scrypt` password hashes in SQLite, issuing HMAC-signed `HttpOnly; SameSite=Lax` session cookies, rejecting filled honeypot fields, and enforcing per-IP hourly registration rate limits.

#### Scenario: Creating a new callsign and receiving an authenticated session
- **WHEN** an unauthenticated visitor submits `POST /api/auth/register` with a valid unused callsign and passphrase
- **THEN** the server stores the user with a salted `scrypt` hash in SQLite, sets a signed `HttpOnly` session cookie, increments the registered captains count, and returns HTTP `201` with the user's status and daily quotas

#### Scenario: Rejecting duplicate callsigns, invalid credentials, or registration bursts
- **WHEN** a client submits a callsign matching an existing account regardless of letter case, wrong login credentials, a non-empty honeypot field, or more registrations than `MAX_REGISTRATIONS_PER_IP_HOUR` from one IP
- **THEN** the server rejects the request with `409 username_taken`, `401 invalid_credentials`, `422 validation_error`, or `429 rate_limited` respectively without setting a session cookie

### Requirement: Public status, community counters, and personal LLM telemetry
`GET /api/ai/status` SHALL return `ai_enabled`, active model name, global daily move availability, and community counters (`captains_count`, `matches_count`) for all visitors, and for authenticated users SHALL additionally return persisted preferences (`tone`, `lang`), personal daily move/banter quotas, `W - L` match record, average AI latency, and total account tokens.

#### Scenario: Unauthenticated visitor checks AI availability and community counters
- **WHEN** an unauthenticated browser loads the game and calls `GET /api/ai/status`
- **THEN** the response returns HTTP `200` with `user: null`, accurate `captains_count` and `matches_count`, global availability status, and `ai_enabled: false` when `AI_API_KEY` is unset

#### Scenario: Authenticated captain views quota and personal LLM stats
- **WHEN** a signed-in user calls `GET /api/ai/status` after completing AI moves and banter exchanges
- **THEN** the response includes today's `moves_used / moves_limit` and `banter_used / banter_limit` (UTC reset), lifetime `matches_played`, `wins`, `losses`, `avg_latency_ms`, and `total_tokens` without exposing dollar billing secrets

### Requirement: Honest played-match counting and idempotent match completion
The backend SHALL persist AI matches keyed by client `match_id`, include a match in `matches_count` only after at least one AI move has been recorded (`moves_count >= 1`), and record match outcomes (`human` or `computer`) idempotently via `POST /api/ai/match-end`.

#### Scenario: Empty match restarts do not inflate community match counts
- **WHEN** a signed-in user starts and restarts matches without triggering any `POST /api/ai/move` call
- **THEN** `matches_count` and personal `matches_played` remain unchanged
- **AND** once the first AI move succeeds for a `match_id`, `matches_count` increments by `1`

#### Scenario: Recording final match outcome idempotently
- **WHEN** the frontend posts `POST /api/ai/match-end` with `winner: "human"` twice for the same `match_id`
- **THEN** the match is marked finished once, personal `wins` increments only once, and the response returns updated personal stats

### Requirement: Atomic per-user and global daily quota enforcement
The backend SHALL enforce separate per-user daily caps for AI moves and radio banter (`AI_USER_DAILY_MOVES`, `AI_USER_DAILY_BANTER`), a per-match banter cap (`AI_MATCH_MAX_BANTER`), and global daily server caps (`AI_GLOBAL_DAILY_MOVES`, `AI_GLOBAL_DAILY_BANTER`) inside atomic SQLite transactions before invoking upstream LLM APIs, refunding reserved usage if an upstream 5xx or timeout occurs.

#### Scenario: Blocking requests once personal or global daily quota is exhausted
- **WHEN** an authenticated user sends `POST /api/ai/move` or `POST /api/ai/chat` after reaching their personal daily limit or the server's global daily ceiling
- **THEN** the server returns HTTP `429` with `user_quota_exceeded` or `global_quota_exceeded` without making an upstream LLM request

#### Scenario: Refunding reserved quota on upstream failure
- **WHEN** an upstream LLM call fails with a network timeout or HTTP `5xx` error
- **THEN** the server rolls back the user's reserved move/banter count for that request and returns HTTP `503` so the client can fall back cleanly

### Requirement: Persisted user preferences
`PATCH /api/ai/preferences` SHALL validate and persist an authenticated user's preferred captain tone (`standard` or `salty`) and radio language (`en` or `ru`) in SQLite so preferences restore across sessions and devices.

#### Scenario: Updating and reloading captain preferences
- **WHEN** an authenticated user submits `PATCH /api/ai/preferences` with `{ "tone": "salty", "lang": "ru" }`
- **THEN** the server persists both fields on the user row and subsequent `GET /api/ai/status` responses reflect `tone: "salty"` and `lang: "ru"`

### Requirement: Per-call AI telemetry and honest decision attribution
The backend SHALL append one structured telemetry row per upstream AI call (`move`, `chat`, `match_end`, `stt`, `tts`) to SQLite `ai_calls` storing model, tokens (prompt, cached prompt, completion), latency, and status without storing prompt text or PII; for `move` calls it SHALL also log `candidate_count`, `selected_candidate_tag`, `repaired`, and (only when un-repaired) `selected_candidate_rank` and `selected_top_candidate`.

#### Scenario: Recording valid move, banter, and cached-token telemetry
- **WHEN** `POST /api/ai/move` succeeds with the LLM selecting the second submitted candidate and reporting cached prompt tokens, followed by a `POST /api/ai/chat` call
- **THEN** `ai_calls` contains a `'move'` row with `status = 'ok'`, `repaired = 0`, `selected_candidate_rank = 2`, `selected_top_candidate = 0`, and non-zero `cached_prompt_tokens`, plus a separate `'chat'` row with its own token counts and latency

#### Scenario: Separating repaired moves and upstream failures from genuine choices
- **WHEN** `POST /api/ai/move` repairs an invalid model `choice_id` to `candidates[0]` or fails with an upstream timeout/5xx
- **THEN** a repaired move is logged with `status = 'repaired'`, `repaired = 1`, `selected_candidate_rank = NULL`, and `selected_top_candidate = NULL`
- **AND** a failed or timed-out call is logged with `status = 'upstream_error'` or `'timeout'` even after its reserved quota is refunded
