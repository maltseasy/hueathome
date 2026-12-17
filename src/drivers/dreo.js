import { DreoClient, DreoValidationError } from '@mehrwiedu/dreo-api';
import { fail } from '../color.js';

/** How often Dreo is asked how each humidifier is: whether it is online, which no report says. */
const REFRESH_MS = 60_000;
/** Dreo's own numbers for the modes are their places here. */
const MODES = ['manual', 'auto', 'sleep'];
/** The humidifiers whose controls the library knows (the HM311S is DR-HHM001S). */
const HUMIDIFIERS = ['DR-HHM001S', 'DR-HHM003S', 'DR-HHM021S']; // HM311S, HM713S/813S, HM311S 2nd gen
const SIGN_IN = {
  name: 'signIn',
  label: 'Sign in',
  fields: [
    { name: 'email', label: 'Dreo email' },
    { name: 'password', label: 'Dreo password', secret: true },
  ],
};
export const CAPABILITIES = {
  on: { type: 'boolean' },
  mode: { type: 'enum', values: MODES },
  targetHumidity: { type: 'number', min: 30, max: 90, unit: '%' },
  mist: { type: 'number', min: 1, max: 6 },
  humidity: { type: 'number', unit: '%', label: 'Humidity', access: 'r' },
  tankEmpty: { type: 'boolean', label: 'Tank empty', access: 'r' },
};
/** Dreo answered and refused the email and password, as against not being reached. */
const refused = (err) => /login failed|^HTTP 40[01]\b/i.test(err.message);
/** A command the humidifier cannot take as it is (mist outside Manual, say) answers with what to do. */
const refuse = (message) => (err) => {
  throw err instanceof DreoValidationError ? fail(409, 'conflict', message ?? err.message) : err;
};

/**
 * Dreo humidifiers through Dreo's cloud, the way its app reaches them: a sign-in, then one WebSocket that
 * carries what they report and the commands (the library @mehrwiedu/dreo-api). `config.dreo` holds the
 * account's email and password, which is what Dreo signs in with; the password is never logged.
 */
export function dreoDriver({ config, save, log, login = DreoClient.login, refreshMs = REFRESH_MS }) {
  let client, report, changed, timer;
  let trouble = null; // 'refused' or 'away' while there is no client
  let line = Promise.resolve(); // the library waits for one answer at a time: commands go one by one
  const online = new Map(); // serial number -> whether Dreo last said it is there
  // The library's own lines go to debug: they carry what devices send, and it retries every few seconds.
  const logger = { info: (line) => log.debug(line), warn: (line) => log.debug(line) };
  const signIn = (account) => login({ ...account, region: 'us', logger });

  const humidifiers = () => client?.getDevices().filter((device) => HUMIDIFIERS.includes(device.model)) ?? [];

  /** A humidifier as a device: Dreo's keys in plain words, and the target of the mode it is in. */
  function sighting(device) {
    const raw = device.state.raw;
    return {
      nativeId: device.sn,
      address: `dreo:${device.sn}`,
      name: device.name,
      kind: 'humidifier',
      model: `Dreo ${device.model}`,
      parent: null,
      reachable: online.get(device.sn) === true,
      capabilities: CAPABILITIES,
      state: {
        on: raw.poweron === true,
        mode: MODES[raw.mode] ?? null,
        targetHumidity: raw.mode === 2 ? raw.rhsleeplevel : raw.rhautolevel,
        // Outside Manual the humidifier turns its own mist up and down every half minute: no state to show,
        // and nothing for the history.
        mist: MODES[raw.mode] === 'manual' ? raw.foglevel : null,
        humidity: raw.rh,
        tankEmpty: raw.wrong === 1,
      },
    };
  }

  const tell = () => report(humidifiers().map(sighting));

  /** Dreo no longer takes the saved password: it is not tried again until someone signs in anew. */
  function shutOut(err) {
    log.warn({ error: err.message }, 'Dreo no longer accepts the saved password');
    client?.disconnect();
    client = null;
    trouble = 'refused';
    changed();
  }

  /** Asks Dreo how each humidifier is; a report missed while the connection was down is caught up too. */
  async function refresh() {
    for (const device of humidifiers()) {
      let answer = null;
      try {
        answer = await client.getDeviceState(device.sn); // signs in again by itself when the token is old
      } catch (err) {
        if (refused(err)) return shutOut(err);
      }
      const mixed = answer?.data?.mixed;
      const raw =
        mixed && Object.fromEntries(Object.entries(mixed).map(([key, value]) => [key, value.state]));
      if (raw) device.applyReport(raw);
      const there = Boolean(raw) && raw.connected !== false;
      if (online.has(device.sn) && online.get(device.sn) !== there)
        log[there ? 'info' : 'warn'](
          { device: device.name },
          there ? 'Humidifier answers' : 'Humidifier is away',
        );
      online.set(device.sn, there);
    }
    tell();
  }

  /** Takes a signed-in client in place of the one before. */
  async function use(fresh) {
    client?.disconnect();
    client = fresh;
    trouble = null;
    log.info('Signed in to Dreo');
    const others = client.getDevices().filter((device) => !HUMIDIFIERS.includes(device.model));
    if (others.length) log.info({ models: others.map((device) => device.model) }, 'Dreo devices left out');
    changed();
    client.onDeviceStateChanged(tell);
    client.onDeviceDiscovered(tell);
    await refresh();
  }

  /** Signs in with the saved account until Dreo answers; a refused password waits for a new sign-in. */
  async function keepSignedIn() {
    if (!config.dreo || client || trouble === 'refused') return;
    try {
      await use(await signIn(config.dreo));
    } catch (err) {
      const now = refused(err) ? 'refused' : 'away';
      if (now !== trouble) log.warn({ error: err.message }, 'Could not sign in to Dreo');
      trouble = now;
      changed();
    }
  }

  function set(sn, change) {
    const done = line.then(() => send(sn, change));
    line = done.catch(() => {});
    return done;
  }

  async function send(sn, change) {
    const device = client?.getDevice(sn);
    if (!device) throw fail(503, 'device_unreachable', 'Dreo is not signed in.');
    if (change.on !== undefined) await device.setPower(change.on).catch(refuse());
    if (change.mode !== undefined) {
      const mode = MODES.indexOf(change.mode);
      await device.setHumidifierMode(mode).catch(refuse());
      device.applyReport({ mode }); // what follows is checked against the mode
    }
    const target =
      MODES[device.state.mode] === 'sleep'
        ? (value) => device.setHumidifierSleepTargetHumidity(value)
        : (value) => device.setHumidifierAutoTargetHumidity(value);
    if (change.targetHumidity !== undefined)
      await target(change.targetHumidity).catch(
        refuse('A target humidity is for Auto or Sleep. Choose one first.'),
      );
    if (change.mist !== undefined)
      await device
        .setHumidifierFogLevel(change.mist)
        .catch(refuse('Mist is set in Manual. Choose Manual first.'));
  }

  const actions = {
    async signIn({ email, password }) {
      const account = { email: String(email ?? '').trim(), password: String(password ?? '') };
      if (!account.email || !account.password)
        throw fail(400, 'bad_request', 'Enter the email and password you sign in to the Dreo app with.');
      const fresh = await signIn(account).catch((err) => {
        log.warn({ error: err.message }, 'Could not sign in to Dreo');
        if (refused(err)) throw fail(401, 'unauthorized', 'Dreo did not accept that email and password.');
        throw fail(502, 'device_unreachable', 'Dreo is not answering. Check the internet connection.');
      });
      config.dreo = account;
      await save();
      await use(fresh);
    },
  };

  return {
    id: 'dreo',
    name: 'Dreo',
    actions,
    set,
    status() {
      if (!config.dreo) {
        const message = 'Sign in with the email and password of the Dreo app to add its humidifiers.';
        return { status: 'setup', message, actions: [SIGN_IN] };
      }
      if (trouble === 'refused') {
        const message = 'Dreo no longer accepts the saved password. Sign in again.';
        return { status: 'setup', message, actions: [SIGN_IN] };
      }
      if (!client) return { status: 'unreachable', message: 'Dreo is not answering.', actions: [SIGN_IN] };
      return { status: 'ok', message: null, actions: [] };
    },
    async start(onReport, onChanged) {
      [report, changed] = [onReport, onChanged];
      timer = setInterval(() => (client ? refresh() : keepSignedIn()).catch(() => {}), refreshMs);
      keepSignedIn();
    },
    async stop() {
      clearInterval(timer);
      client?.disconnect();
    },
  };
}
