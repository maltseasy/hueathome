# hueathome

Control your home's lights from any device on your tailnet. A small server runs on a computer at
home, talks to your Philips Hue Bridge over the local network, and serves a web page with your rooms
and lights: power, brightness, colour and colour temperature.

Built to grow beyond Hue: each brand is a self-contained driver.

## Requirements

- Node.js 22 or newer
- A Philips Hue Bridge on the same network as this computer
- [Tailscale](https://tailscale.com) on this computer and on the devices you want to control from

## Run it

```sh
npm start
```

Then open `http://<this-computer's-tailscale-name>:8787` from any device on your tailnet (the server
prints the exact addresses when it starts). The first time, press the link button on the bridge and tap
**Pair**.

The server listens on every network interface and has no login, so anyone on your home network or
tailnet can control the lights. Set `HOST` to this computer's Tailscale IP to limit it to the tailnet.

| Variable    | Default   | Meaning                                      |
| ----------- | --------- | -------------------------------------------- |
| `PORT`      | `8787`    | Port to listen on                            |
| `HOST`      | `0.0.0.0` | Address to listen on                         |
| `DATA_DIR`  | `./data`  | Where the bridge pairing is saved            |
| `LOG_LEVEL` | `info`    | `debug`, `info`, `warn`, `error` or `silent` |

## Develop

```sh
npm install      # dev tools only; the server itself has no dependencies
npm run demo     # the page against a fake bridge, on http://localhost:8788
npm run check    # lint, format check and tests
```

`npm run demo -- unpaired` shows the first-run pairing screen and `npm run demo -- broken` shows an
unreachable bridge.

How the code is organised, and the rules it follows, are in [CLAUDE.md](CLAUDE.md).
