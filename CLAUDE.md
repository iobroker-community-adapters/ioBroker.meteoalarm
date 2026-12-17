# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

`iobroker.meteoalarm` is an ioBroker adapter that reads the weather alarms of https://meteoalarm.org for one location and writes them into states (one channel per alarm below `alarms.`), an HTML widget (`htmlToday`), a JSON list (`JSON`) and optional notifications (Telegram, e-mail, Pushover, Signal, SynoChat).

It is a **scheduled** adapter (`common.mode: "schedule"`, default `*/10 * * * *`, `allowInit: true`): js-controller starts it, it does one run and terminates. A run that does not terminate blocks all following runs with "already running" (issue #131) — every code path must end in `terminate()`.

TypeScript (CommonJS output). Sources live in `src/`, the published/runnable code is the compiled `build/` (`package.json` `main` is `build/main.js`). `build/` is gitignored — run the build before starting the adapter or the integration tests.

## Commands

```bash
npm run build                             # tsc -p tsconfig.build.json  -> build/
npm run watch                             # same in watch mode
npm run check                             # type check only (tsconfig.json, noEmit)
npm run lint                              # eslint (@iobroker/eslint-config, flat config)
npx eslint -c eslint.config.mjs --fix src # autofix + prettier formatting

npm run test:package                      # validates package.json / io-package.json / admin JSON (fast)
npm run test:integration                  # starts a real js-controller + adapter instance
npm run translate                         # translates admin/i18n/en.json into the other languages
npm run release-patch                     # @alcalzone/release-script, moves README changelog into io-package news
```

There is deliberately **no `prepare` script** — `npm ci` does not build. Because `build/` is neither committed nor built on install, `common.nogit` is `true` in `io-package.json`: the adapter can only be installed from npm, not from GitHub. The integration test requires that **no** js-controller is running on the machine. It allows the exit codes 0 (no location configured) and 11 (run finished).

## Architecture

| Path | Content |
| --- | --- |
| `src/main.ts` | the whole adapter: one `MeteoalarmAdapter extends utils.Adapter` class, one run in `getData()` |
| `src/lib/geocode.ts` | finds the meteoalarm regions (EMMA_ID) that contain a position, from `meteoalarm/geocodes.json` |
| `src/lib/countries.ts` | feed URL and language of the CAP texts per country |
| `src/lib/i18n.ts` | texts written into states and notifications (system language, English fallback) |
| `src/lib/stateAttr.ts` | common attributes of the states of an alarm |
| `src/lib/types.ts` | shapes of the Atom feed and the CAP files (as xml2js delivers them) |
| `src/lib/adapter-config.d.ts` | augments `ioBroker.AdapterConfig` |
| `meteoalarm/geocodes.json` | regions of meteoalarm as GeoJSON (34 MB; Polygon and MultiPolygon) |
| `meteoalarm/geocodes-aliases.csv` | maps other region codes (NUTS2, NUTS3, ...) to EMMA_IDs |
| `admin/jsonConfig.json` | the configuration dialog |
| `admin/icons/{black,white}/t<type>.png` | alarm icons, used by the HTML widget via `/meteoalarm.admin/icons/...` |

`src/lib/adapter-config.d.ts` is hand-maintained and must be kept in sync with `native` in `io-package.json` **and** with `admin/jsonConfig.json` — nothing generates it.

### One run (`getData()`)

The log messages are numbered by step (`0.1` ... `15.1`), keep them when changing the flow.

1. Read the configuration and the system language. Without a valid position: error states (`location` = "Check Setup!") and terminate.
2. **Geocode**: `native.geocodeFor` holds the `lat,long` the geocode was determined for. If the position changed, `determineGeocode()` searches `geocodes.json`, the result is written with `updateConfig()` and the run terminates — the controller restarts the instance because of the changed configuration (`allowInit`). The old admin page did this in the browser ("Load geocode"); a scheduled instance cannot answer `sendTo` from the admin, so it is done here.
3. Request the Atom feed of the country (`countries.ts`). If it is not available: terminate **without** touching the alarms (going on with an empty list would delete them all).
4. `checkRelevante()` keeps the entries that are for the location (EMMA_ID or alias code from the CSV, or `cap:polygon` containing the position), current, `Actual` and of type Alert/Update.
5. Request the CAP file of each entry, keep the info block in the language of the country, filter by alarm type (`warningType<n>`), build `AlarmEntry`s, drop duplicate Alerts (`Alarm_Key`).
6. Write the states of each alarm (`fillAlarm`), delete the channels of alarms that are gone (only if all CAP files could be read), build `htmlToday`, `JSON`, `level`, `color`, `noOfAlarms`.
7. Notify the alarms whose channel did not exist before (`notificationAlarmArray`), and "all warnings lifted" if there were alarms before and none now.
8. `terminate('All data processed...')` — exit code 11 (ADAPTER_REQUESTED_TERMINATION).

Safety nets: every HTTP request has a 30 s limit (axios `timeout` for an idle socket plus `AbortSignal.timeout` for the whole request), and a watchdog terminates the run after 4 minutes.

### Things that look wrong but are kept on purpose

- `createPolyDataString()` drops the last pair of a CAP polygon and repeats the one before; the CAP polygon is closed, so the shape stays the same. `checkIfInPoly()` closes the ring again, because turf 7 throws for open rings (turf 6 closed them itself).
- `native.geocode` is a comma separated **string** ("AT002,AT801"), `imageSize` and the level setups are strings ("0", "1", "2") — that is how the old admin page stored them.
- In `sendNotification()`, the second Telegram format is never used (`notificationsType` is always set there).
- The `alarms.<id>.*` states (`src/lib/stateAttr.ts`) use role `value` for strings. The instance states in `io-package.json` have fitting roles (`html`, `json`, `text`, `text.url`); js-controller extends them at every start, so a role change there reaches existing installations.

## Conventions

- Timers only via `this.setTimeout` (adapter-core clears them on unload).
- Never call `process.exit()` (compact mode); end a run with `this.terminate()` and `return` right after it — `terminate()` does not stop the current function.
- README changelog entries go under `### **WORK IN PROGRESS**`; `common.news` in `io-package.json` is written by the release script.
- Translations of the dialog: `admin/i18n/<lang>.json`, keys are the English labels of `jsonConfig.json`.
