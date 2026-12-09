# iPhone audio diagnostic (temporary, opt-in)

Targets palette commit **`236e8fd`**. Does **not** change assets, gains, wheel playback, or saved mute/volume.

## Mac build (explicit opt-in)

```bash
npm run build:ios:audio-diag
npx cap open ios
```

That script:

1. Sets `NEXT_PUBLIC_AUDIO_DIAG=1` and `NEXT_PUBLIC_AUDIO_DIAG_BUILD=palette-236e8fd`
2. Swaps `audioDiagSlot.diag.tsx` over the stub so the panel is in the Capacitor export
3. Runs `npm run build:ios` (`CAPACITOR_BUILD=1` + `cap sync ios`)
4. Restores the stub so later default builds stay clean

Then pick the physical iPhone in Xcode and Cmd+R.

`npm run ios` / plain `npm run build:ios` leave the panel **out** (stub mount only).

## What you get on device

A bottom overlay (minimize with `_`) showing build id, mute/volume (read-only), effective gains, AudioContext state, and the last test report (fetch/decode, started vs skipped + reason, load/resume/late vs maxLateMs).

Buttons (manual taps only — no autoplay):

1. Normal production path for `nav_tick` or `confirm`
2. Preload that cue, then the same normal path
3a/3b. Same decoded buffer at the same gain → destination vs → sfxBus/compressor (sequential, no overlap)
4. Normal path with late-drop bypassed for that tap only

## Reading results

Do **not** claim a root cause until the phone distinguishes:

- fetch/decode failure
- AudioContext not running after resume
- `maxLateMs` drop
- bus/compressor vs direct silence
- started=yes but inaudible (low level) vs started=no (playback failure)

### Known Capacitor fetch quirk (fixed in loader)

Physical iPhone reported `HTTP 0` / `decode_failed_or_missing` for
`capacitor://localhost/sounds/palette/nav_tick.wav` while the 57 WAVs were present in the
app bundle. WKWebView `fetch` to the custom scheme often returns `status === 0` with
`ok === false`. The old palette path rejected `!res.ok` before reading the body; the wheel
still played via HTMLAudioElement. Shared loader now reads status-0 bodies only after
audio-container sniff (+ decode), with XHR fallback — gains/assets unchanged.
