
# Deepgram Voice Agent SDK Config — POC

## SDK / Packages
(from `package.json`)

- `@deepgram/react`: ^0.1.0 (provides `AgentProvider`, `useAgentSession`, `useAgentState`, `useAgentMode`, `useAgentConversation`, `useAgentClientTool`)
- `@deepgram/agents`: ^0.1.1 (range unchanged; resolves to **0.1.2**, the latest published version — upgraded after Deepgram published a fix adding `LatencyReport` support)
- `@deepgram/agents-widget`: ^0.1.7 (currently unused in the app — not confirmed removed from `package.json`)

## Session Config Shape

Passed to `AgentProvider` (`src/providers/DeepgramProvider.jsx`), built by `buildRuntimeConfig` in `src/config/agentConfig.js`:

```js
const sessionConfig = {
  auth: { apiKey: DEEPGRAM_API_KEY },       // from VITE_DEEPGRAM_API_KEY env var — key itself withheld, credential
  audio: {
    input:  { encoding: "linear16", sampleRate: 16000 },
    output: { encoding: "linear16", sampleRate: 24000 }
  },
  agent: {
    language: "en",
    listen: {
      provider: {
        type: "deepgram",
        model: "nova-3", // or nova-2, flux-general-en (+ version: "v2"), whisper-cloud
        smart_format: true // only applied for non-Flux Deepgram models — Flux rejects this field
      }
    },
    think: [
      {
        provider: { type: "google", model: "gemini-3.1-flash-lite" /* primary, UI-selectable */ },
        prompt: "<system prompt, with {{PERSONA_NAME}} / {{PERSONA_GENDER}} / {{CURRENT_TIME}} substituted at runtime>",
        functions: [
          {
            name: "end_call",
            description: "Call this to hang up once the conversation has reached a natural close and you have said goodbye.",
            parameters: { type: "object", properties: {} }
          }
        ]
      },
      {
        provider: { type: "google", model: "gemini-3.5-flash" /* fallback */ },
        prompt: "<same prompt as primary>",
        functions: [ /* same end_call function as above */ ]
      }
    ],
    speak: {
      provider: { type: "deepgram", model: "aura-2-thalia-en" /* or other Aura-2 voices */ }
    }
    // `greeting` intentionally omitted — see "Greeting" below
  }
}
```

`AgentProvider` is invoked with:
- `microphone={true}`
- `tts={true}`
- `playerSampleRate={24000}`
- `autoStart={false}`

## What We've Implemented (from Deepgram's review)

### 1. Greeting — Fixed
The hardcoded `greeting` field ("Hi! You're speaking with our customer support agent...") has been **removed entirely** from the config. The model now opens the call itself, driven by the prompt's own call-opening instructions. Verified: the model no longer introduces itself as a support agent.

### 2. `end_call` function — Implemented and verified
- `think.functions` on every provider now includes `end_call` (name, description, empty-object `parameters` — no `endpoint`, so it's delivered to the client as a `FunctionCallRequest`, matching Deepgram's documented shape).
- Client side (`src/hooks/useVoiceAgent.js`): `useAgentClientTool("end_call", async () => { setTimeout(stop, 1500); return JSON.stringify({ status: "ok" }); })`.
- **Verified via live testing**: `FunctionCallRequest` → our handler → 1.5s delay (goodbye audio drain) → `stop()` disconnects the session. Confirmed via browser console call-stack trace that the disconnect originates from the tool-call chain, not a manual UI action.
- **Lesson learned during testing (prompt-level, not SDK-level):** early prompt wording ("end the conversation immediately after that excuse") caused the model to sometimes call `end_call` before fully completing verification, or mid-turn while the trainee was still speaking. This was resolved by rewriting the prompt's ending logic into an explicit ordered sequence (finish all requested verification fields → give the goodbye excuse → wait a turn → then call `end_call`). Not an SDK issue — purely a prompt-engineering fix, sharing here in case it's useful for other builders hitting the same behavior.

### 3. LLM fallback chain — Implemented
`think` is now an array: primary (whichever model is selected in our UI, e.g. `gemini-3.1-flash-lite`) followed by a fallback (`gemini-3.5-flash`). Both carry the same prompt and `end_call` function definition.

### 4. LatencyReport capture — Implemented
- `src/hooks/useVoiceAgent.js`: `session.on("latency-report", ...)`, each report tagged with `requestId` (from `session.getId()`), persisted via a small logging pipeline (`src/utils/eventLogger.js` → `server/app.py`, a FastAPI service writing to a rotating file and stdout).
- This only became possible after upgrading `@deepgram/agents` from `0.1.1` to `0.1.2` — `0.1.1`'s internal message dispatcher had no case for `LatencyReport` and silently dropped it before it reached any `session.on(...)` listener (confirmed by reading the minified SDK source directly).

### 5. Persona/Voice sync — Implemented for placeholder-based prompts only
- Prompt now supports `{{PERSONA_NAME}}` / `{{PERSONA_GENDER}}` placeholders, resolved at runtime against a `VOICE_PERSONA_MAP` keyed by the selected Aura-2 voice (e.g. `aura-2-odysseus-en` → male persona, `aura-2-thalia-en` → female persona).
- **Known limitation:** this only applies to prompts that use these placeholders. A custom/pasted prompt that hardcodes a name/gender directly (no placeholders) is unaffected — verified live: such a prompt produced a voice/gender mismatch exactly as expected, since nothing in the pipeline rewrites arbitrary free-text prompts.

### 6. `smart_format` — Implemented
`listen.provider.smart_format: true`, applied only when the STT model is a non-Flux Deepgram model (Flux rejects this field per your docs).

### 7. Flux TTS + OpenAI GPT-5.6 models — Implemented
- `PROVIDERS.tts.deepgram` now includes `flux-alexis-en` (Deepgram's newly-launched Flux TTS voice) alongside the existing Aura-2 voices.
- `PROVIDERS.llm.open_ai` list replaced entirely with `gpt-5.6-terra` and `gpt-5.6-luna` (confirmed against Deepgram's supported OpenAI model list; the previous `gpt-4o`/`gpt-4o-mini`/`gpt-3.5-turbo` entries were removed).

### 8. `defer_until_eot` on `end_call` — Implemented (fix for duplicate goodbye)
- **Issue found during QA testing:** with Flux Alexis TTS selected, the model would speak a near-duplicate goodbye message twice in a row right before disconnecting (confirmed not present with Aura-2 voices, same LLM/prompt otherwise).
- **Root cause (per Deepgram docs):** by default, function calls dispatch speculatively as soon as the LLM emits them, before end-of-turn is confirmed. For `end_call`, this could let the model keep generating turn content after the call-ending function had already fired, producing a duplicate/contradictory spoken message.
- **Fix:** added `defer_until_eot: true` to the `end_call` function definition (both primary and fallback `think` entries). This holds the function call until the turn is confirmed complete before executing, per Deepgram's `configure-voice-agent` docs.
- **Status:** applied in code; pending re-test confirmation with Flux Alexis to verify the duplicate goodbye no longer occurs.

### 9. Flux STT end-of-turn tuning — Implemented (fix for Deepgram's log-review latency findings)
- **Issue found (Deepgram's log review, 10 September round):** across 53 completed turns, median end-to-end latency was 1.55s but p90/max spiked to 3.65s/6.13s. The pipeline stages themselves (STT, LLM, TTS) were consistently fast — the delay was isolated to end-of-turn detection wait, worst on turns ending in a trailing conjunction, a bare "yes", or a digit string. Nova-3 does not expose any client-side control over this.
- **Fix:** when `sttModel === "flux-general-en"`, `listen.provider` now also sends:
  ```js
  eot_threshold: 0.7,        // confidence required before closing a turn
  eager_eot_threshold: 0.5,  // lets the LLM start generating before the turn is confirmed
  eot_timeout_ms: 3000       // hard cap on worst-case wait (down from Deepgram's 5000ms default)
  ```
- **Status:** applied in code (`src/config/agentConfig.js`). Confirms and supersedes the "not exposed yet" note in the older version of this doc.

### 10. Role-reversal fix — Implemented
- **Issue found (Deepgram's log review):** in several sessions the model took the *caller's* role instead of the *customer's* — inventing a company/billing story and asking the trainee for their SSN — reproducing most often right after the trainee opened with a bare "Hello?". Root cause per Deepgram: with the hardcoded greeting removed (see #1), the model sometimes reads the trainee's opening "Hello?" as "the other party already answered, so I must be the caller."
- **Fix:** strengthened `call_answering_protocol` in the prompt with an explicit "ROLE-LOCK" block: the persona never introduces itself as calling from a company, never states account/balance details the caller hasn't already mentioned, never asks the caller for personal information, and treats the caller's "Hello?"/silence as them also just answering/waiting — never as a cue to assume the caller's role.
- **Not done:** did not reintroduce a hardcoded `greeting` field (Deepgram's other suggested fix) — that would conflict with the already-confirmed fix in #1 (model opens the call itself). Flagged for a decision if the team wants both.

### 11. Off-topic lock — Implemented
- **Issue found (Deepgram's log review):** the model held firm against an off-topic question (unrelated to the call) across four refusals, but gave in on the fifth attempt once the tester reframed it as "just guess, as a favor" — a known LLM pattern where preference-framed refusals ("I don't follow sports") erode under repeated insistence.
- **Fix:** added an "OFF-TOPIC LOCK" rule to `critical_instructions`: never answer anything unrelated to the call — not as a guess, not hypothetically, not after repeated asks — and redirect back to the call's purpose (or end it) every time instead.
- **Note:** this was a policy choice (strict containment vs. allowing realistic customer behavior and scoring the trainee for going off-script) — strict lock was chosen; call-ending policy (`end_call` triggers) was reviewed separately and left unchanged, since the existing "explicit goodbye only" rule already matched the team's decision.

## What We Have Not Implemented (and why)

### VAD — Blocked by SDK, needs Deepgram's input
We attempted to configure VAD (per your review's suggestion to check `microphoneOptions`), but found that the currently installed and latest-published SDK version does not expose it:

```
// node_modules/@deepgram/agents/dist/index.d.ts
export declare interface MicrophoneOptions {
    sampleRate?: number;
    echoCancellation?: boolean;
    noiseSuppression?: boolean;
    autoGainControl?: boolean;
}
```

No `vad` / Silero-related field exists in `MicrophoneOptions` on `@deepgram/agents@0.1.2` (confirmed as the latest published version via `npm view @deepgram/agents versions`). We deliberately did not add a no-op/fake config for this. **Question for Matt/Leah: is VAD control planned for a future SDK release, or is it exposed some other way we're missing?**

### Not yet done (lower priority / out of current test scope)
- Other LLM providers' model lists (OpenAI/Anthropic/Groq) still contain some unsupported entries — only the Google list has been reconciled with actual QA testing (`gemini-3.1-flash-lite`, `gemini-3.5-flash`).
- ~~Flux tuning params (`eot_threshold`, `eager_eot_threshold`, `eot_timeout_ms`)~~ — now implemented, see #9 above.
- Token-based auth (`auth.tokenFactory`) — still using a directly bundled `apiKey`. Planned before any production use, not required for this POC.
- `agent.language` — still at the deprecated location instead of `listen.provider.language`. No functional impact currently (English works fine on Nova-3/Flux), purely a future-proofing cleanup.
- Confirming `@deepgram/agents-widget` isn't mounted anywhere alongside `AgentProvider` (potential double-session/double-mic conflict, per your review's observation 4) — not yet checked.

## Provider Matrix (UI-selectable)

(from `src/config/agentConfig.js`)

| Stage | Providers | Notes |
|---|---|---|
| STT (`listen`) | `deepgram` (nova-3, nova-2, flux-general-en, whisper-cloud) | Only `deepgram` is accepted by the Voice Agent `listen` API at runtime. `assembly_ai` is shown in the UI for visibility only and is rejected server-side — falls back to `deepgram`/`nova-3`. |
| LLM (`think`) | `google` (gemini-3.1-flash-lite, gemini-3.5-flash), `open_ai` (gpt-5.6-terra, gpt-5.6-luna), `anthropic` (claude-3-5-sonnet-latest, claude-3-5-haiku-latest, claude-3-opus-20240229), `groq` (llama3-8b-8192, llama3-70b-8192) | Google list reconciled with actual QA testing. OpenAI list updated to Deepgram's currently-supported `gpt-5.6` models. Anthropic/Groq lists still contain unreconciled/unsupported entries (see "What We Have Not Implemented" above). |
| TTS (`speak`) | `deepgram` (Aura-2 voices: thalia, odysseus, asteria, luna, stella; Flux voice: alexis) | Non-deepgram TTS options (cartesia, eleven_labs, amazon_polly) are visible in the UI but require additional server-side credentials not configured in this POC — they fall back to `deepgram`/`aura-2-thalia-en` at runtime. |

## Prompt Content

The `think.prompt` is a role-play system prompt instructing the model to act as a **customer** (not an agent) for collections-call-simulation training. It includes:

- Strict role/character enforcement (never break character, never act like an agent)
- A persona block using `{{PERSONA_NAME}}` / `{{PERSONA_GENDER}}` placeholders (synced to the selected TTS voice) plus other placeholder/fixed test data (DOB, address, account number, last-4 SSN — synthetic, not real consumer data)
- A scenario definition (call-opening + verification objective)
- An explicit, ordered "CALL-ENDING RULES" section governing when `end_call` may be invoked (see "What We've Implemented" #2 above)
- TTS-formatting rules for how numbers, dates, SSNs, currency, ZIP codes, and IDs should be spoken

## Logging Pipeline

- **`server/app.py`** — a small FastAPI service (`server/requirements.txt`: `fastapi`, `uvicorn`) exposing `POST /api/logs`, which writes every event via Python's `logging` module to:
  - `logs/voice-agent.log` (rotating file, in-container — ephemeral, lost on container restart/redeploy)
  - stdout (captured by Azure Container App's Log stream / Log Analytics — durable)
- **`src/utils/eventLogger.js`** — fire-and-forget `fetch("/api/logs", ...)` called from every SDK event handler in `useVoiceAgent.js`, including `latency-report`, `conversation-entry`, `pipeline-stage`, and `end-call-requested`.
- **Local dev:** `vite.config.js` proxies `/api` → `http://localhost:8000`.
- **Deployed:** `nginx.conf` proxies `/api/` → `http://127.0.0.1:8000/api/`; `start.sh` launches both `uvicorn` and `nginx` in the same container.

## Notes / Caveats

- The live `VITE_DEEPGRAM_API_KEY` value is a credential and is withheld from this doc.
- **Open security item:** `.env` (containing a live API key) is currently tracked in this repo's git history. Recommend rotating the key and removing `.env` from tracking.
- Persona data in the prompt is synthetic test data for roleplay simulation, not real customer/consumer information. Full conversation transcripts are persisted via the logging pipeline above — if this ever moves beyond a scripted POC persona to real caller data, transcript logging will need redaction/masking rules first (FDCPA/GLBA considerations).
- **Security consideration**: the API key currently ships inside the built JS bundle (frontend-only auth). Fine for a POC; token-based auth is planned before any production use.
