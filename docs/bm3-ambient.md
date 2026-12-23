# G80 ID8: Ambient MPH

**Home → Ambient MPH** in Bishal M3 requires a **touch-capable GPU renderer**. With the Software renderer, the kit’s `Display` reports `own=false` and provides no touch targets.

With the car stationary and BMW ambient lighting on, select a profile in BMW’s ambient lighting menu, return to Ambient MPH, and assign the live profile to a speed range. Repeat for all three slots; slots may share a profile. Assignments survive restart, but the controller starts **off** every session. A fresh report of zero speed and all three captures are required to turn it on. Entering profile numbers in settings is not a substitute for capture.

The speed ranges are below 30, 30 to below 60, and 60+ MPH. Once a band is selected, the boundaries have 2 MPH of hysteresis on each side. A new band must hold for two seconds of fresh live speed, and profile writes are at least five seconds apart. The app reads Vehicle2’s `statusCarSpeed2` in 1/64 km/h units and converts it to MPH. It re-reads speed while stationary as well as listening for updates; missing, invalid, or older-than-2.5-second speed cannot select a profile. Demo mode does not control the lights. The native app has no verified music feed or music-reactive mode.

A different profile reported by BMW while armed (other than the acknowledgement of the app’s in-flight write) turns adaptive control off without changing the driver’s selection. Losing ambient lighting or its provider, a refused write, or a missing acknowledgement also disarms it. Disable, **Stop all**, and app shutdown attempt to restore the profile observed at arming, but only while BMW still reports the app’s last confirmed profile and the lights are active. Restoration respects the write gap. Shutdown has a short window, so a recent change or pending bus operation may prevent restoration. Releasing Stop all does not re-arm this feature.

Only the native `de.bmw.body.interiorillumination.AmbientLight.currentInteriorLightProfile` setter is used, with a `currentLightProfileId` selected from profiles actually reported by BMW: captured assignments or the original profile observed at arming. No brightness, activation, flashing, diagnostic or legacy colour-slot commands are sent. The native profile interface and `COLOUR` enum approach are credited to [cauliflowermossgrape/idrive7-apps, `ambient_config/ambient.js`](https://github.com/cauliflowermossgrape/idrive7-apps/blob/main/apps/ambient_config/ambient.js); this controller is an independent implementation.

Offline test: `.scratch\tools\node8.exe kit\tools\test_m3_ambient.js`. It runs the controller and kit’s SOME/IP dispatch against fake proxies; it does not verify native behavior on the car.

## Automatic ambient screen preview

**Automatic only changes the drawing on screen.** Its 25 presets are not BMW profiles. They need no assignments and do not send vehicle, light or brightness commands. The shared `apps/bishal_m3/ambientfade.js` model reads no signals and writes no settings.

### Native app

1. With the touch-capable GPU renderer active, tap **Home → Ambient MPH → Automatic**. If adaptive lighting is on, turn it off first and wait for the profile handoff to finish.
2. Use `<` and `>` to cycle through the five collections. Browsing leaves the active preset unchanged. Select a preset below the collection name to apply it to the preview.
3. **Live** uses the speed supplied by the app, or waits if none is available. While parked, choose **Simulate drive** to try a full cycle. **Return to live** or a positive live speed ends the simulation and resets the fade. **Back to Ambient MPH** exits the preview.

### Browser

Open [ambient-preview.html](ambient-preview.html) locally with the repository layout intact. Choose a collection tab, then a preset card. Pause or resume the simulated drive, drag **Set speed**, or hold **Accelerate** or **Brake**. There is no vehicle connection.

**Music is optional and browser-only.** Choose a local audio file and press Play. Web Audio analyzes playback in the browser for the on-screen visualization. It does not control vehicle playback or capture audio from the vehicle. The native Automatic preview responds to speed, not music.

See [ID8 options](id8-options.html) for catalogue ideas, not installation instructions.

### Presets and timing

**L / D / R** means left door / dash / right door. The colours and delays are always listed in that order. `+` means simultaneous starts; arrows show the fade-in sequence. Fade-out reverses it. Delays are in sixteenths of the fade duration. For example, Ember starts the left door immediately, the dash after 300 ms and the right door after 600 ms.

| Collection | Preset (`id`) | Colours L / D / R | Rise / fall (ms) | Fade in | Delays L / D / R |
| --- | --- | --- | ---: | --- | --- |
| Originals | Glacier (`glacier`) | `#388CFF #57F5FF #388CFF` | 3000 / 1800 | Together: L+D+R | 0 / 0 / 0 |
| Originals | M Apex (`apex`) | `#62CCFF #426BFF #FF3245` | 1250 / 950 | Dash first: D → L+R | 4 / 0 / 4 |
| Originals | Aurora (`aurora`) | `#17EB91 #BAFFEB #13E2D0` | 3800 / 2400 | Doors first: L+R → D | 0 / 4 / 0 |
| Originals | Ember (`ember`) | `#FF3D2E #FF801F #FFCA36` | 2400 / 3100 | Left sweep: L → D → R | 0 / 2 / 4 |
| Originals | Violet Hour (`violet`) | `#9466FF #FF45B8 #CF57FF` | 4600 / 2800 | Right sweep: R → D → L | 4 / 2 / 0 |
| Motorsport | Redline (`redline`) | `#ED1653 #FF4921 #FF2242` | 1000 / 1050 | Dash left: D → L → R | 1 / 0 / 3 |
| Motorsport | Pit Lane (`pitlane`) | `#FFE447 #F5FAFF #FFB515` | 1450 / 1200 | Left first: L → D+R | 0 / 3 / 3 |
| Motorsport | Slipstream (`slipstream`) | `#00D4FF #3664FF #A3F0FF` | 1700 / 1100 | Right cross: R → L → D | 2 / 5 / 0 |
| Motorsport | Chicane (`chicane`) | `#ACFF26 #00EB9D #FFF154` | 1550 / 1300 | Dash right: D → R → L | 4 / 0 / 2 |
| Motorsport | Victory (`victory`) | `#FFB638 #FFE5A3 #FF485F` | 2000 / 1550 | Right last: L+D → R | 0 / 0 / 4 |
| After Dark | Neon Alley (`neon`) | `#06F2FF #FF3798 #715BFF` | 1850 / 1450 | Left cross: L → R → D | 0 / 4 / 2 |
| After Dark | Blacklight (`blacklight`) | `#6D4BFF #AD53FF #527BFF` | 3150 / 2000 | Right first: R → L+D | 4 / 4 / 0 |
| After Dark | Velvet (`velvet`) | `#CD266B #FF7094 #9F42C8` | 3650 / 2700 | Left last: D+R → L | 4 / 0 / 0 |
| After Dark | Moonrise (`moonrise`) | `#6B84DF #E6F2FF #79B1FE` | 4250 / 3000 | Dash first: D → L+R | 3 / 0 / 3 |
| After Dark | Synthwave (`synth`) | `#FF5478 #A43EFF #1CD4FF` | 2200 / 1650 | Right sweep: R → D → L | 5 / 3 / 0 |
| Horizon | First Light (`dawn`) | `#FF94A1 #FFE2BD #B4ABFF` | 4400 / 2900 | Dash left: D → L → R | 3 / 0 / 5 |
| Horizon | Lagoon (`lagoon`) | `#1C97F2 #24EED4 #B6FFD5` | 3250 / 2100 | Left sweep: L → D → R | 0 / 1 / 3 |
| Horizon | Mirage (`mirage`) | `#FFB071 #FFDF80 #84DAFF` | 2700 / 1750 | Right cross: R → L → D | 1 / 3 / 0 |
| Horizon | Sundown (`sundown`) | `#FFBE47 #FF5F52 #BD47BE` | 4000 / 3050 | Right first: R → L+D | 3 / 3 / 0 |
| Horizon | Twilight (`twilight`) | `#475CFF #8C9CFF #45CDFF` | 3550 / 2600 | Doors first: L+R → D | 0 / 5 / 0 |
| Elements | Copper (`copper`) | `#D85A33 #FFC099 #EA8E4D` | 2850 / 2250 | Left first: L → D+R | 0 / 5 / 5 |
| Elements | Jade (`jade`) | `#08BB86 #85FFAF #11D399` | 3400 / 2450 | Right last: L+D → R | 0 / 0 / 3 |
| Elements | Plasma (`plasma`) | `#FF4473 #FFF284 #B06CFF` | 1350 / 1000 | Dash right: D → R → L | 3 / 0 / 1 |
| Elements | Titanium (`titanium`) | `#8DADC9 #F0FAFF #AECDE0` | 2500 / 1850 | Doors first: L+R → D | 0 / 3 / 0 |
| Elements | Opal (`opal`) | `#6AF4EA #FFBDE4 #C0B2FF` | 4150 / 2850 | Left cross: L → R → D | 0 / 5 / 3 |

### Speed preview API

Use `require('./ambientfade')` on MGU or `window.AmbientFade` after loading the classic browser script. `templates` lists `{ id, name, colors, riseMs, fallMs, pattern, collection }` in the order above, five consecutive entries per collection. `create(id)` returns an independent preview. Its `step(nowMs, mph)` returns `{ alpha, motion, levels }`: `alpha` is master opacity, and `levels` gives the three strip opacities from 0 to 1. Both `levels` and the `#RRGGBB` values in `colors` are ordered left door, dash, right door.

`select(id)` keeps the speed history, target, master progress and current strip opacities. The new pattern runs over the remaining fraction of the new duration, so changing templates while braking cannot relight a strip. Missing or unknown IDs use Glacier. `reset()` clears speed history and opacity but keeps the selected template.

The first moving sample targets full opacity. A change of at least 0.75 MPH from the last accepted trend sample targets full on acceleration or zero on slowdown; smaller changes are steady and keep the target. The preview stops at 0.5 MPH or below and starts moving again at 1 MPH. Supply `null` when the speed is stale or unavailable (the model cannot tell a repeated old value from fresh cruise data). Missing or invalid speed reports `waiting`, targets zero, and clears the speed baseline. A gap of 2.5 seconds between calls also clears that baseline, so the next valid speed is treated as a first sample. Backward clock steps contribute no elapsed time. A non-finite timestamp reports `waiting` and targets zero without advancing the clock.

Each reversal starts from the master and strip opacities already reached. With `t = clamp(elapsedMs / durationMs, 0, 1)`, master opacity is `from + (target - from) * t² * (3 - 2t)`. Each strip uses the same easing after its delay. If the largest delay in the row is `m`, a strip with delay `d` waits `d/16` of the rise or `(m-d)/16` of the fall. Its transition then takes `(16-m)/16` of that fade. All strips reach the exact target by the end, without flashing. Repeated samples with the same target do not restart the fade.

`demoMph(elapsedMs)` loops every 20 seconds: 0–7 s accelerates from 0 to 45 MPH, 7–12 s cruises, 12–18 s slows to zero, and 18–20 s stays stopped.

Offline test: `.scratch\tools\node8.exe kit\tools\test_m3_ambient_fade.js`. It drives the CommonJS export and the classic-script `window` export with simulated times and speeds, without a car or browser renderer.
