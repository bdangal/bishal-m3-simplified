// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 SzymonStach19
// Changed for bishal_m3 (G80, iDrive 8), 2026-12-20: the map area can be set (set_map_area).
/* What the app asks, and what it gets back: one JSON object per line on a unix
 * socket (apps/szs_blindspot/link.js has the other end).
 *
 *   {"op":"hello","v":1,"app":"szs_blindspot"}
 *   {"op":"show","camera":"left","lease":1500,"box":{"x":0,"y":0,"w":1088,"h":480},
 *    "lit":{"x":270,"w":548},"zoom":100,"across":0,"down":50,"mirror":true}
 *   {"op":"hide"}
 *   {"op":"sample","secs":6}          the stream as it comes into a file: a check made by hand, not the app's
 *
 * box and lit are places on the cluster's map area: where the picture lies,
 * and the columns that stay as bright as they came (cut.h, Look). Without
 * lit all of it stays.
 *
 * Nothing it gets is trusted: a line that is not such an object, a camera
 * that is not a side, a box outside the map area, or a part outside the box
 * is no ask. */
#ifndef SIDECAM_ASK_H
#define SIDECAM_ASK_H

#include <stddef.h>
#include <string>

#include "sidecam.h"

namespace sidecam {

struct Ask {
    enum Op { None, Hello, Show, Hide, Sample } op = None;
    sidecam::Show show;
    int secs = 0;
};

static const uint32_t kMapW = 1088, kMapH = 480;
static const size_t kMaxLine = 4096;

/* The map area asks are held against: kMapW x kMapH (iDrive 7) unless set (szs-sidecam --map). */
void set_map_area(uint32_t w, uint32_t h);
uint32_t map_w();
uint32_t map_h();

/* op None, with *err, for anything that is not one of the asks above. */
Ask parse_ask(const std::string &line, std::string *err);

/* The state line for the app, without its newline. */
struct Report {
    const char *version = "", *decoder = "";
    bool shown = false;          /* a picture of the asked side is on the cluster */
    double fps = 0;
    std::string map;             /* what the cluster does with it: "hidden", "waiting", "shown", "blocked" */
    std::string fault, why;      /* what is wrong, in a word for the app, and the reason for its log; empty: nothing */
    std::string sample;          /* the file being or last written */
};
std::string state_line(const Sidecam::Stats &s, const Report &r);

}  // namespace sidecam

#endif
