# Code map: native/szs-sidecam/src

Written through codemap_write. One entry per --- block; values are JSON. Freshness is computed when read, never stored here.

---
file: "native/szs-sidecam/src/ask.cpp"
symbol: "parse_ask"
ordinal: 0
kind: "how"
text: "show boxes are validated against the map area set by set_map_area (szs-sidecam --map WxH, parsed in car/program.cpp run_program); default kMapW x kMapH = 1088x480 (iDrive 7). The ID8 unit package-id8/szs-sidecam-id8.service passes --map 872x720 (cluster-render ID8 map target 874x749, video max 720 high, width multiple of 4). An app sending a 1088-wide box to the ID8 service gets \"the box is not on the map\"."
evidence: "`!number(v, \"box.h\", 64, g_map_h, &h) || x + w > g_map_w || y + h > g_map_h) {`"
hash: "span2:22733877b5e0beac"
quote: "quote:4df7b9da495b5894"
written: "2026-12-21"
commit: "f9b275e"
by: "coder"
---
