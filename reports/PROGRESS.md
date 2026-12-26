# Dexter Android Upgrade — Progress

**Branch:** `feat/android-voice-latency-phase1` (PR #4, stacked on `main`)
**Last updated:** 2026-12-26
**Current phase:** Phase 1 — Android voice latency and reliability

## Guardrails

- One branch and PR per phase; never push to `main`, never merge.
- Small steps: run tests after each step, then commit and push only if tests pass.
- Keep WhatsApp, alarms, voice, Pilot, camera, and Gemma working.
- Never delete or weaken tests; do not install APKs.
- Do not invent speed numbers. On-device phone behavior is **not verified** unless tested on a real Android phone.
- `reports/PROGRESS.md` is updated after each step.

## Phase 0 — Completed

- Read the Phase 0 audit from `origin/audit/android-upgrade-phase0` (`reports/DEXTER_ANDROID_UPGRADE_AUDIT.md`).
- Baseline on this branch: `cd frontend && npm test -- --reporter=dot` → 53 test files, 452/452 tests passing.

## Phase 1 — Remaining scope and status

| Item | Status |
|---|---|
| Partial speech results end-to-end | Done (Step 1; not verified on device) |
| No duplicate final results / stale callback protection | Done (Step 2; not verified on device) |
| Listen cancel/timeout handling | Done (Step 2; not verified on device) |
| Instant commands before AI (and test coverage) | Done (Step 3; not verified on device) |
| Ordered sentence TTS (queueing, cancellation, timeout) | Done (Step 4; not verified on device) |
| Full test/typecheck verification after each step | Done (frontend tests/typecheck/build; Android Gradle not runnable here) |
| Android device verification | **Not verified** |

## Environment limitations

- Android Gradle unit tests / APK builds are not verified in this Termux environment: no `ANDROID_HOME`, only `android-35`/`android-13` platforms locally vs `compileSdk = 37`, Gradle wrapper mismatch, and no cached Tauri plugin jars.
- Frontend tests (`vitest`) and TypeScript checks are runnable and used as the verification gate.
- Kotlin/Android changes require static review plus frontend tests and remain **not verified on a device**.

## Step log

### Step 1 — Partial speech results end-to-end

- Kotlin `VoicePlugin`: enabled `EXTRA_PARTIAL_RESULTS`, emits trimmed, deduplicated `partial` events only while the current `listen` invoke/recognizer is active.
- Tauri ACL (`android/src-tauri/build.rs`): allowed `register_listener` and `remove_listener` for the `ultronvoice` plugin so `addPluginListener` can subscribe.
- Frontend `phone.ts`: added `onVoicePartial(handler)` returning an unsubscribe that unregisters the listener and ignores late payloads.
- `UltronPage.tsx`: subscribes on Android, updates the live transcript only while phone ears are on and phase is `listening`, and clears it on listen start, final/empty result, error, interrupt, stop, and mic stop.
- Tests: added `frontend/src/lib/phone.voice.test.ts`; full suite 54 files / 453 tests passing; `tsc -b && vite build` passes.
- Android behavior remains **not verified** on a device.

### Step 2 — Listen lifecycle, duplicate finals, cancel/timeout

- Added `ListenGuard` (`frontend/src/lib/listenGuard.ts`): one listen in flight at a time, cycle token makes stopped/replaced listens stale, and a stale final can never clear or replace a newer listen.
- `UltronPage.tsx`: Android `resume()` uses `ListenGuard`, re-checks the active cycle/mic/phase after `checkNoAudio()`, and cancels the guard on interrupt, stop, mic stop, core toggle-off, and leaving the listening phase.
- `phone.ts`: `listenOnce()` now has a 20 s timeout that calls `stopNative()` to cancel the native recognizer and resolves `''` so listening can restart.
- Kotlin `VoicePlugin`: added a 20 s listen watchdog (cleared on answer/fail/stop/destroy), guarded `onResults` against stale invoke/recognizer callbacks, and reused the main-thread handler for disconnect retries.
- Tests: added `listenGuard.test.ts` and `listenOnce` timeout tests in `phone.voice.test.ts`; full suite 55 files / 458 tests passing; `tsc -b` passes and `vite build` completes.
- Android behavior remains **not verified** on a device.

### Step 3 — Instant commands before AI

- Added `cachedLessons()` in `teach.ts` so the list prefetched while listening can be read synchronously.
- Extracted `instantTurn()` (`frontend/src/lib/instant.ts`) with the existing order: taught task > look > routine > memory (standalone only) > deterministic command. It returns a speak result, a Pilot-blocked state, or `null` for the AI route.
- `UltronPage.tsx` now calls `instantTurn()` before any AI setup and returns immediately after speaking an instant result; camera and Pilot commands remain ahead of it.
- Tests: added `instant.test.ts` covering precedence, cached-lesson fast path, cold-cache fallback, Pilot gating, linked-memory skip, and command fallback to AI; added `cachedLessons` coverage in `teach.test.ts`. Full suite 56 files / 467 tests passing; `tsc -b` passes.
- Android behavior remains **not verified** on a device.

### Step 4 — Ordered sentence TTS (queueing, cancellation, timeout)

- Added `SentenceQueue` (`frontend/src/lib/sentenceQueue.ts`) to send each completed sentence to a queueing TTS engine immediately, in order, ignore stale pushes after interruption, isolate per-sentence failures, and let a turn await all queued sentences before finishing.
- `UltronPage.tsx`: for the Android native browser voice path (`onPhone()` + browser engine) in `respond()` and `announce()`, sentences are enqueued immediately rather than waiting for the previous bridge call to resolve; `drain()` still completes before the turn finishes or listening resumes. Other desktop/PC-voice paths keep their existing sequencing.
- Kotlin `VoicePlugin`: queues `speak` calls that arrive before `TextToSpeech` initialises (5 s readiness timeout, flushed in order on init), caches the configured voice/rate so queued utterances are not reconfigured mid-speech, resets a 30 s TTS progress watchdog on enqueue/`onStart`/`onDone`/`onError` so queued sentences do not time out behind earlier speech, and cancels/resolves pending and active utterances on `stop()`/`onDestroy()`.
- Tests: added `sentenceQueue.test.ts` covering immediate ordered enqueue, stale-turn ignore, rejected/synchronous failure isolation, drain/reuse; full suite 57 files / 472 tests passing; `tsc -b` passes; `vite build` completes (`✓ built in 2.02s`, process wrapper timed out after completion in Termux as before). `frontend/tsconfig.tsbuildinfo` reverted.
- Android behavior remains **not verified** on a device.
