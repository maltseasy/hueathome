import { Button, Chip, Drawer, Group, Slider, Switch, Text, TextInput } from '@mantine/core';
import { useMediaQuery, useThrottledCallback } from '@mantine/hooks';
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

/** Wider than a phone: room for every light on one screen, and for the panel beside them. */
export const useWide = () => useMediaQuery('(min-width: 62em)');

/**
 * The panel: up from the bottom on a phone, at the right on anything wider. With `beside` the page stays
 * in use next to it on a laptop, so a tap on another card shows that one.
 */
export function Sheet({ opened, onClose, title, children, beside = false }) {
  const wide = useWide();
  const over = !(wide && beside);
  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      title={title}
      position={wide ? 'right' : 'bottom'}
      size={wide ? 440 : '88%'}
      radius={wide ? 0 : 'xl'}
      withOverlay={over}
      lockScroll={over}
      shadow="xl"
      styles={{ title: { flex: 1 } }}
      trapFocus={false}
    >
      {children}
    </Drawer>
  );
}

/** A few choices, all in view and one tap each: chips that wrap. With `multiple`, any number of them. */
export function Choice({ label, data, value, onChange, multiple = false }) {
  return (
    <div>
      {label && (
        <Text size="sm" fw={600} mb={8}>
          {label}
        </Text>
      )}
      <Chip.Group multiple={multiple} value={value} onChange={onChange}>
        <Group gap={8}>
          {data.map((each) => (
            <Chip key={each.value} value={each.value} size="md" radius="xl" variant="filled">
              {each.label}
            </Chip>
          ))}
        </Group>
      </Chip.Group>
    </div>
  );
}

/** A slider that follows the finger and sends about five values a second while it moves. */
export function Level({ label, hint, value, onSend, className, ...props }) {
  const [shown, hold] = useHeld(value ?? props.min);
  const send = useThrottledCallback(onSend, 200);
  const move = (next) => {
    hold(next);
    send(next);
  };
  return (
    <div className={className} data-control>
      {label && (
        <Group justify="space-between" mb={6}>
          <Text size="sm" fw={600}>
            {label}
          </Text>
          <Text size="sm" c="dimmed">
            {hint?.(shown)}
          </Text>
        </Group>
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
