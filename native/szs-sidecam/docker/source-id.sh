#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 SzymonStach19
# Changed for bishal_m3 (G80, iDrive 8), 2026-12-20: the version from package-id8/.
# One short number for all the head unit's program is built from: `szs-sidecam --version` prints it, and
# package-id8/BUILD_INFO has it.
cd "$(dirname "$0")/.." || exit 1
export LC_ALL=C
files() {
    find src car vendor -type f \( -name '*.h' -o -name '*.cpp' -o -name '*.symbols' \) ! -name 'fake_msdk.*' | sort
    echo docker/Dockerfile
    echo docker/car.mk
    echo docker/stub.awk
}
all() {
    files | while read -r f; do
        echo "== $f"
        cat "$f"
    done
    grep '"version"' package-id8/component.json
}
if command -v sha256sum > /dev/null; then all | sha256sum | cut -c1-12; else all | shasum -a 256 | cut -c1-12; fi
