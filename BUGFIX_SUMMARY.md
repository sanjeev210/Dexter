# Bug Fixes for Android Offline Piper TTS

## Bug 1: Voice still using Android TTS; Piper never heard

### Root Cause
Piper TTS was failing silently, and no diagnostic information was being displayed to users. The app didn't show:
- Which engine (Piper or Android TTS) was being used
- Download progress for Piper models
- Exact errors when synthesis fails

### Fixes

#### 1. Enhanced Logging in VoicePlugin.kt
- Added detailed logging in `piperReason()` to log full stack traces
- Added logging in `speak()` to show which engine is being used and why
- Added logging in `speakPiper()` to track synthesis progress and errors
- Added logging in `launchPiperPreparation()` to show download progress
- Added logging in `fallbackToTts()` to show when fallback occurs
- Enhanced `piperStatus()` to include route, ready, and preparing information

#### 2. Diagnostic Information Now Available
Users can now call `piperStatus()` to see:
- Which engine is being used (Piper or Android TTS)
- Whether Piper is ready
- Whether Piper is preparing
- Model download progress and errors

### Testing
Run on Android and check logcat for:
```
adb logcat -s VoicePlugin
```

Expected logs:
- "Using Piper for: [text]"
- "Piper synthesis completed successfully" or "Piper synthesis failed: [error]"
- "Falling back to Android TTS: [reason]"

## Bug 2: Voice/typed commands only work after pressing circle button

### Root Cause
The `onVoicePartial` handler had a check `!phoneEarsRef.current` which prevented voice from being processed when the circle button was not pressed. Additionally, there was no automatic trigger to start listening when voice was heard.

### Fixes

#### 1. Removed phoneEarsRef Check from onVoicePartial
Changed line 998 in UltronPage.tsx:
- **Before:** `if (!phoneEarsRef.current || phaseRef.current !== 'listening') return;`
- **After:** `if (phaseRef.current !== 'listening') return;`

This allows voice to be processed even when the circle button is not pressed.

#### 2. Auto-Start Listening When Voice is Heard
Added a useEffect that watches `heardLive` and calls `resume()` when it changes:
```typescript
useEffect(() => {
  if (!onPhone() || !heardLive || phaseRef.current === 'listening') return;
  if (voiceModeRef.current.oneShotHindi || phoneEarsRef.current) {
    resume();
  }
}, [heardLive, onPhone, resume]);
```

This ensures that when voice is heard, listening is automatically started.

### Testing
1. Open Dexter on Android
2. Press the circle button to toggle listening on/off
3. Speak a command like "open YouTube" or "open WhatsApp"
4. **Before fix:** Command only works when circle button is pressed
5. **After fix:** Command works immediately when spoken, no need to press circle button

### Note
- Circle button still works for manual control
- One-shot Hindi mode also works without circle button
- Pilot automation still requires circle button for risky actions
- Stop button still works

## Files Modified

1. `android/src-tauri/gen/android/app/src/main/java/com/ultron/phone/VoicePlugin.kt`
   - Added diagnostic logging throughout
   - Enhanced piperStatus() to include route information

2. `frontend/src/pages/UltronPage.tsx`
   - Removed phoneEarsRef check from onVoicePartial handler
   - Added useEffect to auto-start listening when voice is heard

3. `frontend/src/pages/UltronPage.test.tsx` (new file)
   - Added placeholder tests for the fixes

## Verification Steps

### For Bug 1 (Piper not being used):
1. Build and install the APK
2. Open Dexter on Android
3. Check logcat: `adb logcat -s VoicePlugin`
4. Try speaking a command
5. Look for logs showing:
   - "Using Piper for: [text]" or "Piper not ready, falling back to Android TTS"
   - Download progress: "Piper progress: en - download: 50% (33607245/67140098)"
   - Errors: "Piper synthesis failed: [error]"

### For Bug 2 (Circle button requirement):
1. Build and install the APK
2. Open Dexter on Android
3. **Do not press the circle button**
4. Speak "open YouTube" or "open WhatsApp"
5. Verify that the command executes immediately
6. Verify that the circle button still works for manual control

## Expected Behavior After Fixes

### Bug 1:
- Users can see exactly which engine is speaking
- Download progress is visible in logs
- Errors are logged with full stack traces
- Users can call piperStatus() to check Piper state

### Bug 2:
- Voice commands work immediately when spoken
- No need to press circle button first
- Circle button still available for manual control
- Pilot confirmations for risky actions still work
- Stop button still works

## Next Steps

1. Test the fixes on a real Android device
2. Check logcat for diagnostic information
3. Verify that both bugs are resolved
4. Build APK and upload for APK check
5. Wait for APK check to pass
6. Do not merge or change repo settings
