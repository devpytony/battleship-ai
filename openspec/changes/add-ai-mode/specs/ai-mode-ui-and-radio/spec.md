# Spec Delta

## Purpose

Provides the interactive `AI OFF / ON` header control, zero-PII Auth and Command Post dialogs with LLM telemetry and community counters, the CH-16 radio strip and unified `Shot & Radio log`, text-only mobile (`<= 48rem`) ergonomics, and desktop-only Push-to-Talk voice radio (`Aim -> Fire`) with Web Audio effects.

## ADDED Requirements

### Requirement: Interactive AI button, Auth dialog, and offline AI OFF preservation
Activating `#ai-info-button` SHALL open the zero-PII **Login / Create callsign** `<dialog>` for guests (when `ai_enabled: true`), open the **Command Post** `<dialog>` for signed-in users, or show an offline status note when `ai_enabled: false`, while keeping all `AI OFF` layouts and controls unchanged when AI mode is inactive.

#### Scenario: Guest activates AI control to register or sign in
- **WHEN** an unauthenticated visitor clicks `AI OFF` while the backend reports `ai_enabled: true`
- **THEN** a native `<dialog>` opens with `Create callsign` and `Sign in` tabs, callsign and passphrase inputs (with `Show/Hide` toggle), a no-personal-data notice, community counters (`captains` and `AI matches`), and `Stay offline` to cancel with focus restored to `#ai-info-button`

#### Scenario: AI OFF preserves clean baseline UI without radio chrome
- **WHEN** `AI` mode is `OFF` (or `ai_enabled: false`)
- **THEN** the CH-16 radio strip, banter bar, and desktop PTT controls remain hidden and both Classic and Submarine gameplay behave identically to the baseline app

### Requirement: Command Post dialog with controls, quotas, LLM telemetry, and community counters
When signed in, opening the **Command Post** `<dialog>` SHALL allow toggling `AI ON / OFF`, switching `Standard / Salty` tone and `EN / RU` language, logging out, viewing daily move/banter quota progress bars, server daily availability, active model, average latency, total tokens, personal `W - L` stats, and fleet community counters.

#### Scenario: Adjusting AI settings and viewing telemetry in Command Post
- **WHEN** a signed-in user opens Command Post, toggles `Salty` tone or `RU` language, and closes the dialog
- **THEN** the dialog displays current daily move/banter progress, global daily availability, personal `W - L` and token/latency stats, community counters, persists the preference via `PATCH /api/ai/preferences`, and updates the header badge and radio strip immediately

### Requirement: Live AI ON interface, CH-16 radio strip, unified log, and footer counters
When `AI ON` is active, the interface SHALL highlight the header switch as `AI ON`, display a compact **CH-16 Captain's Radio** strip showing the latest captain reply (or `Receiving transmission...` while thinking), provide inline banter submission, log captain quotes and banter inside `Shot & Radio log`, and display community counters in the footer.

#### Scenario: Playing an AI turn and sending text banter on desktop
- **WHEN** the player fires a shot with `AI ON` enabled on desktop and also sends a text banter message via `CH-16 >`
- **THEN** the CH-16 radio strip shows `Receiving transmission...` while awaiting `/api/ai/move`, then displays the captain's reply alongside the updated shot in `Shot & Radio log`, and both boards remain usable on laptop viewport heights without layout collapse

### Requirement: Mobile text-only AI mode and desktop-only audio constraint
On mobile viewports (`<= 48rem` or coarse pointers), `AI ON` SHALL operate fully in text mode using a compact 2-line CH-16 strip, bottom-sheet Auth and Command Post dialogs, and banter input inside `#command-panel`, while omitting all voice/PTT/audio controls and displaying a `Voice & radio audio: Desktop only` note in Command Post.

#### Scenario: Playing AI ON on a 390px mobile viewport
- **WHEN** a signed-in user enables `AI ON` on a `390 x 844` viewport
- **THEN** the board grid and standard `Target` + `Fire` row render with zero horizontal overflow, no `PTT` or audio-mute controls appear on screen, opening Command Post shows a bottom-sheet with the `Voice & radio audio: Desktop only` notice, and captain replies render in text

### Requirement: Desktop Push-to-Talk voice commands with Aim-to-Fire confirmation
On desktop (`> 48rem` with fine pointer) when voice radio is enabled, the app SHALL provide a `🎙` Push-to-Talk button and `V` hotkey parsing EN/RU utterances via strict command-only **Aim -> Fire** rules (`Bravo 5` locks -> `Fire`/`Огонь` shoots; standalone `Bravo 5, Fire!` shoots immediately; `Dive`/`Surface`/`Cancel` control depth/selection), routing any conversational phrase or negation safely to CH-16 banter.

#### Scenario: Two-step voice targeting prevents misheard shots
- **WHEN** a desktop user holds `V` (or `🎙`) and says `"Bravo 5"` (or `"Deep, Bravo 5"` in Submarine mode)
- **THEN** the parser locks `B:5` (and switches depth to `-2` in Submarine) via `selectTarget` without firing immediately, displays `"Target locked: B:5"`, and fires only after the user says `"Fire"` / `"Огонь"` or clicks `Fire`

#### Scenario: Single-phrase fire, depth control, and banter routing
- **WHEN** a desktop user speaks `"Bravo 5, fire!"`, `"Level down"`, `"Cancel"`, or `"Where is your battleship?"`
- **THEN** `"Bravo 5, fire!"` selects and fires `B:5` immediately, `"Level down"` steps Submarine depth down, `"Cancel"` clears the locked target, and the free-form question routes to `POST /api/ai/chat` without consuming a turn

#### Scenario: Conversational chatter mentioning coordinates never triggers a shot
- **WHEN** a desktop user speaks a joke, bluff, or negation containing a coordinate and fire keyword (such as `"No way my sub is at Bravo 5, fire away!"`, `"Don't fire at Alpha 1"`, or `"Я не на Браво 5, огонь слабый"`)
- **THEN** `parseVoiceCommand` returns `{ kind: 'banter', text }` without firing a shot or overwriting the currently locked target

### Requirement: Desktop Web Audio radio filter and pluggable VoiceProvider TTS
On desktop when voice output is enabled, captain replies SHALL play through a Web Audio API naval radio chain (bandpass filter `400-2800 Hz`, synthesized squelch clicks, and Submarine sonar ping) via a pluggable `VoiceProvider` (`EN` Kokoro WebGPU / Kokoro API first, `RU` cloud TTS adapter in M4, and `speechSynthesis` fallback) with quick mute (`🔊/🔇`) and replay (`↻`) controls.

#### Scenario: Playing and muting radio-filtered captain speech on desktop
- **WHEN** the AI Captain returns a reply on desktop with voice enabled after user audio unlock
- **THEN** the reply plays through the Web Audio radio filter with TX squelch, clicking `↻` replays the latest line without a new LLM call, and clicking `🔊/🔇` immediately mutes playback while keeping text replies visible
