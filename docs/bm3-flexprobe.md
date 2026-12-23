# BM3 ethanol compatibility probe

This read-only check compares three DME replies in order: BMW `22 550D`, OBD `01 52`, and BMW `22 F452`. A valid reply supplies one byte, displayed as `byte × 100/255` percent. A refusal (`NRC`), timeout, or silent link is not 0% ethanol. `550D` is already a candidate for M3's ETHANOL display, so agreement between those two readings is not independent confirmation.

Compare all three rows with BM3's ethanol reading on the same car and tune. Record the time, percentage, and raw reply for each row at two or more different known blends. Compare once the blend has mixed and the readings have stabilized; look for a candidate that tracks the change, not merely one that matches at a single blend. A fixed 0% or a match at one point does not establish compatibility. Even repeatable agreement cannot prove that a reading comes directly from the raw sensor rather than a filtered, calculated, or substituted ECU value.

[Jorge FlexFuel](https://github.com/juandiegomendozamorales-star/casper-idrive-apps/tree/main/apps/jorge_flexfuel) is a reference only. Its MHD-specific dynamic sensor and active fields are not applicable to BM3. This probe does not create dynamic identifiers, change settings, or write to the car.
