# Code map: apps/bishal_m3

Written through codemap_write. One entry per --- block; values are JSON. Freshness is computed when read, never stored here.

---
file: "apps/bishal_m3/ambient.js"
symbol: "start"
ordinal: 0
kind: "how"
text: "Ambient MPH uses epoch/revision-guarded AmbientLight and Vehicle2 reports, persistent per-slot capture provenance, and a session-only arm. The kit setter checks live eligibility at dispatch. Only a matching profile report establishes ownership for best-effort restore; a different report disarms."
hash: "span:dc150dbaab9952e2"
written: "2026-12-23"
commit: "6d30717"
by: "coder"
retired: true
reason: "replaced by core, 2026-12-23"
retired_by: "core"
retired_at: "2026-12-23"
---

---
file: "apps/bishal_m3/ambient.js"
symbol: "start"
ordinal: 0
kind: "how"
text: "Ambient MPH profile control: Vehicle2 speedVehicleCentreOfGravity must be an own integer field; convert from 1/64 km/h, expire after 2.5s. Epoch/revision guard getters. Session-only arm requires fresh stationary speed, active AmbientLight and three captured settings with provenance. signals.set checks eligibility at dispatch; only confirmed profile ownership allows best-effort restoration. No brightness writes."
hash: "span:63f89996e2a5f790"
written: "2026-12-23"
commit: "6d30717"
by: "core"
retired: true
reason: "replaced by frontend, 2026-12-23"
retired_by: "frontend"
retired_at: "2026-12-23"
---

---
file: "apps/bishal_m3/ambient.js"
symbol: "start"
ordinal: 0
kind: "how"
text: "Ambient MPH uses epoch/revision-guarded AmbientLight and Vehicle2 reports, per-slot capture provenance and session arm. speed(now) returns null on stale/demo; dispatch guard rechecks write eligibility. Matching reports track ownership for best-effort restore."
hash: "span:63f89996e2a5f790"
written: "2026-12-23"
commit: "6d30717"
by: "frontend"
retired: true
reason: "replaced by frontend, 2026-12-23"
retired_by: "frontend"
retired_at: "2026-12-23"
---

---
file: "apps/bishal_m3/ambient.js"
symbol: "start"
ordinal: 0
kind: "how"
text: "Ambient MPH profile control: Vehicle2 speedVehicleCentreOfGravity must be an own integer field; convert from 1/64 km/h, expire after 2.5s. Epoch/revision guard getters. Session-only arm requires fresh stationary speed, active AmbientLight and three captured settings with provenance. signals.set checks eligibility at dispatch; only confirmed profile ownership allows best-effort restoration. No brightness writes. model().mph is null on stale/demo. When disabled, model().handingBack remains true while original or pending is non-null, so Automatic can wait for handoff."
hash: "span:5193ea9fa89aa04e"
written: "2026-12-23"
commit: "6d30717"
by: "core"
---

---
file: "apps/bishal_m3/ambientfade.js"
kind: "where"
text: "Automatic templates are defined once for both previews. The CommonJS module and the classic browser script (window.AmbientFade) share templates, demoMph and create(id); step returns alpha, motion and three independent levels ordered left, dash, right. This is preview math, independent of the BMW profile controller."
see_also: "apps/bishal_m3/main.js drawAutomatic; docs/ambient-preview.html"
hash: "content:2d0e93f13d57cfb0"
written: "2026-12-23"
commit: "6d30717"
by: "core"
retired: true
reason: "replaced by core, 2026-12-23"
retired_by: "core"
retired_at: "2026-12-23"
---

---
file: "apps/bishal_m3/ambientfade.js"
kind: "where"
text: "Automatic templates shared by native and browser are in templates (25, with .collection groups); zone order is left, dashboard, right. Exports create(id), demoMph, templates as CommonJS and window.AmbientFade. step() returns master alpha, motion and three zone levels. Independent of the car's actual profile controller."
see_also: "apps/bishal_m3/main.js drawAutomatic; docs/ambient-preview.html"
hash: "content:6513155dbd5059cd"
written: "2026-12-23"
commit: "0fca965"
by: "core"
---

---
file: "apps/bishal_m3/blindspot.js"
symbol: "start"
ordinal: 0
kind: "how"
text: "The lazy wake starts an optional, subscription-only LateralCollisionAvoidance watch. model().laneWarning expires after 2 s; laneAlert counts valid BMW side fields and transitions into a continuous eligible signal/warning overlap. It uses live gear and direction, no camera enablement/video gate, and neither drives camera decisions nor plays audio. The original camera path still ticks every 200 ms, with immediate gear/turn handling."
hash: "span:ac9dfc7262b0d8a2"
written: "2026-12-22"
commit: "3f0f315"
by: "coder"
---

---
file: "apps/bishal_m3/main.js"
kind: "where"
text: "M3's mgu.run wires the background seat and blind controllers; select() handles tab + next/prev and wakes Blind Spot on page 2. sidepage.js uses the kit's shared MAIN frame, blindshot.js example and controller.model() (not Car demo speed)."
hash: "shape:9b8188f01e113fb6"
written: "2026-12-21"
commit: "f9b275e"
by: "frontend"
retired: true
reason: "replaced by frontend, 2026-12-23"
retired_by: "frontend"
retired_at: "2026-12-23"
---

---
file: "apps/bishal_m3/main.js"
kind: "where"
text: "mgu.run wires seat and blind controllers. select() handles tab + next/prev, wakes Blind Spot on page 2. Page 3 drawFlex supplies the flex:read target. readFlex and Fuel poll share connect(), busy and epoch; invalidate drops pending diagnostics on page/lifecycle changes."
hash: "shape:9b8188f01e113fb6"
written: "2026-12-23"
commit: "6d30717"
by: "frontend"
retired: true
reason: "replaced by frontend, 2026-12-23"
retired_by: "frontend"
retired_at: "2026-12-23"
---

---
file: "apps/bishal_m3/main.js"
kind: "where"
text: "mgu.run wires seat and blind controllers. select() handles tab + next/prev, wakes Blind Spot on page 2. sidepage.js uses the shared MAIN frame, blindshot.js example and controller.model() (not Car demo speed). Page 3 drawFlex supplies the flex:read target. readFlex and Fuel poll share connect(), busy and epoch; invalidate drops pending diagnostics on page/lifecycle changes."
hash: "shape:9b8188f01e113fb6"
written: "2026-12-23"
commit: "6d30717"
by: "frontend"
retired: true
reason: "replaced by frontend, 2026-12-23"
retired_by: "frontend"
retired_at: "2026-12-23"
---

---
file: "apps/bishal_m3/main.js"
kind: "where"
text: "mgu.run wires seat, blind and ambient controllers. Ambient MPH is Home's ambientOpen subpage (drawAmbient); select clears it on tab or next/prev, wakes Blind Spot on page 2. sidepage.js draws the blind controller model. Page 3 drawFlex supplies flex:read. readFlex and Fuel poll share connect(), busy and epoch; invalidate drops pending diagnostics on page/lifecycle changes."
hash: "shape:9b8188f01e113fb6"
written: "2026-12-23"
commit: "6d30717"
by: "frontend"
retired: true
reason: "replaced by frontend, 2026-12-23"
retired_by: "frontend"
retired_at: "2026-12-23"
---

---
file: "apps/bishal_m3/main.js"
kind: "where"
text: "mgu.run wires seat, blind and ambient controllers. Ambient MPH is Home's ambientOpen subpage (drawAmbient), with preview session drawAutomatic using ambientfade and MAIN's loop. select clears subpages on tab or next/prev, wakes Blind Spot on page 2. sidepage.js draws the blind controller model. Page 3 drawFlex supplies flex:read. readFlex and Fuel poll share connect(), busy and epoch; invalidate drops pending diagnostics and preview on lifecycle changes."
hash: "shape:3d0753c3ee28e2e0"
written: "2026-12-23"
commit: "6d30717"
by: "frontend"
retired: true
reason: "replaced by core, 2026-12-23"
retired_by: "core"
retired_at: "2026-12-23"
---

---
file: "apps/bishal_m3/main.js"
kind: "where"
text: "mgu.run wires seat, blind and ambient controllers. Home's ambientOpen subpage (drawAmbient) opens a screen-only drawAutomatic session; drawTemplates selects shared ambientfade patterns without changing MPH. MAIN loop drives preview. select clears subpages on tab or next/prev, wakes Blind Spot on page 2. sidepage.js draws blind controller state. Page 3 drawFlex supplies flex:read. readFlex and Fuel poll share connect(), busy and epoch; invalidate drops pending diagnostics and preview on lifecycle changes."
hash: "shape:3d0753c3ee28e2e0"
written: "2026-12-23"
commit: "6d30717"
by: "core"
retired: true
reason: "replaced by core, 2026-12-23"
retired_by: "core"
retired_at: "2026-12-23"
---

---
file: "apps/bishal_m3/main.js"
kind: "where"
text: "mgu.run wires seat, blind and ambient controllers. Home's ambientOpen subpage (drawAmbient) opens a screen-only drawAutomatic session. browse() makes a fresh list per collection; drawTemplates uses shared ambientfade colors and timings. MAIN loop drives preview. select clears subpages on tab or next/prev, wakes Blind Spot on page 2. sidepage.js draws blind controller state. Page 3 drawFlex supplies flex:read. readFlex and Fuel poll share connect(), busy and epoch; invalidate drops pending diagnostics and preview on lifecycle changes."
hash: "shape:6d2720ab823aa12f"
written: "2026-12-23"
commit: "0fca965"
by: "core"
---

---
file: "apps/bishal_m3/seat_light.js"
symbol: "blocked"
ordinal: 0
kind: "how"
text: "Seat lights hold gate: holds BDC output 45 only if switch ON + confirmed record (settings seatLightsMapping l1..l4, set on the kit settingsRow sheet in seatlights.js; not in app.json schema) + not demo 'on' + no Stop all + TASU ready + VehicleCondition known; parked(1-3)+engine off releases after lockSettleMs. Requests gated by seat_uds.js check() (BDC only, one record). Wired from main.js impl.background via seatlights.start(bg)."
hash: "span:e2e7543aff2173f0"
written: "2026-12-20"
commit: "f9b275e"
by: "coder"
---
