import fs from 'node:fs';
import { EventSource } from 'eventsource';
import PQueue from 'p-queue';
import { Agent, fetch } from 'undici';
import { fail, hexToXy, kelvinToHex, xyToHex } from '../color.js';

/** Signify's own roots: a bridge's certificate must chain to one and carry the bridge id as its name. */
const ROOTS = fs
  .readFileSync(new URL('./signify-roots.pem', import.meta.url), 'utf8')
  .match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g);
const REQUEST_MS = 5000;
/** The event stream gives up for good on an HTTP error, so it is looked at this often and reopened. */
const WATCH_MS = 30_000;
const PAIR = { name: 'pair', label: 'Pair', fields: [{ name: 'ip', label: 'Bridge IP address' }] };
const SEARCH = { name: 'search', label: 'Search for lights' };
const UNPAIR = { name: 'unpair', label: 'Unpair', confirm: 'Unpair the Hue bridge?' };
const effectName = (effect) => (effect === 'no_effect' ? 'none' : effect);
const effectOf = (light) => light.effects_v2?.status?.effect ?? light.effects?.status ?? 'no_effect';

/** Philips Hue through the bridge's v2 API over verified HTTPS, with its event stream for live state. */
export function hueDriver({ config, save, log }) {
  const queue = new PQueue({ interval: 100, intervalCap: 1 }); // Signify: about ten light commands a second
  const resources = new Map();
  let report, changed, agent, stream, watch;
  let reachable = false;

  /** Accepts only a certificate from Signify whose name is this bridge's id. */
  const verified = (bridgeId, seen = () => {}) =>
    new Agent({
      connect: {
        ca: ROOTS,
        servername: bridgeId?.toLowerCase(),
        checkServerIdentity: (_host, cert) => {
          seen(cert.subject?.CN);
          const wrong = bridgeId && cert.subject?.CN?.toLowerCase() !== bridgeId.toLowerCase();
          return wrong ? new Error('That is not your Hue bridge') : undefined;
        },
      },
    });

  async function call(path, { method = 'GET', body, bridge = config.hue, dispatcher = agent } = {}) {
    const base = bridge.ip.startsWith('http') ? bridge.ip : `https://${bridge.ip}`;
    const headers = { 'content-type': 'application/json' };
    if (bridge.username) headers['hue-application-key'] = bridge.username;
    const signal = AbortSignal.timeout(REQUEST_MS);
    const res = await fetch(base + path, {
      method,
      headers,
      dispatcher,
      signal,
      body: body && JSON.stringify(body),
    });
    const json = await res.json();
    const refusal = json.errors?.[0]?.description ?? (res.ok ? null : `HTTP ${res.status}`);
    // What the bridge answers for a lamp it has lost, most often one without power.
    if (/communication issues/.test(refusal))
      throw fail(
        504,
        'device_unreachable',
        'The Hue bridge cannot reach this light. Check that it has power.',
      );
    if (refusal) throw fail(502, 'device_refused', `The Hue bridge said: ${refusal}`);
    return json;
  }

  function setReachable(now, err) {
    if (now !== reachable)
      log[now ? 'info' : 'warn']({ error: err?.message }, now ? 'Hue bridge answers' : 'Hue bridge is away');
    reachable = now;
    changed();
  }

  /** The Zigbee radio a light is on: its owner's. */
  function radio(light) {
    const owner = resources.get(light.owner?.rid) ?? {};
    const link = resources.get(
      owner.services?.find((service) => service.rtype === 'zigbee_connectivity')?.rid,
    );
    // Some firmware adds the endpoint to the address ("...:77-0b"), which is no part of it.
    const mac = String(link?.mac_address).replace(/-.*$/, '').replaceAll(':', '').toLowerCase();
    return { owner, link, mac };
  }

  /** One light as a device: its owner's name, its Zigbee address, what it can do and what it shows. */
  function sighting(light) {
    const { owner, link, mac } = radio(light);
    const known = /^[0-9a-f]{16}$/.test(mac);
    // A fixture with more lights than one (up and down, spots) has one radio for them all: its address
    // would make them one device, so each is known by its own id and name only.
    const lights = [...resources.values()].filter((each) => each.type === 'light' && radio(each).mac === mac);
    const shared = known && lights.length > 1;
    const capabilities = { on: { type: 'boolean' } };
    const state = { on: light.on?.on === true };
    const white = light.color_temperature;
    if (light.dimming) {
      capabilities.brightness = { type: 'number', min: 1, max: 100, unit: '%' };
      state.brightness = Math.min(100, Math.max(1, Math.round(light.dimming.brightness)));
      if (white?.mirek_schema) {
        const { mirek_minimum: least, mirek_maximum: most } = white.mirek_schema;
        capabilities.kelvin = {
          type: 'number',
          min: Math.ceil(1e6 / most),
          max: Math.floor(1e6 / least),
          unit: 'K',
        };
        state.kelvin = white.mirek_valid && white.mirek ? Math.round(1e6 / white.mirek) : null;
      }
      const xy = light.color?.xy;
      capabilities.color = xy ? { type: 'color' } : { type: 'color', access: 'r' };
      state.color = state.kelvin || !xy ? kelvinToHex(state.kelvin ?? 2700) : xyToHex(xy.x, xy.y);
      const effects = light.effects_v2?.action?.effect_values ?? light.effects?.effect_values ?? [];
      if (effects.length > 1) {
        capabilities.effect = { type: 'enum', values: [...new Set(['none', ...effects.map(effectName)])] };
        state.effect = effectName(effectOf(light));
      }
    }
    return {
      nativeId: light.id,
      address: known && !shared ? `zigbee:${mac}` : null,
      name: (shared && light.metadata?.name) || owner.metadata?.name || light.metadata?.name || 'Light',
      kind: light.dimming ? 'light' : 'plug',
      model: [owner.product_data?.product_name, owner.product_data?.model_id].filter(Boolean).join(' · '),
      parent: null,
      reachable: link ? link.status === 'connected' : true,
      capabilities,
      state,
    };
  }

  async function load() {
    const { data } = await call('/clip/v2/resource');
    // A light the bridge lists no longer (deleted in the Hue app) is not answering here either. It is said
    // first: a light paired again under a new id, on the same radio, then takes its device over.
    const gone = [...resources.values()]
      .filter((each) => each.type === 'light' && !data.some((resource) => resource.id === each.id))
      .map((light) => ({ ...sighting(light), reachable: false }));
    resources.clear();
    for (const resource of data) resources.set(resource.id, resource);
    setReachable(true);
    report([...gone, ...data.filter((resource) => resource.type === 'light').map(sighting)]);
  }

  /** The bridge sends the fields that changed: they are folded in, and the lights they alter are reported. */
  function onEvents(events) {
    const touched = new Set();
    for (const { type, data } of events) {
      if (type !== 'update') return load().catch((err) => setReachable(false, err)); // added or deleted
      for (const item of data) {
        const known = resources.get(item.id);
        if (!known) continue;
        for (const [key, value] of Object.entries(item)) {
          const nested = value && typeof value === 'object' && !Array.isArray(value);
          known[key] = nested ? { ...known[key], ...value } : value;
        }
        const owner = resources.get(known.type === 'device' ? known.id : known.owner?.rid);
        if (known.type === 'light') touched.add(known.id);
        else
          for (const service of owner?.services ?? [])
            if (service.rtype === 'light') touched.add(service.rid);
      }
    }
    report([...touched].filter((id) => resources.has(id)).map((id) => sighting(resources.get(id))));
  }

  function listen() {
    stream?.close();
    if (!config.hue) return;
    agent = verified(config.hue.bridgeId);
    const base = config.hue.ip.startsWith('http') ? config.hue.ip : `https://${config.hue.ip}`;
    const headers = { 'hue-application-key': config.hue.username };
    stream = new EventSource(`${base}/eventstream/clip/v2`, {
      fetch: (url, init) =>
        fetch(url, { ...init, dispatcher: agent, headers: { ...init.headers, ...headers } }),
    });
    // Every (re)connection starts from a full read, so nothing missed while away is lost.
    stream.onopen = () => load().catch((err) => setReachable(false, err));
    // A stream that ends is not a bridge that is away: an idle one is cut after five minutes and reopens.
    // The bridge is away only when it does not answer a read either, and the stream is not back by then.
    stream.onerror = (err) =>
      load().catch(() => stream.readyState !== EventSource.OPEN && setReachable(false, err));
    stream.onmessage = ({ data }) => onEvents(JSON.parse(data));
  }

  const actions = {
    /** Pairs after the link button was pressed, or follows the same bridge to a new address without it. */
    async pair({ ip }) {
      if (!/^[\w.:[\]-]+$/.test(ip ?? '')) throw fail(400, 'bad_request', "Enter the bridge's IP address.");
      let presented;
      const bridge = { ip };
      const dispatcher = verified(null, (name) => (presented = name));
      const { bridgeid: bridgeId } = await call('/api/config', { bridge, dispatcher }).catch((err) => {
        if (err.statusCode) throw err;
        const message = 'No Hue bridge answered there. Check the address, and that the bridge has power.';
        throw fail(502, 'device_unreachable', message);
      });
      if (!bridgeId || presented?.toLowerCase() !== bridgeId.toLowerCase()) {
        throw fail(502, 'device_refused', 'That address did not prove it is a Hue bridge.');
      }
      if (config.hue?.bridgeId === bridgeId) config.hue.ip = ip;
      else {
        const [answer] = await call('/api', {
          method: 'POST',
          body: { devicetype: 'hueathome#server' },
          bridge,
          dispatcher,
        });
        if (!answer?.success) {
          throw fail(
            409,
            'conflict',
            'Press the round link button on the bridge, then try again within 30 seconds.',
          );
        }
        config.hue = { ip, username: answer.success.username, bridgeId };
        log.info('Paired with a Hue bridge');
      }
      await save();
      listen();
    },
    search: () => call(`/api/${config.hue.username}/lights`, { method: 'POST' }),
    async unpair() {
      delete config.hue;
      stream?.close();
      reachable = false;
      await save();
    },
  };

  async function set(nativeId, change) {
    const light = resources.get(nativeId);
    if (light?.type !== 'light')
      throw fail(502, 'device_refused', 'The Hue bridge no longer lists this light.');
    const body = { dynamics: { duration: change.transitionMs ?? 200 } };
    if (change.on !== undefined) body.on = { on: change.on };
    if (change.brightness !== undefined) body.dimming = { brightness: change.brightness };
    if (change.kelvin !== undefined) {
      const { mirek_minimum: least = 153, mirek_maximum: most = 500 } =
        light.color_temperature?.mirek_schema ?? {};
      body.color_temperature = { mirek: Math.min(most, Math.max(least, Math.round(1e6 / change.kelvin))) };
    }
    if (change.color !== undefined) body.color = { xy: hexToXy(change.color) };
    // A colour sent while an effect runs would not show, so the effect ends with it.
    const ends = effectOf(light) !== 'no_effect' && (body.color || body.color_temperature);
    const effect = change.effect ? change.effect.replace(/^none$/, 'no_effect') : ends ? 'no_effect' : null;
    if (effect)
      Object.assign(
        body,
        light.effects_v2 ? { effects_v2: { action: { effect } } } : { effects: { effect } },
      );
    await queue.add(() => call(`/clip/v2/resource/light/${nativeId}`, { method: 'PUT', body }));
  }

  return {
    id: 'hue',
    name: 'Philips Hue',
    actions,
    set,
    /** Deletes the light on the bridge, unless the bridge is away or has already lost it. */
    async remove(nativeId) {
      const owner = reachable && resources.get(nativeId)?.owner?.rid;
      resources.delete(nativeId); // so the bridge's deletion is not taken for a light gone away
      if (owner) await call(`/clip/v2/resource/device/${owner}`, { method: 'DELETE' });
    },
    status() {
      if (!config.hue) {
        const message = 'Press the round button on the Hue bridge, then enter its IP address here.';
        return { status: 'setup', message, actions: [PAIR] };
      }
      if (reachable) return { status: 'ok', message: null, actions: [SEARCH, UNPAIR] };
      const message = 'The Hue bridge is not answering. If its address changed, enter the new one.';
      return { status: 'unreachable', message, actions: [PAIR] };
    },
    async start(onReport, onChanged) {
      [report, changed] = [onReport, onChanged];
      listen();
      watch = setInterval(() => stream?.readyState === EventSource.CLOSED && listen(), WATCH_MS);
    },
    async stop() {
      clearInterval(watch);
      stream?.close();
    },
  };
}
