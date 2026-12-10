import {
  ColorPicker,
  Divider,
  Drawer,
  MultiSelect,
  SegmentedControl,
  Select,
  Stack,
  Switch,
} from '@mantine/core';
import { useThrottledCallback } from '@mantine/hooks';
import { Fragment, useState } from 'react';
import { act, call, isLit } from './api.js';
import { Confirm, Level, NameField, useHeld } from './controls.jsx';

const SWATCHES = ['#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#00c7be', '#0a84ff', '#5e5ce6', '#ff2d92'];
const writable = (capability) => Boolean(capability) && capability.access !== 'r';

/** What the sheet is about: a device with its parts, or a group with what its lights can do together. */
function subject(snap, target) {
  if (target.device) {
    const device = snap.devices.find((each) => each.id === target.device);
    return device && { ...device, parts: snap.devices.filter((part) => part.parent === device.id) };
  }
  const all = {
    id: 'all',
    name: 'All lights',
    deviceIds: snap.devices.filter((d) => !d.parent && d.kind === 'light').map((d) => d.id),
  };
  const group = target.group === 'all' ? all : snap.groups.find((each) => each.id === target.group);
  if (!group) return null;
  const lights = snap.devices.filter((device) => group.deviceIds.includes(device.id));
  const capabilities = {};
  for (const [key, capability] of lights.flatMap((device) => Object.entries(device.capabilities))) {
    if (!writable(capabilities[key])) capabilities[key] = capability;
  }
  const shown = lights.find(isLit) ?? lights[0];
  return { ...group, capabilities, state: { ...shown?.state, on: lights.some(isLit) } };
}

/** A control for each thing the target can do. A change to something that is off switches it on too. */
function Controls({ target, capabilities, state }) {
  const set = (change) =>
    act({ ...target, set: state.on || 'on' in change ? change : { on: true, ...change } });
  const colourful = writable(capabilities.color);
  const [mode, setMode] = useState(state.kelvin || !colourful ? 'White' : 'Colour');
  const [color, holdColor] = useHeld(state.color ?? '#ffffff');
  const sendColor = useThrottledCallback((next) => set({ color: next }), 250);
  const pick = (next) => {
    holdColor(next);
    sendColor(next);
  };
  return (
    <Stack>
      <Switch
        size="lg"
        label="On"
        checked={state.on === true}
        onChange={(event) => set({ on: event.currentTarget.checked })}
      />
      {capabilities.brightness && (
        <Level
          label="Brightness"
          min={1}
          max={100}
          value={state.brightness}
          onSend={(brightness) => set({ brightness })}
        />
      )}
      {capabilities.kelvin && colourful && (
        <SegmentedControl fullWidth data={['White', 'Colour']} value={mode} onChange={setMode} />
      )}
      {capabilities.kelvin && mode === 'White' && (
        <Level
          label="Warmth"
          min={capabilities.kelvin.min}
          max={capabilities.kelvin.max}
          step={50}
          value={state.kelvin}
          onSend={(kelvin) => set({ kelvin })}
        />
      )}
      {colourful && mode === 'Colour' && (
        <ColorPicker fullWidth format="hex" value={color} onChange={pick} swatches={SWATCHES} />
      )}
      {writable(capabilities.speed) && (
        <Level label="Speed" min={0} max={100} value={state.speed} onSend={(speed) => set({ speed })} />
      )}
      {writable(capabilities.effect) && (
        <Select
          label="Effect"
          data={capabilities.effect.values}
          value={state.effect ?? 'none'}
          allowDeselect={false}
          onChange={(effect) => set({ effect })}
        />
      )}
    </Stack>
  );
}

/** A room's name, its lights and its removal. */
function Room({ snap, room, onClose }) {
  const lights = snap.devices
    .filter((device) => !device.parent)
    .map((device) => ({ value: device.id, label: device.name }));
  const patch = (change) => call('PATCH', `/groups/${room.id}`, change);
  return (
    <>
      <Divider label="Room" />
      <NameField name={room.name} onSave={(name) => patch({ name })} />
      <MultiSelect
        label="Lights"
        data={lights}
        value={room.deviceIds}
        onChange={(deviceIds) => patch({ deviceIds })}
      />
      <Confirm onConfirm={() => call('DELETE', `/groups/${room.id}`).then(onClose)}>Delete this room</Confirm>
    </>
  );
}

/** The one sheet: everything a light, room or `all` can do beyond its switch and brightness. */
export function LightSheet({ snap, target, onClose }) {
  const it = target && subject(snap, target);
  const remove = () => call('DELETE', `/devices/${it.id}`).then(onClose);
  return (
    <Drawer opened={Boolean(it)} onClose={onClose} position="bottom" size="88%" radius="lg" title={it?.name}>
      {it && (
        <Stack pb="xl">
          <Controls key={it.id} target={target} capabilities={it.capabilities} state={it.state} />
          {it.parts?.map((part) => (
            <Fragment key={part.id}>
              <Divider label={part.name} />
              <Controls target={{ device: part.id }} capabilities={part.capabilities} state={part.state} />
            </Fragment>
          ))}
          {target.group && it.id !== 'all' && <Room snap={snap} room={it} onClose={onClose} />}
          {target.device && (
            <>
              <Divider label="Light" />
              <NameField name={it.name} onSave={(name) => call('PATCH', `/devices/${it.id}`, { name })} />
              <Confirm onConfirm={remove}>Remove this light</Confirm>
            </>
          )}
        </Stack>
      )}
    </Drawer>
  );
}
