# Code map: apps/bishal_m3

Written through codemap_write. One entry per --- block; values are JSON. Freshness is computed when read, never stored here.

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
