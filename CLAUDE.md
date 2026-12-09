# hueathome

Self-hosted home lighting control: a Node server on the home Mac talks to devices on the LAN
(Philips Hue, Govee LAN lamps and Zigbee bulbs on a USB stick, other brands later) and serves a web page that any device on the tailnet can open.
Hobby project: keep it lean. Zero runtime dependencies; dev dependencies are only ESLint, Prettier and jsdom.
The one exception is the opt-in Zigbee add-on: `src/drivers/zigbee` has a `package.json` of its own with the
two Zigbee packages. Nothing loads them without `ZIGBEE_PORT`, and only its `stack.js` imports them.

## Commands

| Command                   | What it does                                                                                                                                                             |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm start`               | Run the server (port 8787). Env: `PORT`, `HOST`, `DATA_DIR`, `LOG_LEVEL`, `ZIGBEE_PORT`.                                                                                 |
| `npm run demo`            | Run against a fake bridge, lamp and Zigbee stick on port 8788, never touching real lights. Modes: `-- unpaired`, `-- broken`.                                            |
| `npm run check`           | Lint + format check + all tests. **Must pass before every commit.**                                                                                                      |
| `npm test`                | Tests only (`node --test "test/**/*.test.js"`). One file: `node --test test/ui/states.test.js`.                                                                          |
| `npm run format`          | Apply Prettier.                                                                                                                                                          |
| `npm run zigbee:install`  | Install the Zigbee add-on's packages.                                                                                                                                    |
| `npm run check:zigbee`    | The add-on's tests against the real packages, on Node 24 (`PATH=/opt/homebrew/opt/node@24/bin:$PATH`). **Must pass before a commit that changes `src/drivers/zigbee/`.** |
| `npm run service:install` | Run as a macOS login service (launchd); also `service:status`, `service:uninstall`. Logs: `~/Library/Logs/hueathome.log`.                                                |

## Layout

```
src/                     server (Node, ES modules)
  main.js                entry point: reads the settings, lists the drivers, starts the app
  app.js                 buildApp: the composition root, the only place that constructs things
  config.js              every environment variable the server uses is read here and nowhere else
  keep-awake.js          starts caffeinate tied to the server, when the login service asks for it
  reachable-urls.js      the addresses to open the page at, printed at startup
  logger.js              Logger class (levels, scopes)
  clock.js               the only way src/ reads the time or waits (tests use a fake clock)
  errors.js              AppError and subclasses; each carries its error code and HTTP status
  change.js              validates untrusted Change input against capability descriptors
  documents.js           validates names, device, group and scene patches, home settings
  color.js               colour maths shared by drivers
  json-file.js           JsonFile: atomic JSON file (data/config.json, data/home.json)
  store.js               Store: everything the server owns, in home.json; emits a change per document
  device-registry.js     server device ids, matched to what drivers report
  device-hub.js          DeviceHub: the only thing that knows all drivers
  engine.js              Engine: runs actions (devices, groups, "all", scenes) through the hub
  scenes.js              pure: a scene's lights, capturing their states, the order a recall sends them in
  animate.js             pure: loop and fade frames, how long a step may be
  animator.js            Animator: runs loops and long fades on the clock within each driver's budget
  sun.js                 pure: sunrise, sunset and the sun's height (NOAA), null when the sun does not cross
  schedule.js            pure: wall time in a zone, nextFireTime (DST, days, dates, sun), the dark/between guards
  automation.js          validates an automation's when / onlyIf / actions; what uses a device, group or scene
  scheduler.js           Scheduler: runs automations on the clock, lateness rules, runs waiting for a light
  home-settings.js       the home document: stored settings with defaults, today's sunrise and sunset
  collections.js         reads and writes the served collections; snapshot for the event stream
  routes.js              the /api/v1 route table
  event-stream.js        Server-Sent Events: a state snapshot, then change events
  http-server.js         request guard, routing, errors, static files
  drivers/driver.js      Driver base class and the Device shapes
  drivers/pacer.js       Pacer: spaces a driver's commands a gap apart, merging those for one key
  drivers/hue/           HueDriver (status, pairing, search) on the bridge's v2 API
    hue-cache.js         HueCache: full reads + the event stream (reconnects), the stale-read rule
    hue-map.js           v2 resources <-> neutral devices, rooms and command bodies
    hue-writer.js        HueWriter: light and grouped_light commands through two pacers
    hue-client.js        HueClient: verified HTTPS requests to a bridge; hue-events.js reads its stream
    bridge-connection.js pairing, the stored bridge, v1/v2 calls and failures turned into AppErrors
    bridge-certificate.js certificate checks: Signify roots (signify-roots.pem), CN == bridge id
    bridge-text.js       what a device sends back, cut and checked before it is saved, shown or logged
  drivers/govee/          GoveeDriver (status, "Look for lamps", assumed state in config.json) on the LAN API
    govee-lan.js         GoveeLan: the UDP socket, scans, the adoption window, who is believed
    govee-status.js      GoveeStatus: devStatus polling, the 3 s settle rule, a lamp going away
    govee-model.js       the model table: parts, capabilities, scenes, ring segment order, the two-part rule
    govee-plan.js        pure: a Change to a lamp or part -> datagrams, and what the lamp shows after
    govee-frames.js      pure: the JSON commands and the 20-byte ptReal frames
  drivers/zigbee/         ZigbeeDriver: the stick (start, retry, joining), status; a package.json of its own
    zigbee-devices.js    ZigbeeDevices: the devices on its network, reads and commands through one pacer
    zigbee-device.js     ZigbeeDevice: one device's commands, reads and reports, through its converters
    zigbee-reach.js      ZigbeeReach: which devices answer (two failures, pings, the grace after a start)
    zigbee-map.js        pure: the converters' exposes and values <-> neutral capabilities, state and Change
    zigbee-network.js    the network's identity and key, made once; copies of its files before each start
    node-version.js      which Node versions the Zigbee packages can run on (the service install asks too)
    stack.js             the only file that imports the two packages; test/ holds its contract tests
public/                  the web page (plain ES modules, no build step)
  js/app.js              App: the live state from the event stream, the Home, Automations and Settings tabs, the sheet
  js/home-view.js, settings-view.js   the two screens
  js/sheet.js            the one sheet (role=dialog, not <dialog>): focus, inert, Escape, drill in and back
  js/light-sheet.js      a device, room or `all` in the sheet; color-panel.js (Colour/White, gradient stops),
                         color-wheel.js, color-row.js (chips), parts-list.js, name-field.js
  js/group-sheet.js      a room or zone's name, type and lights
  js/scene-chips.js      a row of scene chips with Stop and "Save scene"; scene-list.js renames, updates, deletes
  js/loop-editor.js      the sheet's Loop section: starter palettes, colours, speed, Play/Stop
  js/automations-view.js the Automations tab: a card per automation (sentence, next run, switch), New automation
  js/automation-sheet.js an automation in the sheet: when-fields.js (time, sun, timer, days, dates),
                         action-row.js (one step), automation-presets.js; describe.js is the pure sentence maker
  js/controls.js         a control from any descriptor; the union of a group's descriptors
  js/tile-drag.js        hold a tile's top and drag it to another room, or to "Other lights" for no room
  js/targets.js          pure: what a device, group or `all` shows, from a snapshot
  js/*-card.js, *-tile.js, *-panel.js   one class per visible component
docs/api.md              the HTTP API; test/integration/api-docs.test.js runs its examples
test/unit                pure logic          test/integration   real server + FakeBridge (Hue v2)
test/ui                  the page in jsdom   test/support       fakes (FakeBridge, FakeLamp, FakeZigbee) and helpers
scripts/demo.js          demo server (fake bridge, Govee lamp and Zigbee stick, nothing leaves localhost)
scripts/service.js       install/remove the macOS login service (the launchd logic is login-service.js)
```

## Architecture rules

- **Dependencies point one way:** `routes → engine/collections → device-hub → drivers`. Drivers never
  import from the HTTP layer; the HTTP layer never imports a specific driver. In `src/`, only `app.js`
  constructs things, except the drivers, which `main.js` builds through the function it gives `buildApp`.
- **Constructor injection.** Classes receive their collaborators (`logger`, `store`, `client`) as
  constructor arguments. No module-level state, no singletons, no reading `process.env` outside `config.js`.
  One exception: the scripts in `scripts/` are entry points of their own and read the environment they are
  started with.
- **Adding a brand** = a new folder in `src/drivers/` with a class extending `Driver`, registered in
  `main.js`. Drivers report the neutral `Device` shape; brand units never leak past the driver. The page
  builds tiles and controls from `capabilities`, and its setup card from the integration's status,
  message and actions, so neither needs changes. Ids, names and rooms belong to the server, not the brand.
- **Validate at the edge.** A change goes through `parseChange` and every written document through
  `documents.js` before anything acts on it, and a driver may assume a change is valid. A driver gets
  its own native ids, never text from a URL. For an integration action the hub only makes sure the body
  is a JSON object: each action checks the fields it reads.
- **Errors:** while handling a request, throw an `AppError` subclass for anything expected, with a
  message a person can act on. Anything else is a bug: it becomes a generic 500 and a full error log.
  Never swallow an error silently.
- **The page never rebuilds DOM a person may be touching.** Components are created once and updated in
  place (`reconcile`, `HeldInput`, `NameField`), and a live update never rebuilds an open sheet. No `innerHTML`. This rule exists because a periodic re-render once
  wiped the pairing form mid-use.
- **Controls are built for fingers first.** The top of a tile is the power button (held, it lifts the tile to drag to another room), sliders go through
  `touchSlider` (drag from anywhere, never change on touch-down because that is how a scroll starts),
  and everything beyond power and brightness opens in the sheet with "…" (renaming is a field there,
  removing sits behind a confirm), never on a stray tap. No hover-only controls.
- Private state uses `#private` fields. Non-obvious public methods and constants get a short JSDoc/comment
  that says _why_, not what.

## Logging

Logging is a feature here: it is how problems on a headless home server get diagnosed.

- Use the injected `Logger` (`logger.child('scope')`). `console.*` is banned by ESLint outside `scripts/`.
- `info`: things a person did or that changed (paired, light changed, started, bridge recovered).
  `warn`: something failed but the app carries on (bridge unreachable, failed request).
  `error`: bugs. `debug`: routine traffic (every request, the event stream opening and closing).
- Message is a short fixed sentence; variable data goes in fields: `log.info('Changed device', { device, on })`.
- Never log once per read or retry for an ongoing condition; log the transition (see `HueDriver#failed`).
- Never log the bridge username/key.

## Testing

- Every behaviour change comes with a test. Bug fixes start with a test that fails without the fix.
- **Every state the page can show and every interaction has a test** in `test/ui/` (`states.test.js`,
  `interactions.test.js`). Adding a control or state without one is not done.
- Server behaviour is tested end to end in `test/integration/` against `FakeBridge`; tests never contact
  a real bridge or the internet.
- Test names are plain sentences describing behaviour. Assert on what a person would observe
  (text, values, requests sent), not on implementation details.
- For visual changes, also run `npm run demo` and look at the page in Chrome at phone and desktop widths,
  in light and dark mode, before calling it done. Screenshots are scratch files: never commit them.

## Style

- Prettier and ESLint decide formatting and lint questions; do not argue with them or disable rules inline
  without a comment explaining why.
- ES modules, `const` by default, `async`/`await`, early returns. Files are `kebab-case.js`, one class or
  one topic per file. If a source file (`src/`, `public/js/`, `scripts/`) passes ~250 lines, split it.
  Test files and `styles.css` stay whole and are divided by `---- section ----` banners instead.
- Name things for what they mean to a person (`reachable`, `kelvin`), units in names or JSDoc.
  Magic numbers become named constants with the reason.
- CSS: design tokens (custom properties) at the top of `styles.css`; components take theme colours from
  tokens, not raw colours. Written in place because they are the same in both themes: the colours that
  show light itself (the temperature track, the colour wheel) and the black tints of shadows and edges.
  Must work in light and dark, from 360px wide up, with visible focus states.
- User-facing text: plain, specific, says what to do next. British spelling in the UI ("colour").

## Repo hygiene and git

- Nothing lands in the repo that is not source, tests, or these docs: no screenshots, logs, scratch
  scripts, commented-out code, or TODO files. Runtime data lives in `data/` (ignored).
- Small commits, one purpose each, imperative subject under ~70 chars ("Add Kasa plug driver"),
  body only when the why is not obvious. Run `npm run check` first. Never commit a failing check.
- Work on `main` for small changes; use a branch for anything multi-commit or risky.

## Not overkill

No TypeScript build, no framework, no bundler, no database, no Docker, no CI service, no coverage
thresholds. Add a dependency or a layer only when a concrete problem needs it, and say which problem.
