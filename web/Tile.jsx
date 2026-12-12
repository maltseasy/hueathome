import { Pedestrian, Sensor } from '@carbon/icons-react';
import { useDrag, useMergedRef, useThrottledCallback } from '@mantine/hooks';
import { useRef } from 'react';
import { isLit, isPresence } from './api.js';
import { Power, useHeld } from './controls.jsx';
import { cx, glow } from './look.jsx';
import { listed, Seen } from './Sensor.jsx';

const average = (lit) =>
  Math.round(lit.reduce((sum, light) => sum + (light.state.brightness ?? 100), 0) / lit.length);
const clock = (at) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** What every tile does: a tap, or Enter or Space on it (not on its power button), opens its panel. */
const opens = (onOpen) => ({
  role: 'button',
  tabIndex: 0,
  onClick: onOpen,
  onKeyDown: (event) => {
    if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    onOpen();
  },
});

/** A tile's name, and under it what it is. */
const Words = ({ name, about }) => (
  <div className="home-tile__words">
    <span className="home-tile__name">{name}</span>
    {about && <span className="home-tile__about">{about}</span>}
  </div>
);

/**
 * A light, or a room, as one tile filled with its lights' colours while on, with a bar under its name for how
 * bright it is. Its square button is power, a drag across it dims it, and a tap anywhere else opens it.
 */
export function Tile({ name, about, lights, set, onOpen, dims = true, big, picked }) {
  const lit = lights.filter(isLit);
  const on = lit.length > 0;
  const [level, hold] = useHeld(on ? average(lit) : 0);
  const send = useThrottledCallback((brightness) => set(on ? { brightness } : { on: true, brightness }), 200);
  const box = useRef(null);
  const drag = useRef({ from: 0, moved: false });
  const { ref, active } = useDrag(
    ({ first, canceled, movement: [x] }) => {
      if (canceled) return;
      if (first) drag.current = { from: level, moved: true };
      const to = Math.round(drag.current.from + (x / box.current.offsetWidth) * 100);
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
  const says = level === 0 ? 'Off' : dims ? `${level}%` : 'On';
  return (
    <div
      ref={useMergedRef(box, ref)}
      className={cx(
        'home-tile',
        big && 'big',
        on && 'on',
        dims && 'dims',
        active && 'dragging',
        picked && 'picked',
      )}
      style={{ ...glow(lit), '--level': level }}
      aria-label={[name, about, says].filter(Boolean).join(', ')}
      onPointerDownCapture={() => (drag.current.moved = false)}
      onClickCapture={endsDrag}
      {...opens(onOpen)}
    >
      <div className="home-tile__top">
        <Power name={name} on={on} onSend={(next) => set({ on: next })} />
        <span className="home-tile__level">{says}</span>
      </div>
      <Words name={name} about={about} />
      {dims && <div className="home-tile__bar" />}
    </div>
  );
}

/**
 * A sensor as a tile of its own: its sign, and beside it what it sees (or, measuring the air, its main
 * reading) large with its other readings under that, then its name. A tap opens its panel.
 * `offAfterMs`: its room's wait, given while a light in the room is on.
 */
export function SensorTile({ sensor, offAfterMs, onOpen, picked }) {
  const { name, model, reachable, state, since } = sensor;
  const someone = reachable && state.occupied === true;
  const Icon = isPresence(sensor) ? Pedestrian : Sensor;
  const more = reachable ? listed(sensor) : [];
  return (
    <div
      className={cx('home-tile', 'sensor', someone && 'someone', !reachable && 'away', picked && 'picked')}
      {...opens(onOpen)}
    >
      <div className="home-tile__top">
        <span className="home-tile__icon">
          <Icon size={20} />
        </span>
        <div className="home-tile__seen">
          <span className="home-tile__headline">
            <Seen sensor={sensor} offAfterMs={offAfterMs} />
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
