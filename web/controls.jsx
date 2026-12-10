import { Button, Slider, Switch, Text, TextInput } from '@mantine/core';
import { useThrottledCallback } from '@mantine/hooks';
import { useEffect, useRef, useState } from 'react';

/** A card opens on a tap, but not on one that began on a `data-control`: a slider let go of outside itself
 *  still clicks its card, and a switch's track clicks twice. */
export function useTap(open) {
  const onControl = useRef(false);
  const inControl = (event) => Boolean(event.target.closest('[data-control]'));
  return {
    onPointerDown: (event) => {
      onControl.current = inControl(event);
    },
    onClick: (event) => onControl.current || inControl(event) || open(),
  };
}

/** A power switch that can sit on a card. */
export function Power({ name, on, onSend, ...props }) {
  const send = (event) => onSend(event.currentTarget.checked);
  return (
    <div data-control>
      <Switch checked={on} onChange={send} aria-label={name} {...props} />
    </div>
  );
}

/** A control shows what the finger set for a moment, then the server's value again. */
export function useHeld(value) {
  const [held, setHeld] = useState(null);
  useEffect(() => {
    if (held === null) return undefined;
    const timer = setTimeout(() => setHeld(null), 2000);
    return () => clearTimeout(timer);
  }, [held]);
  return [held ?? value, setHeld];
}

/** A slider that follows the finger and sends about five values a second while it moves. */
export function Level({ label, value, onSend, className, ...props }) {
  const [shown, hold] = useHeld(value ?? props.min);
  const send = useThrottledCallback(onSend, 200);
  const move = (next) => {
    hold(next);
    send(next);
  };
  return (
    <div className={className} data-control>
      {label && (
        <Text size="sm" fw={500} mb={6}>
          {label}
        </Text>
      )}
      <Slider value={shown} onChange={move} size={10} thumbSize={24} label={null} {...props} />
    </div>
  );
}

/** A button that asks once more before it acts. */
export function Confirm({ onConfirm, children, ...props }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return undefined;
    const timer = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(timer);
  }, [armed]);
  return (
    <Button
      color="red"
      variant={armed ? 'filled' : 'default'}
      c={armed ? undefined : 'red.6'}
      onClick={() => (armed ? onConfirm() : setArmed(true))}
      {...props}
    >
      {armed ? 'Tap again to confirm' : children}
    </Button>
  );
}

/** A name that is saved when the field is left. */
export function NameField({ name, onSave }) {
  const save = (event) => {
    const typed = event.currentTarget.value.trim();
    if (typed && typed !== name) onSave(typed);
  };
  return <TextInput key={name} label="Name" defaultValue={name} maxLength={32} onBlur={save} />;
}
