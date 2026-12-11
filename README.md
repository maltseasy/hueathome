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

Built to grow beyond Hue: on the server each brand is a self-contained driver, and the page builds a
light's controls, and its brand's setup card, from what the driver reports. Scripts can use the same
HTTP API the page uses: see [docs/api.md](docs/api.md).

## Requirements

- Node.js 22 or newer
- A Philips Hue Bridge on the same network as this computer
- [Tailscale](https://tailscale.com) on this computer and on the devices you want to control from

## Run it

```sh
npm start
```

Then open `http://<this-computer's-tailscale-name>:8787` from any device on your tailnet (the server
prints the exact addresses when it starts). The first time, type the bridge's IP address (the Hue app
shows it in its settings, with your bridge's details), press the link button on the bridge and tap
**Pair**.

Each tab has its own address: add `#automations` or `#settings` to open the page on that tab, and a
reload stays on the tab you were on.

If the router later gives the bridge a new address, the page says it can't reach the bridge: type the new
address there and tap **Use this address**. The server checks that the bridge at that address is the
one it paired with and keeps using its key, so there is no button to press. (A pairing made by an older
version learns which bridge it is the first time the bridge accepts its key; until then, a new
address means pressing the link button again.)

| Variable    | Default   | Meaning                                      |
| ----------- | --------- | -------------------------------------------- |
| `PORT`      | `8787`    | Port to listen on                            |
| `HOST`      | `0.0.0.0` | Address to listen on                         |
| `DATA_DIR`  | `./data`  | Where the pairing, names and rooms are saved |
| `LOG_LEVEL` | `info`    | `debug`, `info`, `warn`, `error` or `silent` |

## Security

There is no login. By default the server listens on every network interface, so anyone on your home
network or tailnet can open the page and use its API to do everything it offers: control, rename and add lights,
forget the bridge pairing and pair again. Pairing sends requests to whatever address is given, so they can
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
this server, so treat the file like a password.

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
run it: a setting you leave out goes back to its default.

## iPhone app

`ios/` holds a small native app for an iPhone on your tailnet. Home is native: the summary and
**All off**, rooms, zones and tiles with power and brightness, scene chips with **Save scene** and
**Stop**, and the sheet behind **…** with brightness, the colour wheel, white and a room's **Lights
to change** chips. Everything else stays in the web page, which the app opens inside itself:
**Automations** and **Rooms, lights and bridges** from the gear, and **More in the web page** at the
foot of a sheet for loops, gradients, names and a room's scenes.

It is not in the App Store: you build it on a Mac and put it on your own iPhone. You need Xcode 27 or
newer, an iPhone on iOS 18 or newer with Tailscale on, and an Apple Account (a free one will do).

1. In Xcode, open **Settings › Apple Accounts**, add your Apple Account, then **Manage
   Certificates… › + › Apple Development**.
2. Find your team id: the ten letters and digits after `OU=` in

   ```sh
   security find-certificate -c "Apple Development" -p | openssl x509 -noout -subject
   ```

3. Tell the build who signs the app. Copy the example and put your team id and a prefix of your own
   in the copy, which git ignores:

   ```sh
   cp ios/Config/Local.xcconfig.example ios/Config/Local.xcconfig
   ```

4. Connect the iPhone by cable and unlock it. Open `ios/HueAtHome.xcodeproj`, choose the iPhone at the
   top of the window and press **Run**. The first time, the iPhone asks to trust this Mac and to turn
   on **Developer Mode** (Settings › Privacy & Security), and with a free account to trust your
   certificate as well (Settings › General › VPN & Device Management).
5. In the app, type the name or address of the computer that runs the server, as Tailscale shows it
   (for example `mac-mini`), and tap **Connect**.

Installed with a free Apple Account the app stops opening after 7 days: run it from Xcode again to
renew it. With a paid developer membership it lasts a year.

The app keeps one thing on the phone, the server's address, and talks only to that address. Like the
page it uses plain HTTP, so it switches off iOS's rule against unencrypted connections for itself;
there is no key or login to keep, because the server has none.

## Develop

```sh
npm install      # dev tools only; the server itself has no dependencies
npm run demo     # the page against a fake bridge, on http://localhost:8788
npm run check    # lint, format check and tests
```

The iPhone app has its own tests, which run in the Simulator. Its UI tests drive the app against the
demo server and skip themselves when it is not running:

```sh
npm run demo     # in another terminal
xcodebuild test -project ios/HueAtHome.xcodeproj -scheme HueAtHome \
  -destination 'platform=iOS Simulator,name=iPhone 17' -derivedDataPath ios/build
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
