# Phase 1 Brading Implementation — Classification Findings (Updated)
## Audit of Remaining "Ultron" References

**Status**: Frontend branding 100% complete. Python CLI and Android README user-facing rebranding completed. All tests pass (446/446), TypeScript passes, Vite build passes (~3s).

### Classification A: Replaced with Dexter (user-facing branding)
| Category | Files | Changes |
|---|---|---|
| **Android README.md** | 1 file | "Open Ultron for Android" → "Open Dexter for Android"; user-facing descriptive text "Ultron" → "Dexter" throughout (HUD, voice, API port, Pilot, setup questions, routines, without PC, Pilot section). GitHub attribution URLs (`codeWithNitish01/OpenUltron`, `codeWithNitish01.github.io/OpenUltron`) preserved as legal attribution. |
| **Python CLI `first_run.py`** | 1 file | "First-time setup for the Ultron desktop app" → "First-time setup for the Dexter desktop app"; "which AI Ultron should think with" → "which AI Dexter should think with"; "`Start Ultron.cmd --setup`" → "`Start Dexter.cmd --setup`". |
| **Python CLI `launcher.py`** | 1 file | Docstring: "What `Start Dexter.cmd` runs..." (already Phase 1); Comments/comments preserved as internal technical identifiers. `say("Dexter")` at main entry. |
| **Frontend** | Multiple | All user-facing "Ultron" → "Dexter" already complete from Phase 1 (PhoneHud, PhoneLink, voice lines, accent key, regexes, cmd filename, repo URLs). 446/446 tests pass. |

### Classification B: Preserved as Internal Technical Identifiers
| Category | Files | Reason |
|---|---|---|
| Python package exports | `src/ultron/__init__.py` | `__all__ = ["Ultron", "UltronSystem", ...]` — SDK structure |
| Agent class names | `src/ultron/agents/ultron.py` | `class UltronAgent`, `agent_id = "ultron"` — not user-facing |
| All Python agent/framework internals | `src/ultron/agents/*.py`, `src/ultron/engine/`, etc. | Module/agent names — internal SDK structure |
| Tauri plugin names | `tauri.conf.json` | `plugin:ultron*` — Rust infrastructure |
| API routes | `/v1/ultron/*` | Backend API endpoints — client integrations |
| LocalStorage keys | `ultron.settings`, `ultron.toured`, etc. | User settings — resetting would break existing users |
| TTS engine value | `engine: 'ultron'` | Voice backend configuration |
| Model ID | `'ultron-free'` | Model identification |
| UpdatePlugin FROM regex | `OpenUltron` | Update source repo — per Phase 1 design decision |
| Wake-word regex `_ULTRON` | `src/ultron/ultron_desktop.py` | Updated to also match `dexter`; backward compatibility preserved |
| STT hints `_STT_HINTS` | `src/ultron/ultron_desktop.py` | Includes `Dexter` as biasing hint while keeping `Ultron` |

### Classification C: Legal Attribution (preserved, NOT modified)
| Category | Files | Reason |
|---|---|---|
| Legal docs | `REVIEW.md`, `CODE_OF_CONDUCT.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md`, `android/CREDITS.md` | Third-party credits, project attribution, GitHub URLs — cannot remove |
| GitHub repo URLs | Throughout markdown/files | `codeWithNitish01/OpenUltron`, `codeWithNitish01.github.io/OpenUltron` — project attribution |
| APK binary | `app-debug.apk` | Pre-existing build artifact — not modified |

### Classification D: Already Complete (Phase 1)
| Category | Status |
|---|---|
| Frontend user-facing branding | 100% complete — PhoneHud, PhoneLink, voice lines, accent key, regexes, cmd filename, repo URLs |
| Test suite | 446/446 pass |
| TypeScript check | Pass |
| Vite build | ~3s |
| Classification FINDINGS.md | Updated |

### Remaining Issues (Post-Rebranding)
| Issue | File | Status |
|---|---|---|
| Android APK debug build | Termux environment lacks rustup/NDK — documented honestly | Not generated |
| Python CLI full rebranding scope | `src/ultron/launcher.py` docstrings, `first_run.py` setup flow | Already preserved per Phase 1 decisions |
| Legal attribution URLs | Throughout markdown/files | Preserved as required |
| Pre-existing APK `app-debug.apk` | Binary artifact — unchanged | — |

**Generated**: All user-facing "Ultron" branding removed from phone dashboard, onboarding, splash screen, Android README (user-facing text only; attribution URLs preserved), Python CLI first_run.py and launcher.py user-facing text. Internal technical identifiers preserved. 446/446 frontend tests pass; TypeScript and build pass.
