# hueathome API, v1

Everything the page does goes through this API, so scripts, Shortcuts and curl can do the same.
The base path is `/api/v1`; bodies are JSON. `/api/v1` changes only by addition: a field, a type or a
route may be added, and clients ignore what they do not know.

The examples below are run by `test/integration/api-docs.test.js` against a fake bridge with three
lights (Desk lamp, Ceiling, Smart plug) and one room, so they stay true. An example answer shows the
fields that matter; the real answer may hold more.

## Who may call it

There is no login. Anything that can reach the port can use the API, so which networks can reach it is
the owner's choice. What the server does refuse:

- a `Host` that is not one of its own addresses: a name without dots, a `.local` or `.ts.net` name, or
  an IP address (403 `forbidden`);
- on every method but GET and HEAD, an `Origin` that is not the server's own (403 `forbidden`); a
  request with no `Origin` (curl, Shortcuts, scripts) passes;
- a POST or PATCH whose `Content-Type` is not `application/json` (415 `unsupported_media_type`).

No CORS headers are ever sent, and every answer carries `Content-Security-Policy: frame-ancestors 'none'`.

## Conventions

Ids are 12 lowercase hex characters minted by the server, except integrations (`hue`, `govee`, `zigbee`) and the group
`all`. Durations are whole milliseconds in fields ending in `Ms`. `brightness` is a whole percent,
1 to 100. `kelvin` is in K. A colour is `"#rrggbb"` carrying hue and saturation only: the server scales
it so its largest channel is 255, and refuses `#000000` (switch off with `"on": false`). The server
rejects fields it does not know.

## Devices

| Field          | Meaning                                                                                                                               |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `id`           | Minted by the server; kept when the device's integration renumbers it                                                                 |
| `name`         | 1 to 32 characters. Taken from the device when first seen; the server's after that                                                    |
| `kind`         | `light`, `plug` or `other`                                                                                                            |
| `integration`  | Id of the integration that reaches it                                                                                                 |
| `parent`       | Id of the device this is a part of, or `null`                                                                                         |
| `reachable`    | `false` whenever its integration is not `ok`                                                                                          |
| `capabilities` | What it can do: a name mapped to a descriptor                                                                                         |
| `state`        | The same names mapped to values: what the integration last reported, with each accepted Change folded in. `{}` until the first report |

A descriptor has a `type`: `boolean` (a switch), `number` with `min`, `max` and `unit` (a slider),
`enum` with `values` (a select), `color` (a colour wheel), or `list` with `of`, `min` and `max`. It may
carry `"access": "r"` (read only) and `"assumed": true` (the device cannot report it).

| Name            | Type                                                                | Notes                                                                             |
| --------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `on`            | boolean                                                             |                                                                                   |
| `brightness`    | number, 1-100 `%`                                                   |                                                                                   |
| `kelvin`        | number, the device's own range in `K`                               | `null` in state while the light shows a colour                                    |
| `color`         | color                                                               | Read only on a light that shows only white; then the swatch of that white         |
| `gradient`      | list of color, 2 to the lamp's points                               | From the plug end. `null` in state while no gradient shows                        |
| `gradientStyle` | enum: `blend`, `mirror`, `scatter`, `segments` (those the lamp has) | How a gradient is spread along the lamp                                           |
| `effect`        | enum: the lamp's effects and `none`                                 | An effect that runs in the lamp (`candle`, `fire`...) until something else is set |
| `loop`          | loop                                                                | Colours the server moves through. Any light with a writable colour has it         |

Devices leave only by `DELETE`. One that its integration stops listing, or whose integration is away,
stays listed with `reachable: false`.

```http
GET /api/v1/devices/000000000001

200
{"id":"000000000001","name":"Desk lamp","kind":"light","integration":"hue","parent":null,"reachable":true,
 "capabilities":{
  "on":{"type":"boolean"},
  "brightness":{"type":"number","min":1,"max":100,"unit":"%"},
  "kelvin":{"type":"number","min":2000,"max":6535,"unit":"K"},
  "color":{"type":"color"}},
 "state":{"on":true,"brightness":50,"kelvin":null,"color":"#ff0000"}}
```

Only the name is a client's to change:

```http
PATCH /api/v1/devices/000000000001
{"name":"Reading lamp"}

200
{"id":"000000000001","name":"Reading lamp"}
```

`DELETE /api/v1/devices/{id}` asks the integration to remove the device when it is reachable (Hue
deletes it on the bridge), then forgets it and takes it out of its groups. It answers 204. A part of a
lamp cannot be deleted by itself (409).

## Changes and actions

A **Change** is an object of writable capability values plus an optional `transitionMs` (0 to 3600000).

- It names at most one colour source: `color`, `kelvin`, `gradient`, `loop`, or an `effect` other than
  `none`.
- A **loop** is `{"colors": [2 to 9 colours], "periodMs": 5000 to 3600000}`, plus an optional `phase`
  (0 to 1, where in the turn to start). The server sends the frames itself, paced so a bridge keeps
  room for commands sent by hand, and the loop keeps going until the light is set to another colour,
  switched off, or sent `"loop": null`. A brightness alone leaves it running. A group loop starts each
  member at a different place in the turn. State shows the running loop, or `null`.
- A `transitionMs` over 10 s is a **long fade**: the server steps the light there itself, so it
  survives a restart. With `"on": false` the light fades down and then switches off; the next
  `"on": true` without a brightness brings back the brightness it had.
- **`on` is never implied.** A brightness or colour sent to a light that is off does nothing; send
  `"on": true` with it. `{"on": false}` is always sent, so switching off can be repeated.

An **action** is `{"device": id, "set": Change}` or `{"group": id, "set": Change}`. `POST /actions`
takes 1 to 20 of them and runs them in order, each finished before the next. The whole request is
checked first, so a 400 or 404 means nothing was sent.

- A device action is checked against that device's capabilities. It is sent even if the device reads
  unreachable. Aimed at a light that is off without `on`, it fails with `device_off`.
- A group action accepts any key one member can write; each member takes the keys it has, numbers
  clamped to its range. Members that are off are skipped when the Change does not name `on`, and
  unreachable ones are reported as `device_unreachable` without being sent anything.
- The group `all` is every light without a parent: never a plug.
- `{"scene": id}`, with an optional `transitionMs` (400 ms if left out), recalls a scene.

The answer has one entry per device a command was meant for; `action` is the index of its action, and
`ok` means the integration accepted the command. If every entry failed, the status and the top-level
`error` are those of the first entry.

```http
POST /api/v1/actions
{"actions":[{"device":"000000000001","set":{"on":true,"color":"#ff7a3d","brightness":60,"transitionMs":2000}}]}

200
{"results":[{"action":0,"device":"000000000001","ok":true}]}
```

```http
GET /api/v1/devices/000000000001

200
{"id":"000000000001","state":{"on":true,"brightness":60,"kelvin":null,"color":"#ff7a3d"}}
```

```http
POST /api/v1/actions
{"actions":[{"group":"all","set":{"on":false}}]}

200
{"results":[{"action":0,"device":"000000000001","ok":true},{"action":0,"device":"000000000002","ok":true}]}
```

```http
POST /api/v1/actions
{"actions":[{"device":"000000000002","set":{"brightness":40}}]}

409
{"error":{"code":"device_off","message":"Ceiling is off. Switch it on first."},
 "results":[{"action":0,"device":"000000000002","ok":false,
  "error":{"code":"device_off","message":"Ceiling is off. Switch it on first."}}]}
```

```http
POST /api/v1/actions
{"actions":[{"device":"000000000002","set":{"on":true,"brightness":500}}]}

400
{"error":{"code":"bad_request","message":"\"brightness\" must be a whole number from 1 to 100",
 "field":"actions[0].set.brightness"}}
```

## Groups (rooms and zones)

`{"id", "name", "type": "room" | "zone", "deviceIds": [...]}`. Members must be devices without a
parent. A device is in at most one room and any number of zones: saving a room takes its devices out
of every other room. A bridge's own rooms and zones are imported once, the first time it reports;
after that the groups are the server's.

```http
POST /api/v1/groups
{"name":"Reading corner","type":"zone","deviceIds":["000000000001"]}

201
{"id":"000000000005","name":"Reading corner","type":"zone","deviceIds":["000000000001"]}
```

The answer carries `Location: /api/v1/groups/{id}`. PATCH replaces the fields it names, and the result
is checked as a whole:

```http
PATCH /api/v1/groups/000000000005
{"name":"Nook"}

200
{"id":"000000000005","name":"Nook","type":"zone","deviceIds":["000000000001"]}
```

```http
DELETE /api/v1/groups/000000000005

204
```

## Scenes

`{"id", "name", "groupId", "states"}`: how the lights of a room, a zone or `all` looked when the
scene was saved. `states` maps device ids to a Change without `transitionMs`. Created without
`states`, a scene captures its lights as they are now; `{"states": null}` captures them again. A light
that is off is saved as `{"on": false}`, a running loop as that loop.

```http
POST /api/v1/scenes
{"name":"Evening","groupId":"all"}

201
{"id":"000000000006","name":"Evening","groupId":"all"}
```

```http
POST /api/v1/actions
{"actions":[{"scene":"000000000006","transitionMs":1000}]}

200
{"results":[{"action":0,"device":"000000000001","ok":true},{"action":0,"device":"000000000002","ok":true}]}
```

```http
PATCH /api/v1/scenes/000000000006
{"name":"Late evening"}

200
{"id":"000000000006","name":"Late evening","groupId":"all"}
```

```http
PATCH /api/v1/scenes/000000000006
{"states":null}

200
{"id":"000000000006","name":"Late evening"}
```

```http
DELETE /api/v1/scenes/000000000006

204
```

Deleting a group deletes its scenes; deleting a device takes it out of every scene.

A light can loop through colours on its own:

```http
POST /api/v1/actions
{"actions":[{"device":"000000000001","set":{"on":true,"loop":{"colors":["#ff7a1a","#ff4d6d","#7b2cbf"],"periodMs":60000}}}]}

200
{"results":[{"action":0,"device":"000000000001","ok":true}]}
```

```http
POST /api/v1/actions
{"actions":[{"device":"000000000001","set":{"loop":null}}]}

200
{"results":[{"action":0,"device":"000000000001","ok":true}]}
```

## Automations

`{"id", "name", "enabled", "when", "onlyIf"?, "actions", "lastRunAt", "nextRunAt"}`: Actions the server
runs by itself at a time. `actions` are 1 to 20 Actions, as `POST /actions` takes them, run in order.
`lastRunAt` (when its actions last really ran) and `nextRunAt` are read only, and `null` when there is
none; `nextRunAt` is `null` while the automation is switched off.

`when` holds exactly one of these:

| Form  | Fields                                                                                     | Runs                                                                                  |
| ----- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| clock | `time` (`"HH:MM"`), optional `days`, `from`, `to`                                          | At that wall time in `home.timeZone` on matching days                                 |
| sun   | `sun` (`sunrise` or `sunset`), optional `offsetMs` (±10800000), `days`, `from`, `to`       | At that day's sunrise or sunset plus the offset; never while the home has no location |
| once  | `at` (an instant ending in `Z`, later than now when saved), or `inMs` (1000 to 2592000000) | Once, then the automation deletes itself. A timer is `inMs`, which is stored as `at`  |

`days` is a list of `mon tue wed thu fri sat sun` (all of them when left out). `from` and `to` are both
`"MM-DD"` (every year; may wrap the new year) or both `"YYYY-MM-DD"`; `from` alone is that one day.
`onlyIf` holds guards that must all hold when it is due, or it does not run that time: `dark` (the sun
is below the horizon; fails while the home has no location), `after` and `before` (`"HH:MM"`; the
window crosses midnight when `after` is the later one).

How late a run may be: one due while the server was stopped or the Mac was asleep still happens up to
15 minutes late (a timer: up to a day); an older one is skipped, once, however many were missed. A time
that the clocks skip in spring runs at the shifted time; one they repeat in autumn runs once. An
automation saved after its time today first runs at the next one. A run that found every light
unreachable runs when one comes back. A device, group or scene that an automation uses cannot be
deleted (409) until that automation is changed or deleted. There is no "run now": post its `actions`
to `/actions`.

```http
POST /api/v1/automations
{"name":"Weekday wake-up","when":{"time":"06:30","days":["mon","tue","wed","thu","fri"]},
 "actions":[{"group":"000000000004","set":{"on":true,"brightness":1,"kelvin":2200}},
  {"group":"000000000004","set":{"brightness":100,"kelvin":4000,"transitionMs":1800000}}]}

201
{"id":"000000000007","name":"Weekday wake-up","enabled":true,
 "when":{"time":"06:30","days":["mon","tue","wed","thu","fri"]},"lastRunAt":null}
```

```http
PATCH /api/v1/automations/000000000007
{"enabled":false}

200
{"id":"000000000007","enabled":false,"nextRunAt":null}
```

```http
DELETE /api/v1/groups/000000000004

409
{"error":{"code":"conflict",
 "message":"The automation \"Weekday wake-up\" uses this. Change or delete that automation first."}}
```

```http
POST /api/v1/automations
{"name":"Dusk","when":{"sun":"sunset","offsetMs":-1800000},"onlyIf":{"before":"22:00"},
 "actions":[{"group":"all","set":{"on":true,"brightness":60}}]}

201
{"id":"000000000008","when":{"sun":"sunset","offsetMs":-1800000},"nextRunAt":null}
```

(`nextRunAt` is `null` here because the home has no location yet; see Home.)

```http
POST /api/v1/automations
{"name":"Timer","when":{"inMs":1200000},"actions":[{"group":"all","set":{"on":false}}]}

201
{"id":"000000000009","name":"Timer","enabled":true}
```

```http
DELETE /api/v1/automations/000000000009

204
```

## Integrations

An integration is one driver: `{"id", "name", "status", "message", "actions"}`. `status` is `setup`
(a person has to do something), `ok` or `unreachable`; `message` says what to do next. `actions` are
what can be done right now, each with a `name`, a `label`, maybe text `fields` and a `confirm` question.
`POST /integrations/{id}/{action}` runs one with its fields; an action that is not offered right now
answers 409. Keys never appear in the API or the log.

```http
GET /api/v1/integrations/hue

200
{"id":"hue","name":"Philips Hue","status":"ok","message":null,
 "actions":[{"name":"search","label":"Search for lights"},
  {"name":"unpair","label":"Unpair",
   "confirm":"Unpair the Hue bridge? Its lights stay listed as unreachable until you pair again."}]}
```

```http
POST /api/v1/integrations/hue/search
{}

200
{"ok":true}
```

Hue's actions: `pair` with `{"ip"}` while it is not paired (press the bridge's link button first) or
unreachable (the bridge's new address: the same bridge is used there without the link button), `search`
and `unpair` while paired. While a search runs (40 seconds) the integration's `message` says to keep the
new light on and near the bridge; what it finds arrives as new devices.

Govee's one action is `scan` ("Look for lamps"), with an optional `{"ip"}` (one lamp's address on the
home network, where multicast does not get through). It is `setup` until a lamp has been found: its
`message` says to turn on LAN Control for the lamp in the Govee Home app, then, for two minutes after
`scan`, that it is looking, then that no lamp answered. With a lamp it is `ok`, or `unreachable` while
no lamp answers. A lamp found only in those two minutes is adopted; later scans only follow known lamps
to new addresses.

A Govee floor lamp (H60B0) is four devices: the lamp (`on` and `brightness` as the lamp reports them;
`color`, `kelvin` and `effect`, its built-in scenes, assumed) and three parts with `parent` set to the
lamp, every value assumed: the ripple (`on`, `brightness`, `color`, `kelvin`, `speed`), the ring (the
same with `gradient` of 2 to 8 colours, one per segment, a shorter list stretched) and the lower light
(`on`, `brightness`, `kelvin`; `color` read only). A part is lit only while the lamp is on; `"on": true`
to a part switches the lamp on too, and lighting a third part switches another off, which its state
then shows. A lamp `color` or `kelvin` goes to every lit part that can show it. Whites are 2700 to
6500 K. Commands go out about 150 ms apart.

Zigbee is there only when the server was started with a Zigbee stick (`ZIGBEE_PORT`). Its actions are
`join` ("Add a device": opens the network for two minutes, while `message` says how to reset a bulb) and,
while it is open, `stopJoin`; a device that joins arrives as a new device. It is `unreachable` without
actions while the stick does not answer, and it is tried again every 30 seconds. A bulb has at most `on`,
`brightness`, `kelvin` in its own range and `color`, and one that does not answer a command fails after
3 seconds. `DELETE` of a device tells it to leave the stick's network.

A Change sent to all the reachable lights of one of the bridge's own rooms or zones, or of the whole
bridge, goes to the bridge as one command when it holds only `on`, `brightness`, `kelvin` or `color`:
those lights change together. Anything else goes light by light, about ten a second.

## Home

```http
PATCH /api/v1/home
{"latitude":43.653226,"longitude":-79.383184,"timeZone":"America/Toronto"}

200
{"latitude":43.65,"longitude":-79.38,"timeZone":"America/Toronto","awayDelayMs":180000,"occupied":null}
```

Writable: `latitude` and `longitude` (stored to two decimals, about a kilometre; `null` clears them),
`timeZone` (an IANA id; the Mac's own by default) and `awayDelayMs` (60000 to 1800000). Read only:
`sunriseAt` and `sunsetAt` (today's, in the home's time zone; `null` without a location or on a day the
sun does not rise or set), `occupied` (`null` until presence arrives), `tailnetUrl` (this server's
Tailscale address, or `null`) and `version`. `home` is sent on the stream again at local midnight, when
the sun times move to the new day.

## Reading everything

| Method | Path                                                                         | Answer                                                               |
| ------ | ---------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| GET    | `/state`                                                                     | `{home, integrations, devices, groups, scenes, automations, people}` |
| GET    | `/devices`, `/groups`, `/scenes`, `/automations`, `/people`, `/integrations` | `{"<collection>": [...]}`                                            |
| GET    | `/{collection}/{id}`                                                         | the document, or 404                                                 |
| GET    | `/home`                                                                      | home                                                                 |
| GET    | `/events`                                                                    | the live stream                                                      |

People are listed, empty, until presence arrives; they cannot be saved yet.

## Live updates

`GET /api/v1/events` is a stream of Server-Sent Events. Each connection gets the whole snapshot first,
then a `change` event for every document that changes, whole. `type` is a snapshot key, `value: null`
means the document is gone, and `data` is always one line. A comment line comes every 15 seconds.
A client that reconnects is resynced by the snapshot; `Last-Event-ID` is ignored.

```text
event: state
data: {"home":{...},"integrations":[...],"devices":[...],"groups":[...],"scenes":[],"automations":[],"people":[]}

event: change
data: {"type":"devices","id":"000000000001","value":{...the whole device...}}

event: change
data: {"type":"groups","id":"000000000005","value":null}

event: change
data: {"type":"home","value":{...}}

event: change
data: {"type":"automations","id":"000000000007","value":{...with its new lastRunAt and nextRunAt...}}

: ping
```

## Errors

Every error answers `{"error": {"code", "message", "field"?}}`. `message` says what to do next; `field`
names the bad value of a 400.

| Status | `code`                   | When                                                                                                                                                     |
| ------ | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400    | `bad_request`            | Not JSON, a bad URL, too large, or a bad value (then with `field`)                                                                                       |
| 403    | `forbidden`              | The request guard                                                                                                                                        |
| 404    | `not_found`              | No such route or document                                                                                                                                |
| 409    | `conflict`               | Still used by an automation; a part deleted by itself; an action the integration does not offer now; pairing with a different bridge while one is paired |
| 409    | `device_off`             | A Change without `on` aimed at one device that is off                                                                                                    |
| 415    | `unsupported_media_type` | The request guard                                                                                                                                        |
| 500    | `internal`               | A bug: a generic message here, the details in the server's log                                                                                           |
| 502    | `device_refused`         | The device or bridge answered with an error                                                                                                              |
| 504    | `device_unreachable`     | No answer in time                                                                                                                                        |
