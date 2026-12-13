import { Pedestrian, Sensor } from '@carbon/icons-react';
import { useDrag, useMergedRef, useThrottledCallback } from '@mantine/hooks';
import { useRef } from 'react';
import { average, clock, isLit, isPresence } from './api.js';
import { Power, useHeld } from './controls.jsx';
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
const Words = ({ name, about, ...rest }) => (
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
export function Tile({ name, about, lights, set, onOpen, dims = true, big, picked }) {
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
  const says = level === 0 ? 'Off' : dry ? 'Add water' : dims ? `${level}%` : 'On';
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
        <Power name={name} on={on} onSend={(next) => set({ on: next })} />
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
  const Icon = isPresence(sensor) ? Pedestrian : Sensor;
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
