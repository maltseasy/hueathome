import { Text, UnstyledButton } from '@mantine/core';
import { useDrag, useMergedRef, useThrottledCallback } from '@mantine/hooks';
import { useRef } from 'react';
import { isLit } from './api.js';
import { Power, useHeld } from './controls.jsx';
import { cx, glow } from './look.jsx';

const average = (lit) =>
  Math.round(lit.reduce((sum, light) => sum + (light.state.brightness ?? 100), 0) / lit.length);

/**
 * A light, or a room, as one tile that glows in its colour, with a bar for how bright it is. Its round
 * button is power, a drag across it dims it, and a tap anywhere else opens it.
 */
export function Tile({ name, about, lights, set, onOpen, dims = true, big, picked, children }) {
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
  return (
    <div
      ref={useMergedRef(box, ref)}
      className={cx('tile', big && 'big', active && 'dragging', picked && 'picked')}
      style={{ ...glow(lit), '--level': level }}
      onPointerDownCapture={() => (drag.current.moved = false)}
      onClickCapture={endsDrag}
      onClick={onOpen}
    >
      <div className="glow" />
      <div className="top">
        <Power big={big} name={name} on={on} onSend={(next) => set({ on: next })} />
        <span>{level === 0 ? 'Off' : dims ? `${level}%` : 'On'}</span>
      </div>
      <div className="label">
        <UnstyledButton className="name">{name}</UnstyledButton>
        <Text className="about" truncate>
          {about}
        </Text>
        {children}
      </div>
      {dims && <div className="bar" />}
    </div>
  );
}
