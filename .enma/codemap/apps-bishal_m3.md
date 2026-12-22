# Code map: apps/bishal_m3

Written through codemap_write. One entry per --- block; values are JSON. Freshness is computed when read, never stored here.

---
file: "apps/bishal_m3/blindspot.js"
symbol: "start"
ordinal: 0
kind: "how"
text: "Blind Spot controller, started from main.js background() as ctx.background.side. Asleep (no car/camera watch, socket or tick) until settings.active === true, model() is called, act.test(), or the blind-camera.json memo holds a leftover client/view. Exception: with drivers === 'own', profiles() watches SessionManager (+1 s guest timer) even while asleep, so a signed-in profile whose switch is on sets active and wakes it. tick() every 200 ms: blinddecide -> blindcamera.tick -> blindlink.tick; a gear change (incl. 255 -> stage undefined), or a speed report other than 0 while a test runs, ticks at once. A why in RELEASE gives the camera back at once; blindcamera giveBack sends the restore even before the asked view is reported, unless the state is taken or differs from `before`. Contract: .scratch/backendbs/contract.txt."
evidence: "`const release = RELEASE.indexOf(now0.why) >= 0;`"
hash: "span:60ce226c6fb8daaa"
quote: "quote:024603892af99a40"
written: "2026-12-21"
commit: "f9b275e"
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
