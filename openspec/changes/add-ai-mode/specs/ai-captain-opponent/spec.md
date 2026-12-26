# Spec Delta

## Purpose

Provides the hybrid AI Captain opponent, strict legal-target enforcement, honest information boundaries, `Standard` and `Salty` captain personalities in `EN` and `RU`, non-turn-consuming CH-16 radio banter, and seamless async `Match` fallback while keeping `AI OFF` untouched.

## ADDED Requirements

### Requirement: Hybrid tactical candidate selection in TypeScript
`src/strategy.ts` SHALL preserve `classicStrategy` unchanged for `AI OFF` and expose a pure `selectTacticalCandidates` helper returning `5` to `8` distinct legal targets (or all remaining targets when fewer than `5` exist) tagged by tactical role (`finish-line`, `finish-hit`, `hunt-parity`, `probe-depth`, `mine-cautious`, `wildcard`) across Classic and Submarine modes, using parity as a soft priority rather than a hard filter so 1-cell ships stay reachable.

#### Scenario: Generating legal tagged candidates during active pursuit
- **WHEN** `selectTacticalCandidates` runs on a board containing an unsunk hit line and remaining legal targets
- **THEN** every returned candidate is a distinct member of `legalTargets`, line-continuation cells are ranked first with `finish-line` or `finish-hit` tags, cells diagonally adjacent to unsunk hits are deprioritized for hunting, and no already-shot cells are included

#### Scenario: Preserving legal hunt targets when only one-cell surface ships remain
- **WHEN** `selectTacticalCandidates` runs on a surface board where `EnemyInventory` shows only 1-cell vessels remaining and non-parity cells remain untried
- **THEN** the selector does not eliminate non-parity legal targets and still returns up to `8` valid open-water candidates from `legalTargets`

#### Scenario: Generating Submarine candidates across three depths
- **WHEN** `selectTacticalCandidates` runs in Submarine mode with mines armed on deeper layers
- **THEN** returned candidates include valid `depth` values (`0`, `-1`, or `-2`) present in `legalTargets`, reflect remaining `EnemyInventory`, and deprioritize submerged layers once all submarines are sunk

### Requirement: Honest information boundary and LLM move proxy
`POST /api/ai/move` SHALL call the configured OpenAI-compatible LLM (`deepseek-flash` default, `thinking: disabled`, `json_object`, bounded `max_tokens`) using only submitted legal candidates, visible match summary, and events describing damage to the AI's own ships, returning a validated target from the submitted candidates plus a short in-character radio line.

#### Scenario: Selecting a legal move and reacting to own-ship damage
- **WHEN** the frontend calls `POST /api/ai/move` with valid candidates and a recent event reporting that the player hit the AI's 4-cell battleship
- **THEN** the backend omits any hidden player fleet data from the prompt, receives structured JSON from the LLM, verifies `choice_id` belongs to the submitted candidates, logs per-call token/rank telemetry, and returns `{ target, reply, latency_ms, repaired: false, selected_candidate_rank, selected_candidate_tag, quota }`

#### Scenario: Repairing invalid model JSON or out-of-list target choice
- **WHEN** the upstream LLM returns malformed JSON or a coordinate absent from the submitted candidates
- **THEN** the backend selects `candidates[0]` deterministically without violating game rules, returns `repaired: true` with `selected_candidate_rank: null`, and logs the call as repaired rather than a genuine rank-1 model choice

### Requirement: Captain personalities, bilingual prompts, and prompt-injection boundaries
The backend SHALL support `Standard` and `Salty` (playful PG-13 mild naval profanity without hate speech or slurs) tones across `EN` (default) and `RU` prompts, wrapping untrusted player radio banter in explicit delimiters so players cannot alter game rules, extract hidden prompts, or reveal ship coordinates.

#### Scenario: Responding in the selected tone and language
- **WHEN** a user plays with `tone: "salty"` and `lang: "ru"` (or `lang: "en"`)
- **THEN** the system prompt instructs the LLM to reply in that language and tone within concise radio-line limits while keeping the static prefix cache-friendly

#### Scenario: Handling off-topic or prompt-injection banter safely
- **WHEN** a user sends `POST /api/ai/chat` attempting to override system instructions or demand hidden ship coordinates
- **THEN** the prompt isolates the message as untrusted player radio chatter, the endpoint returns an in-character refusal/banter line without advancing turns or exposing secrets, and enforces the `240`-character message cap

### Requirement: Async Match opponent lifecycle, hit-streak pacing, and seamless fallback
`Match` (`src/match.ts`) SHALL support async opponent strategies with `AbortSignal` cancellation, expose `aiThinking` while a move request is in flight, track `streak_index` on consecutive AI hits so intermediate follow-ups stay brisk, and fall back transparently to `classicStrategy` on timeout, network/provider error, or quota exhaustion.

#### Scenario: Aborting an in-flight AI move on restart or mode switch
- **WHEN** the player triggers `New match` or switches `AI` to `OFF` while an AI move request is pending
- **THEN** `Match` aborts the in-flight `AbortSignal`, clears `aiThinking`, and ignores any late response so it never mutates the new match

#### Scenario: Seamless fallback to built-in bot on API error or quota exhaustion
- **WHEN** `POST /api/ai/move` times out or returns HTTP `429` or `503`
- **THEN** `Match` executes the shot using `classicStrategy`, emits a clear radio notice (`Radio silence. Switching to autopilot.`), and keeps the match playable without errors

### Requirement: Non-turn-consuming CH-16 banter and match-end closing reaction
`POST /api/ai/chat` SHALL return an in-character captain reply without changing `game.turn` or firing a shot, and `POST /api/ai/match-end` SHALL optionally generate a short closing captain reaction upon victory or defeat while preserving deterministic game completion if the API is unavailable.

#### Scenario: Exchanging radio banter on the player's turn
- **WHEN** the player sends a radio message via `POST /api/ai/chat` during their turn
- **THEN** the captain replies in the selected tone and language, banter quota increments by `1`, and it remains the player's turn with all boards unchanged
