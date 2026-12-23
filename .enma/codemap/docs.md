# Code map: docs

Written through codemap_write. One entry per --- block; values are JSON. Freshness is computed when read, never stored here.

---
file: "docs/ambient-music.js"
symbol: "attach"
ordinal: 0
kind: "how"
text: "Browser-only local-file audio visualization. Reuses a single Web Audio media element source and analyser. levels() returns smoothed [bass, mid, treble] only during actual playback; docs/ambient-preview.html maps these to the three visible lighting zones and falls back to the existing vehicle-speed simulation when null. No native in-car audio feed."
hash: "span:0d498e10fea1f6db"
written: "2026-12-23"
commit: "0fca965"
by: "core"
---

---
file: "docs/id8-options.html"
kind: "where"
text: "Browser-only offline G80 shortlist. Consumes window.ID8_OPTIONS from id8-options-data.js (MGU Apps Explorer ID8 metadata excluding variants). Uses catalogue keys, not titles, to keep distinct sources. syncPlan reads legacy shortlist plus per-key selections; planText builds the copyable option list. The Lighting studio link opens ambient-preview.html. Neither page is deployed to the vehicle."
hash: "content:6fe98cf99355e85d"
written: "2026-12-23"
commit: "0fca965"
by: "core"
---
