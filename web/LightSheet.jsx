import {
  ColorPicker,
  Divider,
  Drawer,
  Group,
  MultiSelect,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  Text,
  TextInput,
} from '@mantine/core';
import { useThrottledCallback } from '@mantine/hooks';
import { Fragment, useState } from 'react';
import { act, call, isLit, sees } from './api.js';
import { Confirm, Level, NameField, useHeld } from './controls.jsx';

const SWATCHES = ['#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#00c7be', '#0a84ff', '#5e5ce6', '#ff2d92'];
const AFTER = [1, 2, 5, 10, 15, 30, 60].map((minutes) => ({
  value: String(minutes * 60000),
  label: minutes === 1 ? '1 minute' : `${minutes} minutes`,
}));
const writable = (capability) => Boolean(capability) && capability.access !== 'r';

/** What the sheet is about: a device with its parts, or a group with what its lights can do together. */
function subject(snap, target) {
  if (target.device) {
    const device = snap.devices.find((each) => each.id === target.device);
    return device && { ...device, parts: snap.devices.filter((part) => part.parent === device.id) };
  }
  const lights = snap.devices.filter((device) => device.kind !== 'sensor');
  const all = {
    id: 'all',
    name: 'All lights',
    deviceIds: lights
      .filter((device) => !device.parent && device.kind === 'light')
      .map((device) => device.id),
  };
  const group = target.group === 'all' ? all : snap.groups.find((each) => each.id === target.group);
  if (!group) return null;
  const mine = lights.filter((device) => group.deviceIds.includes(device.id));
  const capabilities = {};
  for (const [key, capability] of mine.flatMap((device) => Object.entries(device.capabilities))) {
    if (!writable(capabilities[key])) capabilities[key] = capability;
  }
  const shown = mine.find(isLit) ?? mine[0];
  return { ...group, capabilities, state: { ...shown?.state, on: mine.some(isLit) } };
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
          className="warmth"
          label="Warmth"
          min={capabilities.kelvin.min}
          max={capabilities.kelvin.max}
          step={50}
          value={state.kelvin}
          onSend={(kelvin) => set({ kelvin })}
        />
      )}
      {colourful && mode === 'Colour' && (
        <ColorPicker
          fullWidth
          format="hex"
          size="lg"
          value={color}
          onChange={pick}
          swatches={SWATCHES}
          swatchesPerRow={SWATCHES.length}
        />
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

/** A room's name, what is in it and its removal. */
function Room({ snap, room, onClose }) {
  const devices = snap.devices
    .filter((device) => !device.parent)
    .map((device) => ({ value: device.id, label: device.name }));
  const patch = (change) => call('PATCH', `/groups/${room.id}`, change);
  return (
    <>
      <Divider label="Room" />
      <NameField name={room.name} onSave={(name) => patch({ name })} />
      <MultiSelect
        label="Lights and sensors"
        data={devices}
        value={room.deviceIds}
        onChange={(deviceIds) => patch({ deviceIds })}
      />
      <Confirm onConfirm={() => call('DELETE', `/groups/${room.id}`).then(onClose)}>Delete this room</Confirm>
    </>
  );
}

/** A presence sensor: what it sees, the room it watches, and what that room does when someone comes and goes. */
function Sensor({ snap, sensor }) {
  const room = snap.groups.find((group) => group.deviceIds.includes(sensor.id));
  const rule = { on: false, from: null, to: null, offAfterMs: null, ...room?.presence };
  const save = (change) => call('PATCH', `/groups/${room.id}`, { presence: { ...rule, ...change } });
  const move = (id) => {
    const { deviceIds } = snap.groups.find((group) => group.id === id);
    return call('PATCH', `/groups/${id}`, { deviceIds: [...deviceIds, sensor.id] });
  };
  // Saved when the field is left: a time is typed, or wheeled, one part at a time.
  const leave = (key) => (event) => {
    const typed = event.currentTarget.value;
    if (typed && typed !== rule[key]) save({ [key]: typed });
  };
  const time = (key, label) => (
    <TextInput key={rule[key]} type="time" label={label} defaultValue={rule[key]} onBlur={leave(key)} />
  );
  const { illuminance } = sensor.state;
  return (
    <>
      <Text fw={650} fz="lg">
        {sees(sensor)}
        {sensor.reachable && typeof illuminance === 'number' && ` · ${Math.round(illuminance)} lx`}
      </Text>
      <Select
        label="Room it watches"
        placeholder="Choose a room"
        data={snap.groups.map((group) => ({ value: group.id, label: group.name }))}
        value={room?.id ?? null}
        allowDeselect={false}
        onChange={move}
      />
      {room && (
        <>
          <Switch
            size="lg"
            label={`Switch ${room.name} on when someone comes in`}
            checked={rule.on}
            onChange={(event) => save({ on: event.currentTarget.checked })}
          />
          {rule.on && (
            <Switch
              size="lg"
              label="Only at certain hours"
              checked={Boolean(rule.from && rule.to)}
              onChange={(event) =>
                save(event.currentTarget.checked ? { from: '07:00', to: '23:00' } : { from: null, to: null })
              }
            />
          )}
          {rule.on && rule.from && rule.to && (
            <Group grow>
              {time('from', 'From')}
              {time('to', 'Until')}
            </Group>
          )}
          <Select
            label={`Switch ${room.name} off after no one for`}
            data={[{ value: 'never', label: 'Never' }, ...AFTER]}
            value={rule.offAfterMs === null ? 'never' : String(rule.offAfterMs)}
            allowDeselect={false}
            onChange={(value) => save({ offAfterMs: value === 'never' ? null : Number(value) })}
          />
        </>
      )}
      <Divider label="Its night light" />
    </>
  );
}

/** The one sheet: everything a light, sensor, room or `all` can do beyond its switch and brightness. */
export function LightSheet({ snap, target, onClose }) {
  const it = target && subject(snap, target);
  const remove = () => call('DELETE', `/devices/${it.id}`).then(onClose);
  const sensor = it?.kind === 'sensor';
  const title = (
    <Text fw={750} fz={22}>
      {it?.name}
    </Text>
  );
  return (
    <Drawer
      opened={Boolean(it)}
      onClose={onClose}
      position="bottom"
      size="88%"
      radius="xl"
      title={title}
      trapFocus={false}
    >
      {it && (
        <Stack pb="xl">
          {sensor && <Sensor snap={snap} sensor={it} />}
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
              <Divider label={sensor ? 'Sensor' : 'Light'} />
              <NameField name={it.name} onSave={(name) => call('PATCH', `/devices/${it.id}`, { name })} />
              <Confirm onConfirm={remove}>Remove this {sensor ? 'sensor' : 'light'}</Confirm>
            </>
          )}
        </Stack>
      )}
    </Drawer>
  );
}
