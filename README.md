# fc-roku

fire_channel for Roku: BrightScript + SceneGraph, built with BrighterScript. Home rails come from the shared
catalog fixture in `fc-contracts`; playback uses Roku's `Video` node (its own ABR and trick play); QoE events follow
`docs/architecture.md` §2 in the hub and print to the debug console as `[qoe] {json}`.

## Setup
- A Roku in developer mode on your network. `ROKU_HOST` (default `192.168.68.57`).
- The developer password in the macOS keychain, once: `security add-generic-password -a rokudev -s roku-dev -w`
  (or `ROKU_DEV_PASSWORD` in the environment). Scripts never print it.
- `fc-contracts` checked out next to this repo; `npm install`.

## Commands
| | |
|---|---|
| `npm run deploy` | Build and sideload the app |
| `npm run test:device` | Run the Rooibos unit tests on the Roku |
| `npm run e2e` | On-device E2E (see TESTING.md) |
| `npm run lint` | Compile-only check |

Debug console: `nc $ROKU_HOST 8085`.
