import {
  Button,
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
import { act, call, isLit } from './api.js';
import { Confirm, Level, NameField, useHeld } from './controls.jsx';

const SWATCHES = ['#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#00c7be', '#0a84ff', '#5e5ce6', '#ff2d92'];
const PALETTES = {
  Sunset: ['#ff7a1a', '#ff4d6d', '#7b2cbf'],
  Ocean: ['#00b4d8', '#0057ff', '#00e0c6'],
  Forest: ['#2dc653', '#b5e61d', '#00a896'],
  Party: ['#ff0054', '#ffbd00', '#00e5ff', '#8f00ff'],
};
const PERIODS = [
  { value: '15000', label: '15 s' },
  { value: '60000', label: '1 min' },
  { value: '300000', label: '5 min' },
];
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
  const [period, setPeriod] = useState(String(state.loop?.periodMs ?? 60000));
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
      {capabilities.loop && (
        <div>
          <Text size="sm">Loop through colours</Text>
          <Group gap="xs" mt={4}>
            {Object.entries(PALETTES).map(([name, colors]) => (
              <Button
                key={name}
                size="compact-md"
                variant="light"
                onClick={() => set({ on: true, loop: { colors, periodMs: Number(period) } })}
              >
                {name}
              </Button>
            ))}
            <Select
              w={100}
              size="xs"
              data={PERIODS}
              value={period}
              allowDeselect={false}
              onChange={setPeriod}
              aria-label="One turn takes"
            />
            {state.loop && (
              <Button size="compact-md" color="red" variant="light" onClick={() => set({ loop: null })}>
                Stop
              </Button>
            )}
          </Group>
        </div>
      )}
    </Stack>
  );
}

/** A group's scenes, and for a room or zone its name, lights and removal. */
function GroupExtras({ snap, group, onClose }) {
  const [sceneName, setSceneName] = useState('');
  const lights = snap.devices
    .filter((device) => !device.parent)
    .map((device) => ({ value: device.id, label: device.name }));
  const patch = (change) => call('PATCH', `/groups/${group.id}`, change);
  const saveScene = () =>
    call('POST', '/scenes', { name: sceneName.trim(), groupId: group.id }).then(() => setSceneName(''));
  return (
    <>
      <Divider label="Scenes" />
      {snap.scenes
        .filter((scene) => scene.groupId === group.id)
        .map((scene) => (
          <Group key={scene.id} justify="space-between">
            <Button variant="light" onClick={() => act({ scene: scene.id })}>
              {scene.name}
            </Button>
            <Group gap="xs">
              <Button variant="subtle" onClick={() => call('PATCH', `/scenes/${scene.id}`, { states: null })}>
                Update
              </Button>
              <Confirm onConfirm={() => call('DELETE', `/scenes/${scene.id}`)}>Delete</Confirm>
            </Group>
          </Group>
        ))}
      <Group align="end">
        <TextInput
          flex={1}
          placeholder="Save how it looks now as…"
          maxLength={32}
          value={sceneName}
          onChange={(event) => setSceneName(event.currentTarget.value)}
        />
        <Button disabled={!sceneName.trim()} onClick={saveScene}>
          Save scene
        </Button>
      </Group>
      {group.id !== 'all' && (
        <>
          <Divider label={group.type === 'room' ? 'Room' : 'Zone'} />
          <NameField name={group.name} onSave={(name) => patch({ name })} />
          <MultiSelect
            label="Lights"
            data={lights}
            value={group.deviceIds}
            onChange={(deviceIds) => patch({ deviceIds })}
          />
          <Confirm onConfirm={() => call('DELETE', `/groups/${group.id}`).then(onClose)}>
            Delete this {group.type}
          </Confirm>
        </>
      )}
    </>
  );
}

/** The one sheet: everything a light, room, zone or `all` can do beyond its switch and brightness. */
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
          {target.group && <GroupExtras snap={snap} group={it} onClose={onClose} />}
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
