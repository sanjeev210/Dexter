# Credits

Pilot on Android (`PilotService.kt`) builds on ideas and code from
[OpenPhoneUse](https://github.com/joungminsung/OpenPhoneUse) by joungminsung, under this licence:

```
MIT License

Copyright (c) 2026 joungminsung

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

The instant commands (`CommandPlugin.kt`, `frontend/src/lib/commands.ts`) are adapted from
[Vikas Kashyap](https://github.com/vikas-kashyap97)'s Ultron phone app, contributed in #83.

## Offline Piper voice

The Android app can speak with offline Piper voices (`PiperEngine.kt`, `PiperModels.kt`,
`PiperVoiceStore.kt`) using these components:

- [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) v2.0.4: Apache-2.0. The Kotlin API
  in `com/k2fsa/sherpa/onnx/Tts.kt` is copied from that release and keeps its header.
  Its Android JNI libraries (`libsherpa-onnx-jni.so`, `libonnxruntime.so`, and supporting
  libraries) are fetched from the official `v2.0.4` release at build time.
- [piper-phonemize](https://github.com/csukuangfj/piper-phonemize) v1.6.1
  (`com.github.csukuangfj.piper-phonemize:piper-phonemize:v1.6.1`): GPL-3.0-or-later. It
  includes [espeak-ng](https://github.com/espeak-ng/espeak-ng) (GPL-3.0-or-later) and its
  espeak-ng-data assets.
- [Apache Commons Compress](https://commons.apache.org/proper/commons-compress/) 1.26.2:
  Apache-2.0, used to unpack voice archives on the phone.
- **Voice models are not bundled in the APK.** They are downloaded on demand from the
  [sherpa-onnx TTS models release](https://github.com/k2-fsa/sherpa-onnx/releases/tag/tts-models)
  and stored in app-private storage. Both models are licensed **CC BY-NC-SA 4.0**
  (non-commercial, attribution, share-alike) by their model cards:
  - `en_US-hfc_male-medium` (`vits-piper-en_US-hfc_male-medium`):
    https://huggingface.co/csukuangfj/vits-piper-en_US-hfc_male-medium
  - `hi_IN-pratham-medium` (`vits-piper-hi_IN-pratham-medium`):
    https://huggingface.co/csukuangfj/vits-piper-hi_IN-pratham-medium
