# Bishal's M3

A personal iDrive 8 app for a 2023 BMW G80 M3 Competition xDrive, powered by Balkan Automotive.

Built on [cauliflowermossgrape/idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) (MIT), whose apps already run on this car. This repo keeps that project's kit (runtime, build tools, emulator) and contains a single app, `apps/bishal_m3`. The upstream apps were removed so the MGU Store does not install second copies of them.

## Status

**0.1.0 is a launch test**: one page with the header, the Balkan Automotive credit, the M-style background and live vehicle speed. Its only job is to prove the app opens and stays open. The other pages (Drive, Track, Cabin, Garage) come back one group at a time, each tested in the car.

## Install on the car

The app needs the GPU renderer (`idrive7-renderd`) from cauliflowermossgrape/idrive7-apps. It is already on the car if Redline or another app from that source is installed.

1. In the MGU Store: **Settings > Add source**, enter `bdangal/bishal-m3` and pick the branch `main`.
2. Install **Bishal's M3**. On iDrive 8 it takes effect after the next head-unit restart.
3. Open it. It should show the page above, with DEMO until the car's speed arrives.

## Develop

Needs Node 14+ and Python 3.6+, no packages. On this PC, from the repo folder:

```
..\.tools\python\python.exe kit\tools\build.py --preview-only bishal_m3
..\.tools\node.exe kit\tools\preview.js dist\bishal_m3 preview
..\.tools\node.exe kit\tools\emu.js bishal_m3
```

The car runs Node 8.16.2: check app code with `..\.tools\node8.exe --check apps\bishal_m3\main.js`. Never commit `oap-sdk/` or anything in `dist/`; they contain BMW's SDK.

## Licence

MIT, see [LICENSE](LICENSE). `kit/renderd` and `kit/emu` keep their own GPL-3.0 notices.
