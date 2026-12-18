# fc-roku testing

| Layer | Tool | What | Gate |
|---|---|---|---|
| Lint / compile | BrighterScript (`npm run lint`) | Compiler diagnostics on all app and test code | PR (CI) |
| Unit (tooling) | node:test (`npm test`) | Catalog adaptation for Roku: local dev-server URLs → build machine LAN address, ClearKey titles left out | PR (CI) |
| Unit | Rooibos on the Roku (`npm run test:device`) | QoE event batching to fc-qoe-ingest (same policy as fc-web-core's sender), the shared QoE state machine (same cases as fc-web-core and fc-kotlin-core), and the mapping from Roku `Video.state` to QoE events (startup vs rebuffer, trick-play seeks, finish, error) | PR, run locally on the dev Roku (no Roku runtime in Linux CI) |
| E2E on device | `npm run e2e` (ECP + debug console) | Launch → home → OK → first frame → playhead advances → Back → home. Keys via ECP `keypress`; assertions on SceneGraph node text and visibility from the debug server node dump (port 8080), never coordinates. Needs the TV's Control by mobile apps → Network access set to Default (Limited blocks ECP keypresses). Every QoE event printed by the app is validated against `fc-contracts` `qoe-event.schema.json`. | Release |
| Stream matrix on device | `npm run streams` (local stream host + ECP deep links) | Plays each stream by deep link (`/input`, warm) and records TTFF, rebuffers, bitrate switches, errors; for local streams also which renditions, CDN ports and CMCD keys the TV requested. **Local fixtures** (generated 60 s 4-rung CMAF ladder as DASH and HLS, the 12 s HLS/TS fixture, the multi-CDN fixture ladder) are the deterministic cases and gate the run; public catalog titles are a compatibility check. Also checks that every played session reached fc-qoe-ingest (its `/v1/reports/qoe` Roku row before and after), and plays any fc-packager output in `build/streams/<title>/` through the real `fcpack.steering` service, including with cdn-a down. Needs this Mac to accept incoming connections on 8091 to 8095. | Release |
| Perf | `perf-budgets.json` | Not set yet: first measure TTFF and memory on the lowest-spec supported Roku, then set budgets | Release |

Reports land in `reports/` (`rooibos.log`, `e2e.json`, `e2e-console.log`, `streams.json`, `streams-console.log`).

Deep links: `contentId` + `mediaType` play a catalog title (Roku certification). Sideloaded builds (`roAppInfo.IsDev()`) also accept `streamUrl`/`streamFormat`, which the stream matrix uses for local fixtures; store builds ignore them.
