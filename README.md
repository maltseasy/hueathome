# hueathome

Home lights from any phone or computer on your tailnet or home network. A small Node server on a Mac at
home talks to a Philips Hue Bridge, Govee lamps (LAN API), ESPHome boards, Zigbee bulbs on a USB stick
(through [Zigbee2MQTT](https://www.zigbee2mqtt.io)) and Dreo humidifiers (through Dreo's cloud), reads Aranet4
air sensors over Bluetooth, and serves one
page: a card per room, a card per light inside it, power, brightness, white and colour, scenes (built by hand
or written from a few words), automations (a time, a timer, leaving home and coming back) and rooms that follow a presence sensor. The page updates live when a light changes,
wherever it was changed from.

The server keeps its own names, rooms and ids in `data/home.json`; keys stay in `data/config.json`.

## Run it

Needs Node.js 24.

```sh
npm install
npm run build   # the page, into dist/
npm start       # http://<this computer>:8787
```

Settings: `PORT` (8787), `HOST` (all interfaces), `DATA_DIR` (`data/`), `LOG_LEVEL` (`info`),
`MQTT_URL` (the broker Zigbee2MQTT talks to, like `mqtt://127.0.0.1:1883`; without it there is no Zigbee).
To reach it under a domain of your own, through a reverse proxy, add `"hostname": "lights.example.com"` to
`data/config.json`.

As a macOS login service that restarts itself and keeps the Mac awake:

```sh
npm run service:install     # builds the page, keeps the stick of the last install
npm run service:uninstall
```

The log is `~/Library/Logs/hueathome.log`. macOS asks once whether Node may find devices on the local
network: allow it, or the bridge and lamps are never found.

With a Zigbee stick, the first install asks for it, and needs an MQTT broker on this Mac:

```sh
brew install mosquitto
printf 'listener 1883 127.0.0.1\nallow_anonymous true\n' > "$(brew --prefix)/etc/mosquitto/mosquitto.conf"
brew services start mosquitto
ZIGBEE_PORT=auto npm run service:install
```

That runs Zigbee2MQTT on the stick as a second login service, which later installs leave running (a stick
it does not find by itself needs its address: `ZIGBEE_PORT=/dev/cu.usbserial-…`). It
keeps the Zigbee network (its key, its devices) in `data/zigbee2mqtt/`, logs to `data/zigbee2mqtt/log/`, and
has a page of its own on http://127.0.0.1:8088 for what a single device can be set to, firmware updates and
the map of the network.

## Adding lights

Everything is in the **Settings** tab.

- **Philips Hue**: type the bridge's IP address, press the link button on the bridge, tap **Pair**.
  **Search for lights** finds new bulbs.
- **Govee** (made for the Uplighter Floor Lamp, H60B0): turn on **LAN Control** for the lamp in the Govee
  Home app, then tap **Look for lamps** within two minutes. The lamp shows as one light with three parts
  (ripple, ring, lower light). It lights two parts at most, so switching on the third turns another off.
- **Zigbee** (set up for a SONOFF Dongle Plus MG24; any device Zigbee2MQTT supports): tap **Add a device**
  and put the bulb in pairing mode. The network's key is made once and kept in `data/zigbee2mqtt/`; keep a
  copy of `data/` and the bulbs never need pairing again. A bulb moved from the
  bridge to the stick keeps its name, room and id. A presence sensor joins the same way. Tap it and choose the
  room it watches: the room's card then says whether someone is there, and the sensor's sheet sets
  whether the room switches on when someone comes in (always, or between two times) and after how many
  minutes without anyone it switches off.
- **ESPHome** (made for a single-colour strip on an ESP32-C3): the board needs `web_server:` in its YAML.
  Type its address (its name ending in `.local`, or its IP address) and tap **Add a board**. Its lights
  show with power and brightness; colour strips, switches and sensors are not read.
- **Aranet** (an Aranet4 CO₂ sensor, read only): switch on **Smart Home integration** for it in the Aranet
  Home app, keep it within Bluetooth range of the Mac, and tap **Add an Aranet**. macOS asks once whether
  `node` may use Bluetooth (System Settings › Privacy & Security › Bluetooth), and again after Node is
  updated. Its room's card shows its CO₂; its sheet shows CO₂, temperature, humidity, pressure and battery.
- **Dreo** (made for the HM311S humidifier, both generations; the HM713S/813S should work too): type the email and password of
  the Dreo app and tap **Sign in**. A Dreo account that signs in with Apple or Google needs a password set
  first. There is no local control: it goes through Dreo's cloud, so it needs the internet. The humidifier
  shows as a tile in its room (power, the room's humidity, the mode's target, or that the tank needs water);
  its panel sets Manual (mist 1–6), Auto or Sleep (the humidity to keep). A room's power never switches it.
- **Claude** (the scene writer; needs the internet, and each scene written is one request billed to your
  Claude Console account): type an API key from the [Claude Console](https://platform.claude.com) and tap
  **Save key**; it is kept in `data/config.json`. Without one the server uses what the Anthropic SDK finds:
  `ANTHROPIC_API_KEY` in its environment, or a sign-in made with `ant auth login`. To write a scene it sends the
  room's name, each light's name, model and what it can show, your words and your colours; nothing else.

## API

The page uses `/api/v1`, and so can anything else on the network.

| Request                                     | What it does                                                                        |
| ------------------------------------------- | ----------------------------------------------------------------------------------- |
| `GET /state`                                | `home`, `integrations`, `devices`, `groups`, `automations`, `scenes`, `collections` |
| `POST /location`, `DELETE /location`        | A phone says its owner left home or came back; or forgets (see below)               |
| `GET /events`                               | Server-Sent Events: `state` once, then `change` `{type, id, value}`                 |
| `POST /actions`                             | `{actions: [{device \| group, set}]}`                                               |
| `GET /history`                              | What happened, latest first: `?device=<id>&limit=<n>` (see below)                   |
| `GET /devices`, `/groups`, `/automations`   | A list (also `/scenes`, `/collections`), or one document with `/:id`                |
| `GET /devices/:id/hour`                     | A sensor's changes in the last hour: `{hour: [{at, reachable, state}]}`             |
| `POST`, `PATCH`, `DELETE` on the same paths | Rooms, automations, scenes, scene collections, a light's name                       |
| `POST /scenes/:id/play`, `/scenes/:id/stop` | Shows a scene on its lights; stops one whose colours move                           |
| `POST /scenes/draft`, `/capture`, `/try`    | A scene written, taken from the lights, tried unsaved (see below)                   |
| `POST /integrations/:id/:action`            | `pair`, `search`, `unpair`, `scan`, `join`, `stopJoin`, `signIn`, …                 |

`set` takes `on`, `brightness` (1–100), `kelvin`, `color` (`#rrggbb`), `effect`, `speed`, `segments` and
`transitionMs`; for a humidifier `mode` (`manual`, `auto`, `sleep`), `targetHumidity` (30–90, for the mode it is
in, Auto or Sleep) and `mist` (1–6, in Manual; its state gives `mist` only then, `null` otherwise, when the
humidifier sets its own). `segments` is a colour for each segment, for a light with a `colors` capability of that
`count` (the floor lamp's ring: 8, from the one facing the room, clockwise seen from above); `null` in its
state while it shows one colour. A group is a room's id, or `all`. Changing a light that is
off answers 409 unless the change says `on`; in a group such lights are left alone. Turning on or saving a timer
whose time has passed, or giving a room a name another room has, answers 409 too. Errors are
`{error: {code, message, field?}}`.

An automation's `when` is `{time, days?}`, `{at}` (a timer; written as `{inMs}`) or `{location: "leave" | "arrive"}`:
that one's `nextRunAt` is `null`, and it runs when a phone reports it. The iPhone app watches the home location saved in it
(the coordinates stay on the phone) and sends `POST /location` `{event: "leave" | "arrive", at}` each time it
crosses its edge, `at` being when. The answer is `{ran, ignored}`: how many automations were started, and `ignored`, why the report was not
taken as a change (`null` when it was; `ran` can still be 0 where nothing that is switched on waits for it). Only a change runs them. The first report ever (`"first"`), one that says what the last said
(`"same"`) and one that arrives more than ten minutes after `at` (`"late"`) only set where the owner is, which the
snapshot gives as `home.location`: `{event, at}`, or `null` before any report; a `change` event of type `home`,
without an `id`, carries the new `home`. A report not newer than the last one taken is left out (`"old"`), and an
`at` in the future is taken as now. So a report the phone could not send until it was back in reach switches
nothing. Leaving runs what waits for it two minutes after `at`, and an arrival taken within that takes it back (`"back"`): a phone at the edge of its fence switches nothing off and nothing on. `DELETE /location` (204) forgets where the owner is, for an app that no longer has a home saved; the next report is a first one again.

A timer whose one action switches a light, a room or `all` off is removed once that has been switched off some
other way (every one of its lights), so it cannot switch off what is switched on later. A timer that only switches
something off and came due while the server was not running is still done, if it starts no more than an hour late.

A scene is `{id, name, group, lights: [{device, set}], brightness, colors, about, dynamic, playing}`: `group` is a
room's id or `all`; each of `lights` is one light (or a lamp's part) of it with the `set` it gets, on unless it
says `on: false`; `brightness` (1–100) is the percent of each light's own brightness it is shown at; `colors` (up
to five) and `about` are the palette and words it was made from. With `dynamic: {speed}` (0–100: a step a minute
to one every three seconds) its colours move from light to light, and `playing` is true, until `stop`, another
look or an off for one of its lights, or all of them off; nothing moves after a restart. `play` answers
`{results}` as `/actions` does. `POST /scenes/draft` `{group, about, colors?}` has the scene writer make one and
answers `{colors, lights}`, saving and showing nothing (503 `not_set_up` without a writer or a key);
`POST /scenes/capture` `{group}` answers `{lights}` as they are now; `POST /scenes/try` `{lights, brightness?}`
shows them unsaved.

A scene collection is `{id, name, groups, along, scenes, pickedBy}`: the rooms whose lights it switches (`groups`:
ids, or `all`), rooms whose lights only follow along (`along`: they blink and take a white or a dimming while they
are on, and are never switched by it), and its scenes in the order they are gone through, each `{scene: <id>}` or a
white `{name, set: {kelvin, brightness?}}`. An automation's step may be for one in place of a `device` or `group`:
`collection` with its id, or `picked` for the one the pressing button picked last (only in an automation a button
starts). A step that names one by its id makes it that button's (`pickedBy`); with an empty `set` and nothing else
it only picks it, and its lights that are on dip and come back, twice. `scene: "next" | "previous"` goes a scene on
or back, starting from the lights as they are (back from there is off), and `keep: "new"` saves the lights it
switches as a new scene at its end. `set`, `toggle`, `dim` and `scene: "random"` do there what they do for a room.

A device says which one it is: `model`, its make and model (`null` if unknown), and `address`, its hardware
address. One may carry a `note`: what the scene writer should know that its capabilities do not say.

The history (`data/history.db`, kept for good) holds each command with who sent it (`by`: `page`, `iPhone app`,
`API`, an automation or a room's presence) and what it set, a change a device reported that no command here made
(`changed`), and each time a device stopped or started answering (`away`, `back`). Steps from the same place within
3 seconds are one entry. Each entry is `{at, device, what, by, set, error}`; `error` says why a command did not
work, also where it was sent to a device that was not answering and was taken all the same. Asked for a lamp with
parts, it gives its parts' entries too (each says which), less their `away` and `back`: those are the lamp's.

A room may carry `presence: {on, from, to, offAfterMs, darkBelowLx}`: `on` switches the room on when its presence
sensor (a device of `kind: "sensor"` with `occupied`, among its `deviceIds`) sees someone, between `from` and `to`
(`"HH:MM"`, or both `null` for always); `offAfterMs` switches it off after that long without anyone (`null` for
never; `0` for at once). A contact on a door or window is such a sensor too: its `occupied` capability carries
`door: true`, and it is `occupied` while it is open. `darkBelowLx` may be left out; with it, the room is not switched on while the sensor's `illuminance` is that
much or more (a sensor that gives none holds nothing back, and nor does a level it has not sent anew in the five
minutes since a light in the room went off). Switching off does not look at the light. A `PATCH` writes the rule
whole, but one without `darkBelowLx` keeps the room's: `null` takes it away.
A sensor also has `since`: when it last began or stopped seeing someone (`null` until it has, after a start), and
`offAt`: when the server will switch its room off for having seen no one (`null` while nothing counts down). The
count begins when the sensor sees no one, and also from a start or from a light going on in a room that is empty
already, so it is not always `since` plus the wait. Besides `occupied` and `illuminance` it reports any other number
it measures (air quality, say) as a read-only capability with a `label`, under Zigbee2MQTT's name. A sensor that
only measures (an Aranet4: `co2`, `temperature`, `humidity`, `pressure`, `battery`) is a `kind: "sensor"` too. A
sensor's hour is kept in memory, readings included (the history leaves them out), and starts with the last change
from before it.

## iPhone app

`ios/` holds a native app for an iPhone on your tailnet that does what the page does, over the same
`/api/v1`: Home (rooms and tiles with power, and dimming by a drag across a tile), the panel for a light, a
sensor, a room or every light (brightness, white, colour, a lamp's ring and parts, a switch-off timer, a
sensor's readings and last hour, presence rules, renaming, rooms, the history), Automations and Settings with
recent activity. It says when its install is about to expire. It never opens the page.
Siri and Shortcuts can switch a room or a light, set its brightness or switch everything off, by phrases
that carry the app's name ("Turn off Kitchen with Lights").

It is not in the App Store: you build it on a Mac and put it on your own iPhone, with Xcode, an iPhone on
iOS 18 or newer with Tailscale on, and an Apple Account (a free one will do).

1. In Xcode, open **Settings › Apple Accounts**, add your Apple Account, then **Manage Certificates… › +
   › Apple Development**.
2. Find your team id: the ten letters and digits after `OU=` in

   ```sh
   security find-certificate -c "Apple Development" -p | openssl x509 -noout -subject
   ```

3. Copy the example and put your team id and a prefix of your own in the copy, which git ignores:
   `cp ios/Config/Local.xcconfig.example ios/Config/Local.xcconfig`.
4. Connect the iPhone by cable and unlock it. Open `ios/HueAtHome.xcodeproj`, choose the iPhone and press
   **Run**. The first time, the iPhone asks to trust this Mac and to turn on **Developer Mode** (Settings ›
   Privacy & Security), and with a free account to trust your certificate (Settings › General › VPN &
   Device Management).
5. In the app, type the server's address and tap **Connect**: the Mac's name as Tailscale shows it, or a
   whole `https://` address if the server is behind HTTPS (the server must know that name: see `hostname`
   in `data/config.json`).

Installed with a free Apple Account the app stops opening after 7 days: run it from Xcode again to renew
it. The app keeps one thing on the phone, the server's address. It speaks HTTPS when the address says so,
and plain HTTP otherwise, as the page does on the home network.

## Development

```sh
npm run dev     # the page with hot reload, talking to the server on 8787
npm run check   # lint, format check and the tests
```

The tests run the real server against a fake bridge and a fake lamp on loopback; the Zigbee tests play
Zigbee2MQTT with its real definitions of the bulbs in use, with no broker and no stick. They never touch
real lights.
