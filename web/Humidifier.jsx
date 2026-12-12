import { ContentSwitcher, InlineNotification, Switch } from '@carbon/react';
import { act } from './api.js';
import { Level, useHeld } from './controls.jsx';

export const MODES = [
  { value: 'manual', label: 'Manual' },
  { value: 'auto', label: 'Auto' },
  { value: 'sleep', label: 'Sleep' },
];
const named = (mode) => MODES.find((each) => each.value === mode)?.label ?? 'Auto';

/** What a humidifier is doing, for its tile: "45% · Auto to 50%", "45% · Mist 3", or that it needs water. */
export function doing({ state }) {
  const now = state.humidity !== undefined && `${state.humidity}%`;
  if (state.tankEmpty) return ['Add water', now].filter(Boolean).join(' · ');
  if (!state.on) return now ? `Humidity ${now}` : 'Off';
  const how =
    state.mode === 'manual' ? `Mist ${state.mist}` : `${named(state.mode)} to ${state.targetHumidity}%`;
  return [now, how].filter(Boolean).join(' · ');
}

/** The modes, every one in view: Carbon's content switcher. */
export function ModeSwitch({ value, onChange }) {
  return (
    <ContentSwitcher
      size="lg"
      selectedIndex={Math.max(
        0,
        MODES.findIndex((each) => each.value === value),
      )}
      onChange={({ name }) => onChange(name)}
    >
      {MODES.map((each) => (
        <Switch key={each.value} name={each.value} text={each.label} />
      ))}
    </ContentSwitcher>
  );
}

/** The level a mode takes: how much mist in Manual, the humidity to keep in Auto and Sleep. */
export function ModeLevel({ mode, mist, targetHumidity, onMist, onTarget }) {
  return mode === 'manual' ? (
    <Level label="Mist" hint={(value) => `${value} of 6`} min={1} max={6} value={mist} onSend={onMist} />
  ) : (
    <Level
      key={mode} // Auto and Sleep keep a target each
      label="Keep the room at"
      hint={(value) => `${value}%`}
      min={30}
      max={90}
      value={targetHumidity}
      onSend={onTarget}
    />
  );
}

/** A humidifier's panel: the room's humidity, the tank, its mode and that mode's level. */
export function HumidifierControls({ target, state }) {
  const set = (change) =>
    act({ ...target, set: state.on || 'on' in change ? change : { on: true, ...change } });
  const [mode, hold] = useHeld(state.mode ?? 'auto');
  return (
    <section>
      <dl className="readings">
        <div>
          <dt>Humidity now</dt>
          <dd className="num">{state.humidity ?? '–'}%</dd>
        </div>
      </dl>
      {state.tankEmpty && (
        <InlineNotification
          kind="warning"
          lowContrast
          hideCloseButton
          title="The tank is empty."
          subtitle="It starts again once it is filled."
        />
      )}
      <ModeSwitch value={mode} onChange={(next) => (hold(next), set({ mode: next }))} />
      <ModeLevel
        mode={mode}
        mist={state.mist}
        targetHumidity={state.targetHumidity}
        onMist={(mist) => set({ mist })}
        onTarget={(targetHumidity) => set({ targetHumidity })}
      />
    </section>
  );
}
