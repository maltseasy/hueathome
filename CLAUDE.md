# hueathome

Home lighting on a Mac: a Node server talks to a Hue bridge, Govee LAN lamps, ESPHome boards, Zigbee
bulbs (through Zigbee2MQTT, which owns the USB stick) and a Dreo humidifier (through Dreo's cloud), reads
Aranet4 air sensors over Bluetooth, and serves a React page to the tailnet and the home network. `ios/` is an
iPhone app over the same `/api/v1`. Hobby project.

**Keep it small, and use libraries.** The whole source (`src`, `web`, `scripts`) is about 8,800 lines. Never hand-write what a
library already does (HTTP, validation, storage, scheduling, colour, queues, UI components), and where a
maintained program does a whole job (Zigbee2MQTT for Zigbee), build on it, not on the libraries under it:
the first Zigbee driver was written on zigbee-herdsman and a new bulb then had no colour. Scenes, colour
loops, zones and sunrise/sunset automations were removed on 2026-12-10 because nothing had ever used them:
do not bring a feature back, or add one, before someone needs it. (Scenes came back on 2026-12-16, built
anew, when the owner asked for them: a builder, colours that move, and a writer; scene collections on
2026-12-25, for a pad that picks rooms and steps through their scenes.)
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
leaves running: a change to its converters in `patches/` reaches it only once it is started again
(`launchctl kickstart -k gui/$(id -u)/com.hueathome.zigbee2mqtt`), and `zigbee.js` counts on those.
They meet on Mosquitto (`brew services start mosquitto`, on 127.0.0.1:1883 only).

## Layout

```
src/main.js          buildApp: Fastify, the two lowdb files, the drivers; run directly, it listens
src/home.js          everything the server owns: devices (ids, names), rooms, actions
src/automations.js   automations: a time (croner), a timer, the phone leaving home or coming back, or a button's press; rooms that follow their sensor
src/scenes.js        scenes: a look per light of a room, shown with one tap; colours that move; written or taken
src/collections.js   scene collections: some rooms and the scenes a pad goes through there; picked, blinked, stepped
src/history.js       what happened to each device, in data/history.db (node:sqlite), kept for good: commands, by whom
src/api.js           /api/v1: zod schemas, the routes, the event stream, the Host/Origin guard
src/color.js         colour maths (chroma-js) and `fail`, the error a request answers with
src/drivers/hue.js   the bridge's v2 API over verified TLS (undici), its event stream (eventsource)
src/drivers/govee.js the LAN API over UDP: scans, status polling, the lamp's parts and their frames
src/drivers/zigbee.js Zigbee2MQTT over MQTT: its list of devices, what each says, whether each answers; with MQTT_URL
src/drivers/esphome.js ESPHome boards by their web server: its event stream, and requests for commands
src/drivers/aranet.js Aranet4 air sensors by what they broadcast over the Mac's Bluetooth (noble): read only
src/drivers/dreo.js  Dreo humidifiers through Dreo's cloud (@mehrwiedu/dreo-api): a sign-in, one WebSocket
src/drivers/claude.js the scene writer: one request to Claude (@anthropic-ai/sdk) for a look per light; no devices
patches/             patch-package fixes: dreo-api's WebSocket keeps reconnecting instead of crashing the server
                     and Zigbee2MQTT's converters: a brightness alone (`state: null`) for a bulb told level and
                     power apart, the power it then says, and a one-second wait for Tuya's TS0505B bulbs
web/                 the page: React + IBM Carbon, built by Vite. Home, Tile, LightSheet, Scenes, Collections, Sensor, Humidifier, Automations, Settings
scripts/service.js   the launchd login services: the server, and Zigbee2MQTT with its first settings
scripts/demo.js      the server on test/fakes.js with a few rooms: what the iPhone app's UI tests run against
test/                the server against fakes (test/fakes.js): bridge, lamp, ESPHome board; Zigbee2MQTT is played
ios/                 the iPhone app (SwiftUI, Swift 6, iOS 18+): all native, over /api/v1, never opens the page
```

The iPhone app is native throughout and follows the page, whose rules (`web/*.jsx`) are its spec: Home (the
whole home's tile with its scenes, then a block per room: one tile filled flat with its lights' colour, which dims
by a drag across it, and under it a line per sensor and humidifier with what it says and the countdown to off), the
sheet (renamed at its title; a room's has its scenes and a tile for each thing in it, one that is unreachable greyed,
and a device's the way back to its room; brightness, the presets in one row, white, a colour field, a lamp's ring
segments and parts, the switch-off timer, effects that open in place, a sensor's readings and last hour, presence
rules; under Details the room, the history, what the device is and removing it), the scene builder, Automations
(with leaving home and coming back: the app keeps the home location and reports each crossing; and the scene
collections, each opened to change its rooms and scenes) and Settings with
recent activity. It taps back on power,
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
  It reports neutral devices (`capabilities`, `state`); brand units never leave the driver. A button's press is
  no state: the one report made as it happens carries `pressed`. Ids, names and rooms belong to the server. A new brand is one new file in `src/drivers/`, added in `main.js`.
- **`/api/v1` is a contract**: the iPhone app uses it. Do not change the shape of a snapshot, a device, an
  action result or an error without saying so. `GET /history?device=<lamp>` also answers its parts' entries
  (each names its `device`), less their `away` and `back`: a part stops answering only with its lamp.
- **The saved files are a contract too**: `data/home.json` and `data/config.json` must keep loading.
- **Zigbee is Zigbee2MQTT's**: the stick, the network and its key, pairing and what every model can do.
  `zigbee.js` only turns the general things it lists (`exposes`: a light, a switch, occupancy, a door's or
  window's contact, illuminance, any other number a device only measures, as a reading with Zigbee2MQTT's name
  and label, and the presses (`action`) of what is only pressed) into capabilities, and a device stays known by its hardware address. One that is no light or switch and measures
  something (a thermometer) is a sensor. A device that needs something of its own gets it in Zigbee2MQTT,
  never in this code. A command is done when all it changes shows as told (`shows` in `zigbee.js`). Zigbee2MQTT
  sends a bulb one thing at a time: a command's parts one after the other (power and brightness; a white or a
  colour), each waited on for ten seconds. A part the bulb never answers it logs as it gives up, and what the
  others made of the bulb it says once all are sent. Only then is the bulb asked, a thing at a time, for what
  is still not shown. What shows it otherwise may not be its answer (Zigbee2MQTT's word of another part, an
  answer to something asked before): with nothing more said for a moment (`SETTLE_MS`) it was, and that part
  alone is told again, once. Tuya's TS0505B bulbs do as told and often never answer, and now and then miss a
  command: for them Zigbee2MQTT waits one second (`patches/`).
- **A humidifier** (`kind: 'humidifier'`, from `dreo.js`) sits in a room but is no light: a room's power, "All
  lights" and presence never switch it. It takes `mode`, `targetHumidity` (the target of the mode it is in)
  and `mist` (Manual only), and reports `humidity` and `tankEmpty`.
- **A scene** (`data.scenes`, `scenes.js`) is `{id, name, group, lights: [{device, set}], brightness, colors,
about, dynamic}`: a look for each light of a room (`group`: its id, or `all`), each sent to its own light and
  fitted to it, a lamp before its parts and those one after another. `brightness` is the percent of each
  light's own it is shown at; `colors` and `about` are the palette and words it was made from. With `dynamic:
{speed}` its colours move from light to light (a ring's turn) until one of its lights is given another look
  or switched off, or all are off; those steps are in no history and no log, and nothing moves after a
  restart. A scene is no kind of action, but an automation's step can ask for one. With `scene` and a saved
  scene's id it shows that scene; with `keep` and the id, the lights of the scene's room are kept in it as they
  are now (`keep` in `scenes.js`: their looks taken, to be shown at full, and the lights dip once to say so),
  which is how a held key of a pad saves a look. Either does nothing else, goes when its scene does, and is not
  the form's to change: its panel says what it does. Or a step asks for a
  random scene (`scene: 'random'` beside its `set`, `surprise` in `scenes.js`): what it switches on gets colours
  picked anew each time, neighbours on the colour wheel, a colour for each light that takes one and all of them
  for a ring; what takes none is only switched on, and nothing of it is saved. A room that goes takes its scenes
  along.
- **A scene collection** (`data.collections`, `collections.js`, `/collections`) is `{id, name, groups, along,
scenes, pickedBy}`: the rooms whose lights it switches (`groups`: ids, or `all`), rooms whose lights only
  follow along (`along`: they blink, and take a white or a dimming while they are on, and nothing of a
  collection ever switches one on or off: the Bathroom, which its sensor alone switches), and its scenes in the
  order they are gone through, each a saved scene (`{scene}`) or a white for all its lights (`{name, set: {kelvin,
brightness?}}`, never an `on`). An automation's step may be for one (`collection`: its id, or `picked`, the one the pressing button
  picked last; never in `POST /actions`). A step that names one by its id makes it the button's (`pickedBy`,
  saved); one that asks for nothing else only picks it, and its lights that are on dip and come back, twice,
  together, switched by none of it and in no history. With `scene: 'next'` or `'previous'` it goes a scene on or
  back: the first step takes the lights as they are for where it began (place 0), back from there is off, on
  from the last scene is that look again. A light it switches that is switched or given another look by anything
  but those steps (the page, a switch, presence, another collection, its own on and off) ends that, and the next
  step starts anew; a brightness alone does not. With `keep: 'new'` the lights it switches become a new
  scene at its end (of its one room, else of the whole home). Anything else (`set`, `toggle`, `dim`, a random
  scene) it does as a room would. What collections do is done one thing after another. A room, scene or button
  that goes leaves its collections, and a collection with no room left goes too, with the automations for it.
  The page lists them under Automations ("Scene collections"); a tap opens one to change its rooms and to order,
  add and take out its scenes, and a press's editor offers them, and "Where picked", beside the rooms.
- **The scene writer** (`drivers/claude.js`) is a connection without devices that gives `write`: one request
  with structured output, no agent loop, since writing a scene is one mapping. It is told the room's name,
  each light's name, model, `note` and what it can show, under keys made for the request, and nothing else: no
  id, address or host. `scenes.js` fits and checks all it answers. A driver may give a device a `note`: what
  the writer should know that capabilities do not say (the lamp lights two parts at most). Its key is typed in
  Settings and kept in `data/config.json`; without one the SDK's own search applies (`ANTHROPIC_API_KEY`, a
  sign-in made with `ant auth login`). Tests and the demo put a stub in its place: they never call the API.
- **Leaving home and coming back** are automations whose `when` is `{location: 'leave' | 'arrive'}`. The iPhone
  app holds the home location and its geofence (the coordinates never reach the server) and reports each
  crossing to `POST /location` with when it happened; `automations.js` (`located`) runs what waits for it only
  when that is a change and is news: the first report, a repeated one and a late one (over ten minutes) only
  set `home.location`, an older one is left out. Leaving waits two minutes before it switches anything, and an arrival
  within that takes it back: a phone at the edge of its fence must not put the lights out, nor on again. One phone is one owner: a second phone would need its own
  state before "the last one out" could mean anything.
- **A button** is a sensor with `press` (`{type: 'event', values}`, `isButton`): what is pressed and measures
  nothing but itself (its battery, its voltage: what Zigbee2MQTT calls `diagnostic`; a thermometer with a
  button of its own is a thermometer). A press is an
  event, never state: `zigbee.js` hands it on once, as it happens, and never from a message the broker kept
  (Zigbee2MQTT publishes with `retain`, so a device's last message, press and all, comes again to whoever
  subscribes anew). An automation whose `when` is `{button, press}` runs at each such press, and goes when its
  button is removed. A step with `toggle` switches what it reaches off where any of that answers and is on, and
  else does its `set`: the page's "On and off". A press is in the log, not in the history. A remote with
  several keys names a press by its key and what was done to it (`single_button_1`): every one has a row, the
  keys one after another ("Key 1", "Press once": `keyOf` in `web/api.js`).
  A **knob** is a button that is also turned: a turn is a press (`rotate_left`, `rotate_right`), and what
  Zigbee2MQTT says with a press (`action_…`) is no reading. The owner's knob works in two ways and goes from one
  to the other at a triple press, unasked: in one a turn comes once a twist with no size, in the other as a
  Zigbee step several times a second, each with how far (`action_step_size`). `zigbee.js` makes one press of
  the two names of a gesture where a device lists both (`SAME`), and hands a step's size on as `far`, percent
  of the whole way; `automations.js` counts that as clicks of five percent (`CLICK`), and a turn without a size
  as one. A step with `dim` (percent of
  full, up or down; in `POST /actions` too) moves each light it reaches that is on from what it was last asked
  for, gliding, and never switches one off; where it brightens and nothing it reaches is on, all of that comes
  on, that bright. The clicks of a turn that come faster than the lights can be told are run together
  (`TURN_MS` in `automations.js`). The page gives a row to the presses it has words for (`presses` in
  `web/api.js`); a knob pushed in and turned has words too ("Push and turn left"), which are a knob's only: on
  another remote that step of the white is a key of its own. In its second way of working each press is a
  toggle, so two presses switch twice and there is no press twice. A turn goes on from the brightness a light
  was last sent (`level` in `home.js`), also for a moment after it has gone: a bridge's word of a step comes
  after the next one.
- **Validate at the edge** with the zod schemas in `api.js`; drivers may assume a change is valid.
- **Errors:** `fail(status, code, message)` for anything expected, with a message a person can act on.
  Anything else is a bug and answers 500.
- **Logging** is how a headless server gets diagnosed. Use the given `log` (pino):
  `log.info({ device }, 'Short fixed sentence')`. Log a transition once, never once per retry. Never log
  the bridge key, the Zigbee network key, the Dreo password or the Claude API key.
- **A sensor** is `kind: 'sensor'`: a tile of its own in its room, with no power button. It sits in a room's
  `deviceIds`; a room's commands skip it. A **presence sensor** is one that reports `occupied` (`isPresence`), also one with
  a night light; only it drives the room's `presence` (`{on, from, to, offAfterMs, darkBelowLx?}`), run by
  `automations.js`. Presence switches on once per visit and never undoes what a hand switched off during it, and
  not while the sensor's light is at or over `darkBelowLx` (no light reading, no limit, or a reading from before
  the room's lights went off holds nothing back). A rule written without `darkBelowLx` keeps the room's; `null`
  takes it away. Several in a room cover it together (two motion sensors, each seeing a part): someone is there
  while any that answers sees one, the room goes off once none has for its wait, each of them says when
  (`offAt`), and where the one that saw them reads no light, another's reading is the room's. Where one speaks
  for the room (Automations), it is the one that sees someone. A "someone" whose end never arrives keeps the
  room lit until that sensor next reports: known, and left so.
  A **door** is a presence sensor whose `occupied` is its contact (`{..., door: true}`): open, someone is there,
  so the room's rule runs on it as on any other, and a wait of none (`offAfterMs: 0`, "At once") puts the room
  out as the door closes. The page and the app say a door's own words ("Door open", "Door closed", "Opened",
  "When the door opens"; `isDoor`, `byDoor` in `web/api.js`), the rule's too where only doors watch the room.
  Where only doors watch a room, a door that closes ends the visit (a person lost to a motion sensor may still
  be there): the next opening switches the room on again, also one a hand had put out, and a room lit as its
  door opened is put out as it closes even where its light never said it came on. A window left open keeps its
  room lit: known. A room found lit and empty while one of its sensors has yet to speak (after a start) is left
  a moment (`UNHEARD_MS`): that sensor may see someone.
  A sensor that only measures (an Aranet4, a Zigbee thermometer) leads with its main reading (light, else CO₂,
  else temperature, else humidity) and holds no rule.
- **The page suits a phone and a laptop alike**, and is one thing on both: Home has a tile for the whole home
  (every light's power, level and colours; under it the whole home's scenes), then a block per room, collapsed:
  one tile (`Tile.jsx`) for the room, and under it a line for each sensor and humidifier with what it says. The
  room's lights, sensors and humidifiers each have a tile inside the room's panel ("In this room"), and a
  light's panel leads back to its room; one that is not answering keeps its tile there, greyed, never a name on
  a line, and the room's tile counts it. A tile that is on is filled flat with its lights' colour (`look.jsx`):
  the one most of its light is, written in the ink that reads on it, its power button in that ink. Colours a
  person would call the same are one (whites that hardly differ); where the lights show several, the bar under
  the tile's name has each by its share, as flat stretches. Nothing on a tile blends into anything: a gradient
  across the tile and a pool of light in its corner were both tried, and the owner rejected both. Every page is
  one column of the same width (`.narrow`). A tile says what bulb it is; its square button is power, a drag across it dims it (throttled; up
  and down still scrolls), a tap opens the
  panel: over the page on a phone, at the right on a laptop (`useWide`, Carbon's lg, 66rem) with the page still in
  use beside it. A panel with a white to set has the presets (`PRESETS`: a white and a brightness, by Hue's
  names) in one row, each in the colour of the light it sets (`tint`). What is rarely used or only looked up
  is put away: effects under a heading that opens and says which one runs, and in a panel's Details tab the
  room, the history, what the device is and removing it (a room's: what is in it, and deleting it). What a
  panel is about is renamed at its title, by the pencil beside the close button (`Sheet`'s `onRename`, the one
  `NameField`): a light, sensor, humidifier or room at once, an automation or a scene with the rest of it on
  Save; a new scene has the field open from the start. A room's panel, and the whole home's, has its scenes under its brightness (`Scenes.jsx`): a tile each
  in its colours, whose square button shows it on the lights (or stops one that moves) and which opens the
  scene builder in the panel: a few words and up to five colours for the writer, the lights as they
  are now, a tile per light with what it will show (a tap sets it by hand: lit, off or left as it is, then
  that light's own controls, each change seen on the light), "Try it on the lights", the scene's brightness, whether its
  colours move and how fast, Save. The panel of a light, room or the whole home that is on has "Switch off in": a timer (Automations
  lists it), one for each of them, and its tile says "Off at"; a room shown as its one light shares its timers
  with it, and a timer that only switches something off goes once that is off some other way. A sensor's tile shows what it sees ("Someone
  there", "No one there"), since when, the countdown to off and its other readings; its panel shows its readings,
  its last hour as a chart and what it reported, and, like its room's, holds the room's presence rule. A button
  has its tile in its room's panel and no line on Home; its panel has a row for each of its presses with what
  that runs ("Does nothing yet" until it is set up), and a tap opens the automation's editor with the press
  fixed, "On and off" for the button's own room to start with, and a knob's turn "Brighter" or "Dimmer" by so
  much each time. An automation that switches lights on keeps their colours, gives them a random scene or sets
  a white, one of the presets ("Colours" in its editor). Automations
  shows each room that follows its sensor, with its rule to change right there, each button with the same rows
  for its presses, then what runs at a time as rows
  (the time large, its days, what it does, when next, a switch), in order of the time of day (a timer for a later
  day after all of today's), that open to edit; above them, once there is one or the app has reported, what runs
  on leaving home and coming back, with where the owner is now ("Home since", "Away since"). Settings lists each connection with every device it has and what
  that device is doing, the rooms (each with its lights, its rule and Delete room), the server, and the last ten
  things that happened anywhere ("Show more": fifty). Removing sits behind a second tap, which says how many
  automations go too. British spelling.
- **One way of saying things**, here and in the app: a count is `count` in `api.js` ("All 3 on", "2 of 3 on",
  "Off"), a time of day is written as the device writes it (`clock`), and a control shows what was set until
  the request for it has returned (`useHeld`). While the server is lost the page says so and nothing on it
  can be tapped.
- **The look is IBM Carbon**, a vetted design system, as it comes: its components, icons, type (IBM Plex Sans),
  spacing and its dark theme (g100) at every hour; the page's own styles use its tokens. On top, the owner's:
  no rounded corners anywhere (`styles.scss` makes every corner square; never add one back), and a tile that is
  on is filled with its lights' colour, flat: never a gradient, a glow or a blend. Whatever can be tapped shows it: a hover marks it, a press answers, and a
  keyboard focus is outlined.
- **No dropdowns, number boxes or pop-up dialogs**: a choice is in view and one tap (`Choice`,
  Carbon's tiles; a content switcher; a slider), except what is rarely used, which opens in place (Carbon's
  accordion) or sits behind a tab (Carbon's tabs).

## Testing

Tests exist for reliability, not for a count: each one guards a way the lights could stop working (a wrong
command to a device, a lost id, a merge that sends the wrong last value, a key in the log). A behaviour
change that could break the lights comes with one; a bug fix starts with one that fails. Tests never
contact real devices or bind the real Govee port. For a visual change, look at the page in a browser at
phone and desktop widths. The iPhone app's tests are not in `npm run check`; with
`npm run demo` (the server on fakes, port 8788) running, whose UI tests leave it as they found it:
`xcodebuild test -project ios/HueAtHome.xcodeproj -scheme HueAtHome -destination 'platform=iOS Simulator,name=iPhone 17' -derivedDataPath ios/build`.

## Repo hygiene and git

- Only source, tests and these docs land in the repo: no screenshots, logs or scratch files. Runtime data
  lives in `data/` (ignored); `dist/` is built.
- Small commits with an imperative subject under ~70 characters. Run `npm run check` first.
- No real host names, addresses, serial numbers or keys in the repo.
