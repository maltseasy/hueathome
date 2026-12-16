import { Power, Settings as SettingsIcon } from '@carbon/icons-react';
import { Button } from '@carbon/react';
import { act, byName, count, isLight, isLit, onlyLight } from './api.js';
import { useHeld } from './controls.jsx';
import './home.scss';
import { cx } from './look.jsx';
import { News, offAt, Tile, Tiles } from './Tile.jsx';

/** The whole home in a few words: "11 of 13 lights on", "All 13 lights on" or "No lights on". */
function summary(lights) {
  const on = lights.filter(isLit).length;
  if (on === 0) return 'No lights on';
  if (on < lights.length) return `${on} of ${lights.length} lights on`;
  return on === 1 ? '1 light on' : `All ${on} lights on`;
}

/**
 * A room, collapsed: one big tile in its lights' colours, which switches and dims them all and opens the room,
 * and under it a line for each sensor and humidifier with what it says. Its lights have their tiles in the
 * room's panel. A room that is one light and nothing else opens that light. Without an id, or without a light,
 * there is no such tile: its name is a heading over a tile for each thing in it.
 */
function Room({ id, name, devices, presence, automations, open, picked }) {
  const lights = devices.filter(isLight).sort(byName);
  if (!id || lights.length === 0) {
    return (
      <section className={cx('home-room', devices.length > 4 && 'wide')} aria-label={name}>
        <h2 className="home-room__name">{name}</h2>
        <Tiles {...{ devices, presence, automations, open, picked }} />
      </section>
    );
  }
  // A sensor first: what it sees is the room's news.
  const news = devices
    .filter((device) => !isLight(device))
    .sort((a, b) => a.kind.localeCompare(b.kind) * -1 || byName(a, b));
  const here = lights.filter((light) => light.reachable);
  const only = onlyLight(lights);
  const away = lights.length - here.length;
  const say = count(lights);
  // An off tile says "Off" at its top: under its name it then says which light it is, or how many.
  const which = only ? only.name : `${here.length} lights`;
  // A timer for the room, or for its one light, is said on the room's tile.
  const until = offAt(automations, id, only?.id);
  // One light that is on needs no "On" beside when it goes off.
  const named = say === 'Off' || (say === 'On' && until);
  const under = named ? which : only ? `${only.name} · ${say}` : say;
  const silent = away > 0 && here.length > 0 && `${away} not answering`;
  const target = only && lights.length === 1 && news.length === 0 ? { device: only.id } : { group: id };
  const lit = here.some(isLit);
  return (
    <section className="home-room" aria-label={name}>
      <Tile
        big
        name={name}
        about={[under, silent, until].filter(Boolean).join(' · ')}
        lights={here}
        dims={here.some((light) => light.capabilities.brightness)}
        set={(set) => act({ group: id, set })}
        onOpen={() => open(target)}
        picked={picked === id || devices.some((device) => device.id === picked)}
      />
      {news.map((device) => (
        <News
          key={device.id}
          device={device}
          offAfterMs={lit && presence?.offAfterMs}
          off={here.length > 0 && !lit ? presence : undefined}
          onOpen={() => open({ group: id })}
        />
      ))}
    </section>
  );
}

/** Every room, then what is in no room. */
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
