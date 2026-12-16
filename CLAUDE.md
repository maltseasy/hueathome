# hueathome

Home lighting on a Mac: a Node server talks to a Hue bridge, Govee LAN lamps, ESPHome boards, Zigbee
bulbs (through Zigbee2MQTT, which owns the USB stick) and a Dreo humidifier (through Dreo's cloud), reads
Aranet4 air sensors over Bluetooth, and serves a React page to the tailnet and the home network. `ios/` is an
iPhone app over the same `/api/v1`. Hobby project.

**Keep it small, and use libraries.** The whole source (`src`, `web`, `scripts`) is about 6,900 lines. Never hand-write what a
library already does (HTTP, validation, storage, scheduling, colour, queues, UI components), and where a
maintained program does a whole job (Zigbee2MQTT for Zigbee), build on it, not on the libraries under it:
the first Zigbee driver was written on zigbee-herdsman and a new bulb then had no colour. Scenes, colour
loops, zones and sunrise/sunset automations were removed on 2026-12-10 because nothing had ever used them:
do not bring a feature back, or add one, before someone needs it.
A change that adds a lot of code needs a reason; say what it is.

## Commands

| Command                   | What it does                                                                           |
| ------------------------- | -------------------------------------------------------------------------------------- |
| `npm start`               | Run the server (port 8787). Env: `PORT`, `HOST`, `DATA_DIR`, `LOG_LEVEL`, `MQTT_URL`.  |
| `npm run build`           | Build the page into `dist/`, which the server serves.                                  |
| `npm run dev`             | The page with hot reload (Vite), proxying `/api` to port 8787.                         |
| `npm run demo`            | The server on fakes with rooms, port 8788: no real light is touched.                   |
| `npm run check`           | Lint + format check + tests. **Must pass before every commit.**                        |
| `npm test`                | Tests only. One file: `node --test test/govee.test.js`.                                |
| `npm run service:install` | Build and run as a macOS login service (launchd). Log: `~/Library/Logs/hueathome.log`. |

Node 24 only (`PATH=/opt/homebrew/opt/node@24/bin:$PATH`): Zigbee2MQTT needs it. With a stick,
`service:install` runs two services: the server, and Zigbee2MQTT (`com.hueathome.zigbee2mqtt`, data in
`data/zigbee2mqtt/`, its own page on http://127.0.0.1:8088, log in `data/zigbee2mqtt/log/`), which an install
leaves running. They meet on Mosquitto (`brew services start mosquitto`, on 127.0.0.1:1883 only).

## Layout

```
src/main.js          buildApp: Fastify, the two lowdb files, the drivers; run directly, it listens
src/home.js          everything the server owns: devices (ids, names), rooms, actions
src/automations.js   automations: a time (croner) or a timer; and rooms that follow their presence sensor
src/history.js       what happened to each device, in data/history.db (node:sqlite), kept for good: commands, by whom
src/api.js           /api/v1: zod schemas, the routes, the event stream, the Host/Origin guard
src/color.js         colour maths (chroma-js) and `fail`, the error a request answers with
src/drivers/hue.js   the bridge's v2 API over verified TLS (undici), its event stream (eventsource)
src/drivers/govee.js the LAN API over UDP: scans, status polling, the lamp's parts and their frames
src/drivers/zigbee.js Zigbee2MQTT over MQTT: its list of devices, what each says, whether each answers; with MQTT_URL
src/drivers/esphome.js ESPHome boards by their web server: its event stream, and requests for commands
src/drivers/aranet.js Aranet4 air sensors by what they broadcast over the Mac's Bluetooth (noble): read only
src/drivers/dreo.js  Dreo humidifiers through Dreo's cloud (@mehrwiedu/dreo-api): a sign-in, one WebSocket
patches/             patch-package fixes: dreo-api's WebSocket keeps reconnecting instead of crashing the server
web/                 the page: React + IBM Carbon, built by Vite. Home, Tile, LightSheet, Sensor, Humidifier, Automations, Settings
scripts/service.js   the launchd login services: the server, and Zigbee2MQTT with its first settings
scripts/demo.js      the server on test/fakes.js with a few rooms: what the iPhone app's UI tests run against
test/                the server against fakes (test/fakes.js): bridge, lamp, ESPHome board; Zigbee2MQTT is played
ios/                 the iPhone app (SwiftUI, Swift 6, iOS 18+): all native, over /api/v1, never opens the page
```

The iPhone app is native throughout and follows the page, whose rules (`web/*.jsx`) are its spec: Home (a
block per room, tiles that glow in their lights' colours and dim by a drag across them, a tile per sensor with
what it sees and the countdown to off, the lights not answering on a line), the sheet (brightness, white, a colour field, a lamp's
ring segments and parts, the switch-off timer, effects, a sensor's readings, last hour and reports, presence
rules, renaming and rooms, the history), Automations and Settings with recent activity. It taps back on power,
each tenth of a dimming drag, an armed confirm and a failed command, and says when its install expires (the
`ExpirationDate` in its provisioning profile). What the page decides (what a tile says, what a sheet offers,
how a change merges) is worked out in `ios/HueAtHome/State` and `Model` as pure functions with tests: a rule
that changes in the page changes there too. Its code belongs to the main actor by default; a closure a
framework may call from another thread (a dynamic `UIColor`, a `Shape`'s path) must be `@Sendable` and touch
nothing isolated, because SwiftUI draws off the main thread while something animates.
Siri and Shortcuts are App Intents in `ios/HueAtHome/Intents` (in the app, no extension), which read
`/state` themselves and follow the same rules for what a command reaches.

## Rules

- **A driver** is `{id, name, start(report, changed), stop(), status(), actions, set(nativeId, change), remove?}`.
  It reports neutral devices (`capabilities`, `state`); brand units never leave the driver. Ids, names and
  rooms belong to the server. A new brand is one new file in `src/drivers/`, added in `main.js`.
- **`/api/v1` is a contract**: the iPhone app uses it. Do not change the shape of a snapshot, a device, an
  action result or an error without saying so. `GET /history?device=<lamp>` also answers its parts' entries
  (each names its `device`), less their `away` and `back`: a part stops answering only with its lamp.
- **The saved files are a contract too**: `data/home.json` and `data/config.json` must keep loading.
- **Zigbee is Zigbee2MQTT's**: the stick, the network and its key, pairing and what every model can do.
  `zigbee.js` only turns the general things it lists (`exposes`: a light, a switch, occupancy, illuminance,
  and any other number a device only measures, as a reading with Zigbee2MQTT's name and label) into
  capabilities, and a device stays known by its hardware address. A device that needs something of its own
  gets it in Zigbee2MQTT, never in this code.
- **A humidifier** (`kind: 'humidifier'`, from `dreo.js`) sits in a room but is no light: a room's power, "All
  lights" and presence never switch it. It takes `mode`, `targetHumidity` (the target of the mode it is in)
  and `mist` (Manual only), and reports `humidity` and `tankEmpty`.
- **Validate at the edge** with the zod schemas in `api.js`; drivers may assume a change is valid.
- **Errors:** `fail(status, code, message)` for anything expected, with a message a person can act on.
  Anything else is a bug and answers 500.
- **Logging** is how a headless server gets diagnosed. Use the given `log` (pino):
  `log.info({ device }, 'Short fixed sentence')`. Log a transition once, never once per retry. Never log
  the bridge key, the Zigbee network key or the Dreo password.
- **A sensor** is `kind: 'sensor'`: a tile of its own in its room, with no power button. It sits in a room's
  `deviceIds`; a room's commands skip it. A **presence sensor** is one that reports `occupied` (`isPresence`), also one with
  a night light; only it drives the room's `presence` (`{on, from, to, offAfterMs, darkBelowLx?}`), run by
  `automations.js`. Presence switches on once per visit and never undoes what a hand switched off during it, and
  not while the sensor's light is at or over `darkBelowLx` (no light reading, no limit, or a reading from before
  the room's lights went off holds nothing back). A rule written without `darkBelowLx` keeps the room's; `null`
  takes it away.
  A sensor that only measures (an Aranet4) leads with its main reading (light, else CO₂) and holds no rule.
- **The page suits a phone and a laptop alike**, and is one thing on both: Home has a block per room, collapsed:
  one tile (`Tile.jsx`) for the room, and under it a line for each sensor and humidifier with what it says. The
  room's lights, sensors and humidifiers each have a tile inside the room's panel ("In this room"), and a
  light's panel leads back to its room; one that is not answering keeps its tile there, greyed, never a name on
  a line, and the room's tile counts it. A tile glows with its lights' colours (`look.jsx`), a gradient where
  they differ, and says what bulb it is; its square button is power, a drag across it dims it (throttled; up
  and down still scrolls), a tap opens the
  panel: over the page on a phone, at the right on a laptop (`useWide`, Carbon's lg, 66rem) with the page still in
  use beside it. The panel of a light, room or All lights that is on has "Switch off in": a timer (Automations
  lists it), one for each of them, and its tile says "Off at"; a room shown as its one light shares its timers
  with it, and a timer that only switches something off goes once that is off some other way. A sensor's tile shows what it sees ("Someone
  there", "No one there"), since when, the countdown to off and its other readings; its panel shows its readings,
  its last hour as a chart and what it reported, and, like its room's, holds the room's presence rule. Automations
  shows each room that follows its sensor, with its rule to change right there, then what runs at a time as rows
  (the time large, its days, what it does, when next, a switch), in order of the time of day (a timer for a later
  day after all of today's), that open to edit. Settings lists each connection with every device it has and what
  that device is doing, the rooms (each with its lights, its rule and Delete room), the server, and the last ten
  things that happened anywhere ("Show more": fifty). Removing sits behind a second tap, which says how many
  automations go too. British spelling.
- **One way of saying things**, here and in the app: a count is `count` in `api.js` ("All 3 on", "2 of 3 on",
  "Off"), a time of day is written as the device writes it (`clock`), and a control shows what was set until
  the request for it has returned (`useHeld`). While the server is lost the page says so and nothing on it
  can be tapped.
- **The look is IBM Carbon**, a vetted design system, as it comes: its components, icons, type (IBM Plex Sans),
  spacing and themes (g10 by day, g100 by night); the page's own styles use its tokens. On top, the owner's:
  no rounded corners anywhere (`styles.scss` makes every corner square; never add one back), and a tile that is
  on glows in its lights' colours. Whatever can be tapped shows it: a hover marks it, a press answers, and a
  keyboard focus is outlined.
- **No dropdowns, number boxes or pop-up dialogs**: every choice is in view and one tap (`Choice`,
  Carbon's tiles; a content switcher; a slider).

## Testing

Tests exist for reliability, not for a count: each one guards a way the lights could stop working (a wrong
command to a device, a lost id, a merge that sends the wrong last value, a key in the log). A behaviour
change that could break the lights comes with one; a bug fix starts with one that fails. Tests never
contact real devices or bind the real Govee port. For a visual change, look at the page in a browser at
phone and desktop widths, light and dark. The iPhone app's tests are not in `npm run check`; with
`npm run demo` (the server on fakes, port 8788) running, whose UI tests leave it as they found it:
`xcodebuild test -project ios/HueAtHome.xcodeproj -scheme HueAtHome -destination 'platform=iOS Simulator,name=iPhone 17' -derivedDataPath ios/build`.

## Repo hygiene and git

- Only source, tests and these docs land in the repo: no screenshots, logs or scratch files. Runtime data
  lives in `data/` (ignored); `dist/` is built.
- Small commits with an imperative subject under ~70 characters. Run `npm run check` first.
- No real host names, addresses, serial numbers or keys in the repo.
