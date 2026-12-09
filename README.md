# hueathome

Control your home's lights from any device on your tailnet. A small server runs on a computer at
home, talks to your Philips Hue Bridge over the local network, and serves a web page with your rooms
and lights: power, brightness, colour, colour temperature, and the gradients and effects of the lamps
that have them. The page is made for phones first, and updates live when a light changes, from the
page, the Hue app or a switch: the bridge tells the server at once through its event stream.

The server keeps its own names and rooms. The first time it connects to a bridge it copies the bridge's
rooms; after that, rooms, zones and names are changed on the page and live here, not in the Hue app.
A tile's or room's **…** opens its sheet: brightness, a colour wheel, white, a strip's gradient colours
and effects, and the light's name and **Remove this light**. In a room's sheet the chips along the top
pick what the controls change: **All**, or one of its lights, so each can get its own colour. The
**Settings** tab holds the integrations, rooms and zones (create, rename, change their lights, delete) and
the home's location, time zone and away delay. New bulbs are found from there too: **Search for
lights** on the Philips Hue card, with the new bulb switched on and near the bridge for 40 seconds. When a command covers every light of one of
the bridge's own rooms, it goes to the bridge as one room command, so the room switches as one.

**Scenes** save how a room's lights look (or the whole home's): tap **Save scene** under a room or
under Home's summary, give it a name, and tap the scene's chip later to bring the lights back. A room's
sheet lists its scenes under **Scenes** to rename, update to the lights as they are now, or delete. The
**Loop** section of a sheet moves a light or a room slowly through 2 to 9 colours: pick a starter
palette or your own colours, set the speed and tap **Play**. A ▶ marks what is looping, and the **Stop**
chip ends it; so does choosing another colour. The server runs loops and fades longer than 10 seconds
itself, at a pace that leaves the bridge room for everything else, and picks them up again after a
restart.

**Automations** switch lights by themselves: at a time on chosen days, at sunrise or sunset (with
minutes before or after), or once after a timer. The **Automations** tab lists them, each with what it
does in a sentence, when it runs next and a switch to turn it off; **New automation** starts from a
preset (Wake up, Go to sleep, Lights off at…, Timer) or from scratch. An automation can be limited to
when it is dark or to between two times, and its steps can switch a room, a zone, a light or all lights
on or off, set a brightness and white, or recall a scene, each with a fade of up to an hour (a wake-up
fades in over 30 minutes). Sunrise and sunset need the home's location in **Settings**. If the server
was stopped or the Mac asleep when one was due, it still runs up to 15 minutes late (a timer up to a
day); an older one is skipped rather than switching lights hours late.

**Govee lamps** (the Uplighter Floor Lamp, H60B0) are reached on the local network too, without a
Govee account. In the Govee Home app, open the lamp's settings and turn on **LAN Control**; then tap
**Look for lamps** on the Govee card in **Settings** within two minutes of the lamp being on. The lamp
shows as one light (power and brightness) with three parts in its sheet: the ripple (colour,
brightness, speed of the moving pattern), the ring (one colour or up to 8 segment colours) and the
lower light (white). It lights two parts at most, so switching the third on turns another off. The lamp
reports only its power and brightness: what its parts and built-in scenes show is what was last set
here, marked "As last set here". The first time the server looks for lamps, macOS asks whether Node may
find devices on the local network: allow it (System Settings, Privacy & Security, Local Network), or the
lamp is never found. Another Govee program on the Mac that holds UDP port 4002 keeps the server from
hearing the lamp.

**Zigbee bulbs** can also do without a bridge, through a Zigbee USB stick in this computer (made for a
SONOFF Dongle Plus MG24; see [Zigbee bulbs on a USB stick](#zigbee-bulbs-on-a-usb-stick)). Each shows
like any other light, with its own white range.

Built to grow beyond Hue: on the server each brand is a self-contained driver, and the page builds a
light's controls, and its brand's setup card, from what the driver reports. Scripts can use the same
HTTP API the page uses: see [docs/api.md](docs/api.md).

## Requirements

- Node.js 22 or newer
- A Philips Hue Bridge on the same network as this computer, a Govee lamp with LAN Control on, and/or a
  Zigbee USB stick (for which see below: it needs Node.js 24)
- [Tailscale](https://tailscale.com) on this computer and on the devices you want to control from

## Run it

```sh
npm start
```

Then open `http://<this-computer's-tailscale-name>:8787` from any device on your tailnet (the server
prints the exact addresses when it starts). The first time, type the bridge's IP address (the Hue app
shows it in its settings, with your bridge's details), press the link button on the bridge and tap
**Pair**.

If the router later gives the bridge a new address, the page says it can't reach the bridge: type the new
address there and tap **Use this address**. The server checks that the bridge at that address is the
one it paired with and keeps using its key, so there is no button to press. (A pairing made by an older
version learns which bridge it is the first time the bridge accepts its key; until then, a new
address means pressing the link button again.)

| Variable      | Default   | Meaning                                               |
| ------------- | --------- | ----------------------------------------------------- |
| `PORT`        | `8787`    | Port to listen on                                     |
| `HOST`        | `0.0.0.0` | Address to listen on                                  |
| `DATA_DIR`    | `./data`  | Where the pairing, names and rooms are saved          |
| `LOG_LEVEL`   | `info`    | `debug`, `info`, `warn`, `error` or `silent`          |
| `ZIGBEE_PORT` | none      | The Zigbee stick's serial port; without it, no Zigbee |

## Zigbee bulbs on a USB stick

Zigbee is an add-on: its packages are installed only if you want it, and it runs on Node 24.

```sh
brew install node@24                # beside the Node you have, which stays the default
npm run zigbee:install              # the add-on's packages, for this folder only
ls /dev/cu.usbserial-*              # the stick's port
ZIGBEE_PORT=<the stick's port> npm run service:install
```

The service then runs on Node 24 by itself. To try it without the service:
`ZIGBEE_PORT=<port> /opt/homebrew/opt/node@24/bin/node src/main.js`.

To add a bulb, open **Settings**, tap **Add a device** on the Zigbee card, and reset the bulb near the
stick within two minutes. For a Third Reality bulb: switch the bulb off and on 5 times, about a second
apart, and leave it on; it flashes colours, then turns white. It appears on the page a few seconds
later. A bulb taken over from the Hue bridge keeps its name, room, scenes and automations here once the
bridge no longer reaches it. A bulb switched off at the wall reads unreachable after a while, and
comes back by itself within seconds of getting power.

The stick's network is made the first time. Its key is saved in `config.json`, and its bulbs in the
`zigbee` folder next to it, in the data folder: keep both, as without them every bulb must be added
again. The last five versions of the bulbs' files are kept in `zigbee/copies`.

If the server was stopped or the stick unplugged, the bulbs may take up to 20 seconds to answer.

## Security

There is no login. By default the server listens on every network interface, so anyone on your home
network or tailnet can open the page and use its API to do everything it offers: control, rename and add lights,
open the Zigbee network for new devices to join, forget the bridge pairing and pair again. Pairing sends requests to whatever address is given, so they can
also make this computer contact any address it can reach. Apart from that address, the server contacts
nothing: it sends no request to the internet on its own. Set `HOST` to this computer's Tailscale IP to
limit it to the tailnet. Traffic is plain HTTP: do not forward the port to the internet.

Requests that another website makes through a browser on your network are refused. The server answers
only when addressed by a name without a dot (such as this computer's short name or `localhost`), a
`.local` or `.ts.net` name, or an IP address (any other name gets a 403), and it takes commands only as
JSON and, from a browser, only from its own page.
It also tells browsers never to show the page inside another site's page, where a tap could be tricked.

That check is only about browsers. A person or program on your network can still send commands directly,
for example `curl` with the header `Content-Type: application/json`.

Names, rooms, scenes, automations, the devices last seen and the home's settings are saved as
`home.json` in the data folder, in a file only your account can read. The home's location (if you set
one, for sunrise and sunset) is kept to two decimals, about a kilometre, and is never sent anywhere: the
sun times are worked out on this computer. Anyone who can reach the server can read that location and
your automations through the page or the API, and change or delete them, so the same rule applies: limit
who can reach the port. The pairing is saved
as `config.json` there: the bridge's address and the key the bridge gave
this server, in plain text, in a file only your account can read. That key controls the lights without
this server, so treat the file like a password. With a Zigbee stick, the Zigbee network's key is in
`config.json` and in the files of the `zigbee` folder, which only your account can open.

The server talks to the bridge over HTTPS and sends the key only to the bridge it paired with: the
bridge's certificate must be signed by Signify (the maker of Hue) and carry that bridge's id. A pairing
made by an older version of this server does not know that id yet, so its key goes to whichever genuine
Hue bridge answers at the saved address; it learns the id the first time the bridge accepts its key. A bridge
whose software is older than mid-2025 has no such certificate and is refused until it is updated in the
Hue app.

## Keep it running

On a Mac, install it as a background service that starts at login and restarts if it stops:

```sh
npm run service:install      # also run this again after updating, moving the folder or changing a setting
npm run service:status
npm run service:uninstall
```

The service keeps the Mac from going to sleep on its own while it runs (it starts the server under
macOS's `caffeinate -i`), so automations run on time; the display still sleeps. If the Mac sleeps
anyway, for example with the lid closed, runs it missed follow the lateness rule above.

Logs go to `~/Library/Logs/hueathome.log`. The service runs while you are logged in, so on a
headless Mac turn on automatic login. macOS allows that only with FileVault (disk encryption) off, and
whoever starts the computer is then logged in as you. To keep FileVault on, log in yourself after each
restart instead.

Nothing trims that log. At the default `LOG_LEVEL` it gets a line, with the time, for every change made
from the page, and it names the bridge's address, the full path of the data folder and, with the default
`HOST`, this computer's name and Tailscale address, so read it through before you share it.
`LOG_LEVEL=warn` keeps only problems: those still name the bridge's address, and the addresses to open
are no longer printed at startup.

The service runs with the `PORT`, `HOST`, `DATA_DIR` and `LOG_LEVEL` given to the install command, e.g.
`HOST=100.x.y.z npm run service:install`. Every install starts afresh, so give them again each time you
run it: a setting you leave out goes back to its default. The one exception is `ZIGBEE_PORT`, which is kept
from the last install, so that a plain `npm run service:install` never turns off the bulbs on the
stick; `ZIGBEE_PORT= npm run service:install` does. With Zigbee on, the service runs on Homebrew's Node
24 if your usual Node is not one the Zigbee packages support. The install prints both.

## Develop

```sh
npm install            # dev tools only; the server itself has no dependencies
npm run demo           # the page against a fake bridge, on http://localhost:8788
npm run check          # lint, format check and tests
npm run check:zigbee   # the Zigbee add-on's own tests, on Node 24 after npm run zigbee:install
```

The dev tools need a newer Node.js than the server does: 22.22.2 or later in the 22 line, 24.15 or
later in the 24 line, or 26 and up (the range jsdom supports).

`npm run demo -- unpaired` shows the first-run pairing screen and `npm run demo -- broken` shows an
unreachable bridge. The demo prints the fake bridge's address (`bridge=127.0.0.1:<port>`) to type in. A
fake bridge has no link button to press, so in the unpaired demo the first **Pair** answers with the
"press the link button" message and the second one pairs.

How the code is organised, and the rules it follows, are in [CLAUDE.md](CLAUDE.md).

## Licence

MIT. See [LICENSE](LICENSE).
