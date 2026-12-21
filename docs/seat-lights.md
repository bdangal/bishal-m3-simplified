# Seat lights (experimental)

Keeps the illuminated logos in the front headrests lit by holding a body controller (BDC) lamp output on through
the head unit's diagnostic link. Adapted from [Seat Lights](https://github.com/grabandrey/idrive-apps/tree/main/packages/seatlights)
by Andrei Grab (MIT, see `apps/bishal_m3/NOTICE`).

**Off by default, and it sends nothing to the car until you confirm it for your car.** Upstream found the logos on
output 45 of a **G87 M2**'s BDC. That mapping has **not been verified on a G80**. On the G87 the same output also
lights the exterior door handles; expect the same if it works here.

## Prerequisites

All of these, or the feature stays idle:

1. Bishal's M3 0.5.0 or later, with the GPU renderer (`idrive7-renderd`): the confirmation is only offered on the
   settings the renderer draws. Without it there is no way to confirm, so nothing is ever sent.
2. Your own verification **on this car**, outside this app, that:
   - BDC (0x40) lamp output **45** (`22 E3B9`, or `22 4500` on older BDCs, byte 45) is the seat logos, and
   - which **one** record layout the BDC accepts for it: `03 2C 01`, `03 00 2C 01`, `03 2C 01 00` or `03 2C 00 01`
     (the request is `2F E3B5 <record>`, or `2F 4501 <record>`).

   The app does not search for either. Readback checks BDC output states only. It cannot tell which physical
   lights output 45 controls, so an incorrect mapping can pass the check.
3. The car sends its vehicle state (`VehicleCondition`). If this head unit lacks that interface the app installs
   without it and Seat lights never holds.
4. Demo data not set to **Always**.
5. No diagnostic or coding tool connected, and Light Logger's **Keep on** (or upstream Seat Lights) off: they would
   use the same output and session.

## Activation

1. Settings > **Seat lights** (row at the bottom) > **Confirmed for this car**: pick the record you verified.
   It is only offered while the switch is OFF.
2. Settings > **Front headrest lights (experimental)**: ON. The Seat lights row shows what it is doing.

The switch and the confirmation are kept in the app's settings (`settings.json`). The safe-mode page's reset to
defaults clears the confirmation; changing it while the switch is ON (e.g. a Settings history rollback, even one
that also changes other settings) hands the output back and switches it OFF; the new record is never sent.

## What it does

| Situation | Seat lights |
|---|---|
| switch ON, confirmed, car not parked (VehicleCondition 5-12: unlocked / ignition / driving) | `10 03`, then `2F <ctl> <record on>` every second |
| first hold after each app start | read back after 0.7 s: output 45 must read lit (whatever it was before) and no other output newly on, else handed back and switched OFF |
| parked (VehicleCondition 1-3) with the engine off for 10 s | handed back; the switch stays ON |
| unlocked again, or the engine running | held again |
| vehicle state unknown (none yet, 4, or outside 1-12), demo data Always, Stop all, no diagnostic link | not held (handed back if it was) |
| switched OFF, or the app stopping (MainApp shutdown) | `2F <ctl> <record back>`, `10 01` |
| BDC: conditions not correct (it refuses while driving) | switch kept; asked again once the car stands, or after 30 s |
| BDC: busy, no answer, not in this session | asked again after 2, 5, 10, then 30 s |
| BDC: bad length, out of range, not supported, security, or any unexpected answer | gives up at once: handed back, switch OFF, the reason shown |
| the app crashes | nothing more is sent; the BDC ends the session after a few seconds and takes the output back |

Only these requests can leave the app (`seat_uds.js`), to the BDC only: `22 E3B9`, `22 4500`, `10 03`, `10 01`, and `2F`
on output 45 in the confirmed record, on or back. Anything else is refused before it reaches the transport.
A reply counts only if it echoes the request (`50 <sub>`, `62 <DID>`, `6F <ctl> <control parameter>`) or refuses it.
The kit's read-only link (`kit/runtime/readonly-diag.js`) is not used or changed.

## Limitations

- **Not tested on a car.** The G87 behaviour (hold renewal every second, BDC refusing while moving) is upstream's
  report; on a G80 the output, the record and the timings are unknown.
- Version 0.5.0 requests that the head unit start **the whole app** in the background (`"autostart": true`),
  even when Seat lights is OFF. If enabled and confirmed, the hold can resume after a restart without opening
  the app's screen once the car reports an eligible vehicle state.
- `VehicleCondition` is notified only (`"s"`, as upstream): after a start the state is unknown, so nothing is held,
  until the car sends one (usually on unlocking or switching the ignition on).
- On MainApp's shutdown the kit exits 200 ms later; the hand-back is sent first (ahead of any queued renewal) but
  is not confirmed. If it does not arrive, the BDC's session timeout returns the output.
- Without the GPU renderer the confirmation cannot be set.

## Checks

```
node kit/tools/test_bm3_seatlights.js
```

Against a fake BDC and a stand-in SOME/IP module: the request gate, the lifecycle above, the Settings sheet, and the
real entry (`main.js` under the kit's `mgu.run`, background start, MainApp shutdown). Not covered: the real BDC,
TASU and SOME/IP binding, and MainApp's start/stop timing on the head unit.
