# fc-roku

fire_channel for Roku: BrightScript + SceneGraph, built with BrighterScript. Home rails come from the shared
catalog fixture in `fc-contracts`; playback uses Roku's `Video` node (its own ABR and trick play); QoE events follow
`docs/architecture.md` §2 in the hub and print to the debug console as `[qoe] {json}`.

## Setup
- A Roku in developer mode on your network. `ROKU_HOST` (default `192.168.68.57`).
- The developer password in `devpass.txt` (gitignored), or the macOS keychain item `roku-dev`
  (or `ROKU_DEV_PASSWORD` in the environment). Scripts never print it.
- `fc-contracts` checked out next to this repo; `npm install`.

## Catalog
The app shows its bundled catalog (fc-contracts seed) at once and replaces it with the live one from fc-catalog
(`FC_CATALOG_URL`, default `http://<this machine>:8097/v1/home`). Private test media: describe it in the git-ignored
`catalog.local.json` and run `node scripts/publish-local.mjs` to publish it into your local fc-catalog.

## Commands
| | |
|---|---|
| `npm run deploy` | Build and sideload the app |
| `npm run test:device` | Run the Rooibos unit tests on the Roku |
| `npm run e2e` | On-device E2E (see TESTING.md) |
| `npm run lint` | Compile-only check |

Debug console: `nc $ROKU_HOST 8085`.
