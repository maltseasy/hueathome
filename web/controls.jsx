import { Button, Slider, Text, TextInput } from '@mantine/core';
import { useThrottledCallback } from '@mantine/hooks';
import { useEffect, useState } from 'react';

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
export function Level({ label, value, onSend, ...props }) {
  const [shown, hold] = useHeld(value ?? props.min);
  const send = useThrottledCallback(onSend, 200);
  const move = (next) => {
    hold(next);
    send(next);
  };
  return (
    <div>
      {label && <Text size="sm">{label}</Text>}
      <Slider value={shown} onChange={move} size="lg" {...props} />
    </div>
  );
}

/** A button that asks once more before it acts. */
export function Confirm({ onConfirm, children }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return undefined;
    const timer = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(timer);
  }, [armed]);
  return (
    <Button
      color="red"
      variant={armed ? 'filled' : 'subtle'}
      onClick={() => (armed ? onConfirm() : setArmed(true))}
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
