# G80 ID8: Ambient MPH

Open **Ambient MPH** from Bishal M3’s Home page. With the car stationary and BMW ambient lighting on, select a profile in BMW’s ambient lighting menu, return to Ambient MPH, and assign the live profile to a speed range. Repeat for all three slots; slots may share a profile. Assignments survive restart, but the controller starts **off** every session. A fresh report of zero speed and all three captures are required to turn it on. Entering profile numbers in settings is not a substitute for capture.

The speed ranges are below 30, 30 to below 60, and 60+ MPH. Once a band is selected, the boundaries have 2 MPH of hysteresis on each side. A new band must hold for two seconds of fresh live speed, and profile writes are at least five seconds apart. The app reads Vehicle2’s `statusCarSpeed2` in 1/64 km/h units and converts it to MPH. It re-reads speed while stationary as well as listening for updates; missing, invalid, or older-than-2.5-second speed cannot select a profile. Demo mode does not control the lights. There is no verified music feed and no music-reactive mode.

A different profile reported by BMW while armed (other than the acknowledgement of the app’s in-flight write) turns adaptive control off without changing the driver’s selection. Losing ambient lighting or its provider, a refused write, or a missing acknowledgement also disarms it. Disable, **Stop all**, and app shutdown attempt to restore the profile observed at arming, but only while BMW still reports the app’s last confirmed profile and the lights are active. Restoration respects the write gap. Shutdown has a short window, so a recent change or pending bus operation may prevent restoration. Releasing Stop all does not re-arm this feature.

Only the native `de.bmw.body.interiorillumination.AmbientLight.currentInteriorLightProfile` setter is used, with a `currentLightProfileId` selected from profiles actually reported by BMW: captured assignments or the original profile observed at arming. No brightness, activation, flashing, diagnostic or legacy colour-slot commands are sent. The native profile interface and `COLOUR` enum approach are credited to [cauliflowermossgrape/idrive7-apps, `ambient_config/ambient.js`](https://github.com/cauliflowermossgrape/idrive7-apps/blob/main/apps/ambient_config/ambient.js); this controller is an independent implementation.

Offline test: `.scratch\tools\node8.exe kit\tools\test_m3_ambient.js`. It runs the controller and kit’s SOME/IP dispatch against fake proxies; it does not verify native behavior on the car.

## Automatic ambient screen preview

**Automatic** is a screen preview only. It uses the same five templates for live MPH and simulated drives. The [HTML preview](ambient-preview.html) runs locally with simulated speed, not a vehicle connection. The shared `apps/bishal_m3/ambientfade.js` model reads no signals, writes no settings or lights, and is independent of the speed ranges and BMW profiles above.

| Template (`id`) | Left door / dash / right door | Rise / fall (ms) | Fade-in pattern |
| --- | --- | ---: | --- |
| Glacier (`glacier`) | Blue / cyan / blue | 3000 / 1800 | Together |
| M Apex (`apex`) | Light blue / royal blue / M red | 1250 / 950 | Dash first |
| Aurora (`aurora`) | Emerald / ice mint / turquoise | 3800 / 2400 | Doors first |
| Ember (`ember`) | Red / orange / golden amber | 2400 / 3100 | Left sweep: left → dash → right |
| Violet Hour (`violet`) | Violet / hot pink / purple | 4600 / 2800 | Right sweep: right → dash → left |

Use `require('./ambientfade')` on MGU or `window.AmbientFade` after loading the classic browser script. `templates` lists `{ id, name, colors, riseMs, fallMs, pattern }` in the order above. `create(id)` returns an independent preview. Its `step(nowMs, mph)` returns `{ alpha, motion, levels }`: `alpha` is master opacity, and `levels` gives the three strip opacities from 0 to 1. Both `levels` and the `#RRGGBB` values in `colors` are ordered left door, dash, right door.

`select(id)` keeps the speed history, target, master progress and current strip opacities. The new pattern runs over the remaining fraction of the new duration, so changing templates while braking cannot relight a strip. Missing or unknown IDs use Glacier. `reset()` clears speed history and opacity but keeps the selected template.

The first moving sample targets full opacity. A change of at least 0.75 MPH from the last accepted trend sample targets full on acceleration or zero on slowdown; smaller changes are steady and keep the target. The preview stops at 0.5 MPH or below and starts moving again at 1 MPH. Supply `null` when the speed is stale or unavailable (the model cannot tell a repeated old value from fresh cruise data). Missing or invalid speed reports `waiting`, targets zero, and clears the speed baseline. A gap of 2.5 seconds between calls also clears that baseline, so the next valid speed is treated as a first sample. Backward clock steps contribute no elapsed time. A non-finite timestamp reports `waiting` and targets zero without advancing the clock.

Each reversal starts from the master and strip opacities already reached. With `t = clamp(elapsedMs / durationMs, 0, 1)`, master opacity is `from + (target - from) * t² * (3 - 2t)`. Glacier moves all strips together. Other patterns use the same easing over staggered intervals: the first strip or pair starts immediately, the middle of a sweep starts one eighth of the way through, and the last starts one quarter of the way through. Fade-out reverses that order. All strips reach the exact target by the end of the fade. Repeated samples with the same target do not restart it.

`demoMph(elapsedMs)` loops every 20 seconds: 0–7 s accelerates from 0 to 45 MPH, 7–12 s cruises, 12–18 s slows to zero, and 18–20 s stays stopped.

Offline test: `.scratch\tools\node8.exe kit\tools\test_m3_ambient_fade.js`. It drives the CommonJS export and the classic-script `window` export with simulated times and speeds, without a car or browser renderer.
