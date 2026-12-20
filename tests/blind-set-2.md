# Blind test set 2 – frozen 2026-12-21, BEFORE the changes made after blind set 1 were run on these queries
Set 1 was used to find general weaknesses (retrieval misses expensive items; loose matching of model numbers). The fixes for those
are generic, but because they were found on set 1, set 1 can no longer serve as a blind set. This set is the honest test.

## Product intent
C1 bose quietcomfort 45
C2 garmin forerunner 255
C3 nintendo switch oled
C4 gopro hero 12
C5 logitech g pro x superlight
C6 instant pot
C7 french press
C8 hiking backpack 40l
C9 wireless doorbell
C10 electric screwdriver
C11 aeropress
C12 jbl flip 6

## Accessory intent
C13 gopro hero 12 battery
C14 nintendo switch oled case
C15 garmin forerunner 255 strap
C16 jbl flip 6 case
C17 aeropress filters
C18 instant pot sealing ring

Measure and pass bar: same as blind-set.md (P@10 per mode; v2 pass bar: mean >= 0.8, no query below 0.5).
Additional honest outcome: "correct empty" = the catalog has no such product and v2 shows nothing, rather than showing accessories.
