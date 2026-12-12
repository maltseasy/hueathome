import { Power } from '@carbon/icons-react';
import { Button } from '@carbon/react';
import { act, isLight, isLit } from './api.js';
import { useHeld } from './controls.jsx';
import './home.scss';
import { doing } from './Humidifier.jsx';
import { cx } from './look.jsx';
import { SensorTile, Tile } from './Tile.jsx';

const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });

/** "Off", "On", "All 3 on" or "2 of 5 on". */
function count(lights) {
  const on = lights.filter(isLit).length;
  if (on === 0) return 'Off';
  if (on < lights.length) return `${on} of ${lights.length} on`;
  return on === 1 ? 'On' : `All ${on} on`;
}

/** The whole home in a few words: "11 of 13 lights on", "All 13 lights on" or "All off". */
function summary(lights) {
  const on = lights.filter(isLit).length;
  if (on === 0) return 'All off';
  if (on < lights.length) return `${on} of ${lights.length} lights on`;
  return on === 1 ? '1 light on' : `All ${on} lights on`;
}

/**
 * A room: the room itself as a big tile, a tile for each of its lights, sensors and humidifiers, and on a line
 * at the end the ones that are not answering. A room with one light is that light. Without an id (or without a light),
 * its name as a heading over its tiles: the devices in no room.
 */
function Room({ id, name, devices, presence, open, picked }) {
  const lights = devices.filter(isLight).sort(byName);
  const sensors = devices.filter((device) => device.kind === 'sensor').sort(byName);
  const humidifiers = devices.filter((device) => device.kind === 'humidifier').sort(byName);
  const here = lights.filter((light) => light.reachable);
  const only = id && lights.length === 1 ? lights[0] : null;
  const away = [...lights, ...humidifiers].filter((each) => !each.reachable && each !== only);
  const say = here.length === 0 && lights.length > 0 ? 'Not answering' : count(here);
  // A humidifier has a tile like a light's, but no room's power switches it.
  const others = [...(only ? [] : here), ...humidifiers.filter((each) => each.reachable)];
  // A sensor first, under its room: what it sees is the room's news. It takes two places in the grid.
  const tiles = [
    ...sensors.map((sensor) => (
      <SensorTile
        key={sensor.id}
        sensor={sensor}
        offAfterMs={here.some(isLit) && presence?.offAfterMs}
        onOpen={() => open({ device: sensor.id })}
        picked={picked === sensor.id}
      />
    )),
    ...others.map((device) => (
      <Tile
        key={device.id}
        name={device.name}
        about={device.kind === 'humidifier' ? doing(device) : device.model}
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
          about={only ? `${only.name} · ${say}` : say}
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
  const all = tops.filter((device) => device.kind === 'light' && device.reachable);
  const rooms = snap.groups.map((room) => ({ ...room, devices: of(room) }));
  // Held: the button says what was asked at once, then what the lights say.
  const [any, hold] = useHeld(all.some(isLit));
  const every = (on) => {
    hold(on);
    act({ group: 'all', set: { on } });
  };
  return (
    <>
      <div className="page-head">
        <h1>Home</h1>
        <div className="home-head__actions">
          <Button
            kind="ghost"
            className={cx(picked === 'all' && 'picked')}
            onClick={() => open({ group: 'all' })}
          >
            {summary(all)}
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
      </div>
      <div className="home-rooms">
        {rooms
          .filter((room) => room.devices.length > 0)
          .map(({ id, name, devices, presence }) => (
            <Room key={id} {...{ id, name, devices, presence, open, picked }} />
          ))}
        {loose.length > 0 && <Room name="Not in a room" devices={loose} open={open} picked={picked} />}
      </div>
    </>
  );
}
