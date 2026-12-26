# Dexter Android Upgrade — Phase 0 Audit

**Repository:** `sanjeev210/Dexter`  
**Audited branch:** `main`  
**Audited commit:** `c4c8d9a1480bfc890a8a25fc14f00d3e0ae8612a`  
**Audit type:** Read-only source and GitHub metadata inspection  
**Date:** 2026-12-26

## 1. Executive summary

Dexter already has a working Android implementation. It is not a blank Android app and should not be rewritten. The Android client is a **Tauri 2 + React/TypeScript WebView UI** with Kotlin Tauri plugins for Android-native functions.

Existing capabilities include Android SpeechRecognizer input, Android TextToSpeech output, deterministic instant commands, Pilot accessibility automation, camera/vision support, cloud AI providers, and on-device Gemma through LiteRT-LM. The highest-confidence latency opportunity identified statically is the Android speech-input path: it waits for a final SpeechRecognizer result and explicitly disables partial results. The complete request pipeline also performs some local lookups and setup work before selecting an AI route.

No source files were changed during this audit. No model was downloaded. No APK was built or installed. No on-device performance benchmark was run.

## 2. Repository baseline

- `main` points to `c4c8d9a1480bfc890a8a25fc14f00d3e0ae8612a`.
- The repository is a fork of `codeWithNitish01/OpenUltron`.
- Android source is under `android/src-tauri/`; UI is in `frontend/`.
- Android Gradle configuration currently declares `minSdk = 24`, `targetSdk = 37`, and LiteRT-LM Android dependency `0.21.0`.
- The app namespace/application ID is `com.ultron.phone`.
- Android build instructions in `android/README.md` use the Tauri Android build command.
- The README describes the phone build as a test version. The current repository metadata reports Apache-2.0; `LICENSE` and `NOTICE` are present.

## 3. Actual Android architecture

### UI and app shell

- `frontend/src/pages/UltronPage.tsx` owns the voice assistant lifecycle, state, conversation flow, routing, and response playback.
- `frontend/src/components/PhoneHud.tsx` provides the phone-specific HUD layout.
- `frontend/src/index.css` contains light/dark theme tokens and accent colors.
- The phone HUD already has an orb/core, Listening/Thinking/Speaking states, transcript/response text, mic/stop, camera, text entry, and bottom-sheet areas.
- The code includes a neural orb and classic fallback, plus orb state transitions and animation logic.
- This is a substantial existing UI. A visual redesign should be incremental and preserve its current controls and states, not replace the app shell.

### Native Android plugins

- `VoicePlugin.kt`: microphone permission, Android SpeechRecognizer, Android TextToSpeech, voice selection, stop, and QR decoding.
- `CommandPlugin.kt`: deterministic Android actions such as opening apps/settings, alarms/timers/reminders, media controls, volume, flashlight, battery, and dialer.
- `BrainPlugin.kt`: cloud AI requests, Gemma/LiteRT-LM engine lifecycle, generation streaming, model download/status/delete, warm-up, and encrypted key storage.
- `PilotPlugin.kt` and `PilotService`: accessibility-based phone interaction.
- `AndroidManifest.xml` declares microphone, internet, camera, alarms, update permission, and the Pilot accessibility service. It does not declare an assistant foreground service or a boot receiver in the inspected manifest.

## 4. Voice pipeline traced from source

### Input

1. On Android, `UltronPage.resume()` calls `listenOnce()`.
2. `listenOnce()` invokes `plugin:ultronvoice|listen`.
3. `VoicePlugin.kt` creates/reuses Android `SpeechRecognizer`.
4. Recognition starts with `EXTRA_PARTIAL_RESULTS = false`.
5. Only `onResults()` resolves the sentence to the React layer; `onPartialResults()` is empty.
6. The UI then runs ownership/echo checks and calls the response handler.

**Finding:** The phone path is sentence-at-a-time and final-result-only. The assistant cannot start intent routing or AI generation from interim transcription. This is the clearest statically verified latency bottleneck to investigate in Phase 1. It is not yet proven to be the largest real-device delay; timing instrumentation is required.

### Instant-command path

1. `respond()` handles taught tasks, look changes, routines, memory, and then `parseCommand()`.
2. `parseCommand()` matches whole-sentence deterministic patterns.
3. `runCommand()` invokes `CommandPlugin.kt`.
4. When a command succeeds, it speaks the result and resumes listening without invoking an LLM.

**Finding:** The deterministic bypass already exists. Phase 1 should improve classification/dispatch timing and coverage without routing known instant commands through an LLM or changing their established behavior.

### AI routing and generation

- Standalone mode uses `phoneRoutes()` to build cloud provider routes and optional Gemma route.
- The order is affected by the saved `gemmaFirst` preference; cloud providers and Gemma are not a single automatic complexity-based local-model router.
- Cloud responses use OpenAI-compatible streaming. Android-native cloud requests are handled by `BrainPlugin.cloud()` for configured providers that cannot be called directly from the WebView.
- Cloud native connection timeout is 10 seconds and read timeout is 30 seconds. These are failure bounds, not measured normal response times.
- The frontend has a 20-second no-output patience timer for cloud routes before handing over.
- Gemma generation streams through LiteRT-LM `sendMessageAsync()`.
- Gemma engine is retained in a plugin field and reused after initialization; conversations are created per request.
- Gemma warm-up is asynchronous and is triggered when it is expected to answer, subject to readiness and memory checks.

### Response-to-speech path

- Text deltas are appended to the visible response as they arrive.
- The frontend buffers text until sentence-ending punctuation, then queues the completed sentence for speech.
- Standalone Android speech uses `speakNative()` → `VoicePlugin.speak()` → Android TextToSpeech.
- The current path is sentence-chunked, not whole-response-only. However, there is no recorded benchmark for speech-end-to-first-token, first-token-to-first-audio, or pauses between sentence audio.
- TTS initialization readiness and per-sentence queue behavior should be measured on-device before changing it.

## 5. Existing model/runtime status

| Capability | Static source finding |
|---|---|
| On-device Gemma | Present |
| LiteRT-LM Android runtime | Present (`0.21.0`) |
| Gemma model download | Present via Android DownloadManager |
| Download progress/status | Present |
| SHA-256 verification before activation | Present |
| Engine reuse | Present |
| GPU attempt with CPU fallback | Present |
| Asynchronous warm-up | Present |
| Streaming local generation | Present |
| Multiple downloadable local models | Not found in inspected Android brain flow |
| Automatic complexity-based local/cloud routing | Not found; current route order is preference/provider based |
| Cloud provider support | Present |
| Sentence-level TTS | Present in frontend voice pipeline |

The current code references a single Gemma model file, `gemma.litertlm`, and a model download around 2.5 GB. The downloader checks for approximately 3 GB free space and disallows metered downloads. The app reports low memory using Android's physical `totalMem` value. No alternative model was downloaded or tested in this phase.

**Not evaluated yet:** Gemma 3 1B, Qwen small instruction models, Llama models, LiteRT-LM compatibility for other model families, model licensing, quantization choices, or real performance on the target handset. These belong to Phase 3 research and must be validated before implementation.

## 6. UI status against the requested redesign

Already present:
- Neural orb and visual state transitions.
- Idle/listening/thinking/speaking feedback.
- Live heard text and response text.
- Mic/stop interaction and typed input.
- Camera/vision entry point.
- Chat/activity/PC sheet areas.
- Settings, AI/provider setup, model setup, history, and update components elsewhere in the frontend.
- Light/dark CSS tokens and multiple accent choices.

Still to assess or improve in Phase 2:
- A cohesive premium visual system across all Android screens, not just the home HUD.
- Consistency of typography, spacing, iconography, glass/gradient surfaces, transitions, and accessibility.
- Explicit loading, offline, empty, download, and error states across the model library and settings.
- A complete model library/download management UI if multiple models are eventually supported.
- Verify every displayed control has a real action and correct feedback.

## 7. Tests and CI evidence

Android unit-test source files exist, including:
- `CommandAlarmTest.kt`
- `LessonsTest.kt`
- `PilotRulesTest.kt`
- `UpdateRulesTest.kt`
- `VoiceRulesTest.kt`

Frontend tests exist for brain routing, instant commands, TTS, phone settings, phone linking, orb state, and related components.

The root CI workflow primarily runs Python/Rust and platform tests. The frontend has its own workflow. The Android Gradle project declares JUnit and Android test dependencies. This audit did not execute Gradle, frontend tests, or the full CI suite. A passing docs deployment is not evidence that the Android APK builds or that Android device behavior passes.

## 8. Priority findings for Phase 1

1. **Instrument the Android input path first.** Record timestamps for listen start, speech end/final transcript, intent decision, first AI request, first token, first TTS enqueue, and first audible output.
2. **Investigate final-only SpeechRecognizer behavior.** Evaluate partial-result support or an alternate streaming STT path only with cancellation, duplicate-final protection, and device compatibility tests.
3. **Preserve deterministic commands.** Keep known phone actions ahead of AI routing and test the full set of existing commands.
4. **Measure route-selection overhead.** Inspect awaited setup work before `phoneRoutes()`, including memory/facts/routines/model state, and remove only demonstrably unnecessary work.
5. **Measure Gemma cold vs warm behavior.** Engine reuse and warm-up already exist; measure initialization and first-token time separately from steady-state token speed.
6. **Measure sentence TTS behavior.** Verify first sentence starts promptly and subsequent chunks remain ordered without gaps or dropped text.
7. **Add cancellation and regression coverage** for listening, recognition errors, stop/interrupt, provider fallback, local generation, and instant commands.

## 9. Constraints and unresolved questions

- No real-device logs or performance traces were available to this source-only audit.
- The exact target handset's available RAM under load, thermal behavior, and GPU driver reliability were not measured.
- The manifest does not show an assistant foreground service; confirm whether background listening is a product requirement before designing one.
- The Gradle minimum SDK is 24. Confirm whether the project intends to retain API 24 compatibility or raise the minimum; do not change it as part of this audit.
- No model alternatives were validated for runtime compatibility, license, size, or speed.
- The repository's Android README still contains some historical Ultron naming in setup instructions; this is documentation polish, not a reason to rename internal package identifiers during the performance phase.

## 10. Phase 0 exit status

**Source audit: substantially complete. Runtime/device validation: pending.**

No application source code was modified. The only proposed repository artifact for this phase is this audit report. No model downloads, APK builds, installs, commits to `main`, or merges were performed.

**Next step:** Review this report. Phase 1 implementation must wait for explicit approval.