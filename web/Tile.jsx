import { Humidity, Pedestrian, RadioButtonChecked, Sensor } from '@carbon/icons-react';
import { useDrag, useMergedRef, useThrottledCallback } from '@mantine/hooks';
import { useRef } from 'react';
import {
  act,
  average,
  byName,
  clock,
  isButton,
  isDoor,
  isLight,
  isLit,
  isPresence,
  offTimers,
} from './api.js';
import { Power, useHeld } from './controls.jsx';
import { doing } from './Humidifier.jsx';
import { cx, glow } from './look.jsx';
import { listed, says, Seen } from './Sensor.jsx';

/** A sensor's tile is one button: a tap, or Enter or Space on it, opens its panel. */
const opens = (onOpen) => ({
  role: 'button',
  tabIndex: 0,
  onClick: onOpen,
  onKeyDown: (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    onOpen();
  },
});

/** A tile's name, and under it what it is. */
export const Words = ({ name, about, ...rest }) => (
  <div className="home-tile__words" {...rest}>
    <span className="home-tile__name">{name}</span>
    {about && <span className="home-tile__about">{about}</span>}
  </div>
);

/**
 * A light, or a room, as one tile filled with its lights' colours while on, with a bar under its name for how
 * bright it is. Its square button is power, a drag across it dims it, and a tap anywhere else opens it: that
 * is a button of its own over all the tile shows, under the power button, so that neither is inside the other.
 */
export function Tile({ name, about, lights, set, onOpen, dims = true, big, picked, away }) {
  const lit = lights.filter(isLit);
  const on = lit.length > 0;
  const dry = on && lit.some(({ state }) => state.tankEmpty); // a humidifier: its own tile says so, unlit
  const [level, hold, sent] = useHeld(on ? average(lit) : 0);
  const send = useThrottledCallback(
    (brightness) => sent(set(on ? { brightness } : { on: true, brightness })),
    200,
  );
  const box = useRef(null);
  const drag = useRef({ from: 0, moved: false });
  const { ref, active } = useDrag(
    ({ first, canceled, movement: [x] }) => {
      if (canceled) return;
      if (first) drag.current = { from: level, moved: true };
      const to = Math.round(drag.current.from + (x / box.current.offsetWidth) * 100);
      if (level === 0 && to < 1) return; // one that is off comes on only by a drag towards brighter
      const next = Math.min(100, Math.max(1, to));
      hold(next);
      send(next);
    },
    { axis: 'x', threshold: [6, Infinity], enabled: dims },
  );
  const endsDrag = (event) => {
    if (drag.current.moved) event.stopPropagation(); // the end of a drag is no tap
    drag.current.moved = false;
  };
  // One that is not answering is the same tile, greyed: it says so under its name, and its button is still.
  const says = away ? '' : level === 0 ? 'Off' : dry ? 'Add water' : dims ? `${level}%` : 'On';
  return (
    <div
      ref={useMergedRef(box, ref)}
      className={cx(
        'home-tile',
        big && 'big',
        on && !dry && 'on',
        dims && 'dims',
        active && 'dragging',
        picked && 'picked',
        away && 'away',
      )}
      style={{ ...glow(lit), '--level': level }}
      onPointerDownCapture={() => (drag.current.moved = false)}
      onClickCapture={endsDrag}
      onClick={onOpen}
    >
      <button
        type="button"
        className="home-tile__open"
        aria-label={[name, about, says].filter(Boolean).join(', ')}
      />
      <div className="home-tile__top">
        <Power name={name} on={on} onSend={(next) => set({ on: next })} disabled={away} />
        <span className="home-tile__level" aria-hidden="true">
          {says}
        </span>
      </div>
      <Words name={name} about={about} aria-hidden="true" />
      {dims && <div className="home-tile__bar" />}
    </div>
  );
}

/**
 * A sensor as a tile of its own: its sign, and beside it what it sees (or, measuring the air, its main
 * reading) large with its other readings under that, then its name. A tap opens its panel.
 * `offAfterMs`: its room's wait, given while a light in the room is on; `off`: its rule, given while the
 * room is off.
 */
export function SensorTile({ sensor, offAfterMs, off, onOpen, picked }) {
  const { name, model, reachable, state, since } = sensor;
  const someone = reachable && state.occupied === true;
  // A door is no walking person: Carbon has no door, so it has the sensor's sign.
  const seesPeople = isPresence(sensor) && !isDoor(sensor);
  const Icon = seesPeople ? Pedestrian : isButton(sensor) ? RadioButtonChecked : Sensor;
  const more = reachable ? listed(sensor) : [];
  // The name leads: the countdown, which changes each second, is left out.
  const spoken = [
    name,
    says(sensor, off),
    ...more.map(({ label, value }) => `${label} ${value}`),
    reachable && since && `since ${clock(since)}`,
  ];
  return (
    <div
      className={cx('home-tile', 'sensor', someone && 'someone', !reachable && 'away', picked && 'picked')}
      aria-label={spoken.filter(Boolean).join(', ')}
      {...opens(onOpen)}
    >
      <div className="home-tile__top">
        <span className="home-tile__icon">
          <Icon size={20} />
        </span>
        <div className="home-tile__seen">
          <span className="home-tile__headline">
            <Seen sensor={sensor} offAfterMs={offAfterMs} off={off} />
          </span>
          {more.length > 0 && (
            <span className="home-tile__readings">
              {more.flatMap(({ key, label, value }, i) => [
                i > 0 && ' ',
                <span key={key}>{`${label} ${value}${i < more.length - 1 ? ' ·' : ''}`}</span>,
              ])}
            </span>
          )}
        </div>
      </div>
      <div className="home-tile__foot">
        <Words name={name} about={model} />
        {reachable && since && <span className="home-tile__since">Since {clock(since)}</span>}
      </div>
    </div>
  );
}

/** "Off at 23:45" while a timer will switch one of `ids` off. */
export const offAt = (automations, ...ids) => {
  const [timer] = offTimers(automations, ...ids);
  return timer && `Off at ${clock(timer.when.at)}`;
};

/** Under a humidifier's name: what it is doing, or what it is where the tile says "Off" already. On with an
 *  empty tank the tile says "Add water" itself, which leaves the humidity. */
const about = (device) => {
  if (!device.reachable) return 'Unreachable';
  if (device.kind !== 'humidifier') return device.model;
  const { tankEmpty, humidity } = device.state;
  if (tankEmpty && isLit(device)) return humidity === undefined ? device.model : `Humidity ${humidity}%`;
  const words = doing(device);
  return words === 'Off' ? device.model : words;
};

/** A room's news in a line, on Home under its tile: what a sensor sees with its readings, what a humidifier
 *  is doing. A tap opens the room, where each has a tile of its own. */
export function News({ device, offAfterMs, off, onOpen }) {
  const sensor = device.kind === 'sensor';
  const Icon = !sensor ? Humidity : isPresence(device) && !isDoor(device) ? Pedestrian : Sensor;
  const more = sensor && device.reachable ? listed(device) : [];
  return (
    <button
      type="button"
      className={cx('home-news', device.reachable && device.state.occupied === true && 'someone')}
      onClick={onOpen}
    >
      <Icon size={20} />
      <span>
        <strong>{sensor ? <Seen sensor={device} offAfterMs={offAfterMs} off={off} /> : device.name}</strong>
        <span>
          {sensor
            ? more.map(({ label, value }) => `${label} ${value}`).join(' · ')
            : device.reachable
              ? doing(device)
              : 'Unreachable'}
        </span>
      </span>
    </button>
  );
}

/**
 * A tile for each thing in a room: its sensors first, then its lights and humidifiers by name. One that is
 * not answering keeps its tile, greyed. In a room's panel, and on Home for what has no room tile to be under.
 */
export function Tiles({ devices, presence, automations, open, picked }) {
  const sensors = devices.filter((device) => device.kind === 'sensor').sort(byName);
  const lights = devices.filter(isLight).sort(byName);
  const here = lights.filter((light) => light.reachable);
  const others = [...lights, ...devices.filter((device) => device.kind === 'humidifier').sort(byName)];
  return (
    <div className="home-room__tiles">
      {sensors.map((sensor) => (
        <SensorTile
          key={sensor.id}
          sensor={sensor}
          offAfterMs={here.some(isLit) && presence?.offAfterMs}
          off={here.length > 0 && !here.some(isLit) ? presence : undefined}
          onOpen={() => open({ device: sensor.id })}
          picked={picked === sensor.id}
        />
      ))}
      {others.map((device) => (
        <Tile
          key={device.id}
          name={device.name}
          about={(isLit(device) && isLight(device) && offAt(automations, device.id)) || about(device)}
          lights={[device]}
          dims={device.reachable && Boolean(device.capabilities.brightness)}
          away={!device.reachable}
          set={(set) => act({ device: device.id, set })}
          onOpen={() => open({ device: device.id })}
          picked={picked === device.id}
        />
      ))}
    </div>
  );
}
