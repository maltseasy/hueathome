import { Power, Settings as SettingsIcon } from '@carbon/icons-react';
import { Button } from '@carbon/react';
import { act, byName, clock, count, isLight, isLit, offTimers, onlyLight } from './api.js';
import { useHeld } from './controls.jsx';
import './home.scss';
import { doing } from './Humidifier.jsx';
import { cx } from './look.jsx';
import { SensorTile, Tile } from './Tile.jsx';

/** The whole home in a few words: "11 of 13 lights on", "All 13 lights on" or "No lights on". */
function summary(lights) {
  const on = lights.filter(isLit).length;
  if (on === 0) return 'No lights on';
  if (on < lights.length) return `${on} of ${lights.length} lights on`;
  return on === 1 ? '1 light on' : `All ${on} lights on`;
}

/** Under a humidifier's name: what it is doing, or what it is where the tile says "Off" already. On with an
 *  empty tank the tile says "Add water" itself, which leaves the humidity. */
const about = (device) => {
  if (device.kind !== 'humidifier') return device.model;
  const { tankEmpty, humidity } = device.state;
  if (tankEmpty && isLit(device)) return humidity === undefined ? device.model : `Humidity ${humidity}%`;
  const words = doing(device);
  return words === 'Off' ? device.model : words;
};

/** "Off at 23:45" while a timer will switch one of `ids` off. */
const offAt = (automations, ...ids) => {
  const [timer] = offTimers(automations, ...ids);
  return timer && `Off at ${clock(timer.when.at)}`;
};

/**
 * A room: the room itself as a big tile, a tile for each of its lights, sensors and humidifiers, and on a line
 * at the end the ones that are not answering. A room with one light that answers, or one light in all, is that
 * light. Without an id (or without a light), its name as a heading over its tiles: the devices in no room.
 */
function Room({ id, name, devices, presence, automations, open, picked }) {
  const lights = devices.filter(isLight).sort(byName);
  const sensors = devices.filter((device) => device.kind === 'sensor').sort(byName);
  const humidifiers = devices.filter((device) => device.kind === 'humidifier').sort(byName);
  const here = lights.filter((light) => light.reachable);
  const only = id && onlyLight(lights);
  const away = [...lights, ...humidifiers].filter((each) => !each.reachable && each !== only);
  const say = count(lights);
  // An off tile says "Off" at its top: under its name it then says which light it is, or how many.
  const which = only ? only.name : `${here.length} lights`;
  // A timer for the room, or for its one light, is said on the room's tile.
  const until = id && offAt(automations, id, only?.id);
  // One light that is on needs no "On" beside when it goes off.
  const named = say === 'Off' || (say === 'On' && until);
  const under = named ? which : only ? `${only.name} · ${say}` : say;
  // A humidifier has a tile like a light's, but no room's power switches it.
  const others = [...(only ? [] : here), ...humidifiers.filter((each) => each.reachable)];
  // A sensor first, under its room: what it sees is the room's news. It takes two places in the grid.
  const tiles = [
    ...sensors.map((sensor) => (
      <SensorTile
        key={sensor.id}
        sensor={sensor}
        offAfterMs={here.some(isLit) && presence?.offAfterMs}
        off={here.length > 0 && !here.some(isLit) ? presence : undefined}
        onOpen={() => open({ device: sensor.id })}
        picked={picked === sensor.id}
      />
    )),
    ...others.map((device) => (
      <Tile
        key={device.id}
        name={device.name}
        about={(isLight(device) && offAt(automations, device.id)) || about(device)}
        lights={[device]}
        dims={Boolean(device.capabilities.brightness)}
        set={(set) => act({ device: device.id, set })}
        onOpen={() => open({ device: device.id })}
        picked={picked === device.id}
      />
    )),
  ];
  const places = 2 * sensors.length + others.length;
  return (
    <section className={cx('home-room', places > 4 && 'wide')} aria-label={name}>
      {id && lights.length > 0 ? (
        <Tile
          big
          name={name}
          about={[under, until].filter(Boolean).join(' · ')}
          lights={here}
          dims={here.some((light) => light.capabilities.brightness)}
          set={(set) => act({ group: id, set })}
          onOpen={() => open(only ? { device: only.id } : { group: id })}
          picked={picked === (only?.id ?? id)}
        />
      ) : (
        <h2 className="home-room__name">{name}</h2>
      )}
      {tiles.length > 0 && <div className="home-room__tiles">{tiles}</div>}
      {away.length > 0 && (
        <div className="home-room__away">
          <span className="helper">Not answering</span>
          {away.map((light) => (
            <Button
              key={light.id}
              kind="ghost"
              size="sm"
              className={cx(picked === light.id && 'picked')}
              onClick={() => open({ device: light.id })}
            >
              {light.name}
            </Button>
          ))}
        </div>
      )}
    </section>
  );
}

/** Every room with its lights and sensors, then what is in no room. */
export function Home({ snap, open, picked }) {
  const tops = snap.devices.filter((device) => !device.parent);
  const of = (room) => tops.filter((device) => room.deviceIds.includes(device.id));
  const loose = tops.filter((device) => !snap.groups.some((room) => room.deviceIds.includes(device.id)));
  const lamps = tops.filter((device) => device.kind === 'light');
  const all = lamps.filter((device) => device.reachable);
  const rooms = snap.groups.map((room) => ({ ...room, devices: of(room) }));
  // Held: the button says what was asked at once, then what the lights say.
  const [any, hold, sent] = useHeld(all.some(isLit));
  const every = (on) => {
    hold(on);
    sent(act({ group: 'all', set: { on } }));
  };
  return (
    <>
      <div className="page-head">
        <h1>Home</h1>
        {lamps.length > 0 && (
          <div className="home-head__actions">
            <Button
              kind="ghost"
              className={cx(picked === 'all' && 'picked')}
              onClick={() => open({ group: 'all' })}
            >
              {/* A timer for all lights has no tile: it is said here, where their panel opens. */}
              {[summary(all), offAt(snap.automations, 'all')].filter(Boolean).join(' · ')}
            </Button>
            {any ? (
              <Button kind="secondary" renderIcon={Power} onClick={() => every(false)}>
                All off
              </Button>
            ) : (
              <Button kind="primary" renderIcon={Power} onClick={() => every(true)}>
                All on
              </Button>
            )}
          </div>
        )}
      </div>
      {snap.groups.length === 0 && !tops.some(isLight) && (
        <div className="home-empty">
          <p>No rooms yet. Connect a bridge or a lamp in Settings.</p>
          <Button href="#settings" renderIcon={SettingsIcon}>
            Open Settings
          </Button>
        </div>
      )}
      <div className="home-rooms">
        {rooms
          .filter((room) => room.devices.length > 0)
          .map(({ id, name, devices, presence }) => (
            <Room
              key={id}
              automations={snap.automations}
              {...{ id, name, devices, presence, open, picked }}
            />
          ))}
        {loose.length > 0 && (
          <Room name="Not in a room" devices={loose} {...{ open, picked }} automations={snap.automations} />
        )}
      </div>
    </>
  );
}
