import { SidePanel } from '@carbon/ibm-products';
import { Edit, Power as PowerIcon } from '@carbon/icons-react';
import {
  Button,
  IconButton,
  InlineNotification,
  RadioTile,
  SelectableTile,
  Slider,
  TextInput,
  TileGroup,
} from '@carbon/react';
import { useMediaQuery, useThrottledCallback } from '@mantine/hooks';
import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { PRESETS, refocus } from './api.js';
import { cx, tint } from './look.jsx';

/** A held value is let go after this long, should its request never return. */
const HOLD_MS = 10_000;

/**
 * A control shows what the finger set until the request for it has returned (the server's word of the change
 * arrives first), then the server's value again. `hold(next)` shows it; `sent(request)` lets go when that
 * request returns, unless the finger has moved since. The last value says whether the finger's is shown.
 */
export function useHeld(value) {
  const [held, setHeld] = useState(null);
  const moves = useRef(0);
  useEffect(() => {
    if (held === null) return undefined;
    const timer = setTimeout(() => setHeld(null), HOLD_MS);
    return () => clearTimeout(timer);
  }, [held]);
  const hold = (next) => {
    moves.current += 1;
    setHeld(next);
  };
  const sent = (request) => {
    const then = moves.current;
    Promise.resolve(request).finally(() => then === moves.current && setHeld(null));
  };
  return [held ?? value, hold, sent, held !== null];
}

/** The square power button, lit in the colour of what it switches (the `--solid` and `--ink` around it). */
export function Power({ name, on, onSend, disabled }) {
  const [shown, hold, sent] = useHeld(on);
  const press = (event) => {
    event.stopPropagation(); // not also a tap on the tile it sits on
    hold(!shown);
    sent(onSend(!shown));
  };
  return (
    <IconButton
      className={cx('power', shown && 'on')}
      kind="ghost"
      size="lg"
      align="bottom-start"
      label={`${name}: ${shown ? 'switch off' : 'switch on'}`}
      role="switch"
      aria-checked={shown}
      disabled={disabled}
      onClick={press}
    >
      <PowerIcon size={20} />
    </IconButton>
  );
}

/** Carbon's large breakpoint, where its side navigation stays open: room for the panel beside the page. */
export const useWide = () => useMediaQuery('(min-width: 66rem)');

/** Whether the server is lost. */
export const Offline = createContext(false);

/** That the server is lost: what is shown may be old, and nothing can be changed until it is back. */
export const Lost = () => (
  <InlineNotification
    className="lost"
    kind="error"
    lowContrast
    hideCloseButton
    title="Can't reach the server. Trying again…"
  />
);

/** What may be old while the server is lost, and cannot be changed: dimmed, and inert until it is back. */
export function Live({ children }) {
  const offline = useContext(Offline);
  return (
    <div inert={offline} className={cx(offline && 'stale')}>
      {children}
    </div>
  );
}

/**
 * The panel, Carbon's side panel: over the page on a phone (all of its width), and on a laptop, with
 * `beside`, next to the page, which stays in use, so a tap on another tile shows that one. `from` holds
 * what opened it, where the keyboard goes back to.
 */
export function Sheet({
  opened,
  onClose,
  title,
  subtitle,
  actions,
  children,
  beside = false,
  from,
  onRename,
  unnamed = false,
}) {
  // With `onRename`, a button by the title puts the name in a field right there, until it is saved or left;
  // what is `unnamed` (a new scene) has the field from the start, empty.
  const [renaming, setRenaming] = useState(unnamed);
  useEffect(() => setRenaming(unnamed), [title, opened, unnamed]);
  const wide = useWide();
  const offline = useContext(Offline);
  const slide = wide && beside;
  // Beside the page the panel narrows it; if the window narrows meanwhile, the page gets its width back.
  useEffect(() => {
    if (beside && !slide) document.querySelector('#main-content')?.style.removeProperty('margin-inline-end');
  }, [beside, slide]);
  // Over the page the panel closes on Escape by itself; beside it, it does not.
  useEffect(() => {
    if (!opened || !slide) return undefined;
    // One that is open over the page (a press's editor, opened from a button's panel) takes Escape first.
    const over = () => document.querySelector('.c4p--side-panel__overlay');
    const key = (event) => event.key === 'Escape' && !over() && onClose();
    document.addEventListener('keydown', key, true); // first: a slider under focus keeps Escape to itself
    return () => document.removeEventListener('keydown', key, true);
  }, [opened, slide, onClose]);
  // Carbon hands the keyboard back with a bare `focus()`, which also scrolls: it is given this to call instead.
  const opener = { current: { focus: () => refocus(from?.current) } };
  return (
    <SidePanel
      open={opened}
      onRequestClose={onClose}
      title={title}
      subtitle={subtitle}
      size="md"
      slideIn={slide}
      selectorPageContent={slide ? '#main-content' : undefined}
      includeOverlay={!slide}
      preventCloseOnClickOutside={slide}
      actions={actions?.map((action) => ({ ...action, disabled: offline || action.disabled }))}
      actionToolbarButtons={
        onRename && [
          {
            label: 'Rename',
            renderIcon: Edit,
            hasIconOnly: true,
            disabled: offline,
            onClick: () => setRenaming(!renaming),
          },
        ]
      }
      launcherButtonRef={opener}
      closeIconDescription="Close"
      selectorPrimaryFocus=".panel-start"
    >
      {/* Where focus starts, so it is not on the close button with its tooltip showing. */}
      <span className="panel-start" tabIndex={-1} />
      {offline && !slide && <Lost />}
      <Live>
        {onRename && renaming && (
          <div className="panel-rename">
            <NameField
              name={unnamed ? '' : title}
              onSave={onRename}
              onDone={() => setRenaming(false)}
              autoFocus={!unnamed}
            />
          </div>
        )}
        {children}
      </Live>
    </SidePanel>
  );
}

/** What a panel shows starts at the panel's top: from a room to one of its lights or scenes, or back, nothing
 *  stays scrolled. The ref goes on the content's first element. */
export function useTop() {
  const top = useRef(null);
  useLayoutEffect(() => {
    top.current?.closest('.c4p--side-panel__inner-content')?.scrollTo(0, 0);
  }, []);
  return top;
}

/**
 * A few choices, all in view and one tap each, as Carbon's tiles in a grid: one of them, or with `multiple`,
 * any number. `wide` gives each tile more room, for long names. Anything else names the group for a screen
 * reader, where it has no `label` of its own.
 */
export function Choice({ label, data, value, onChange, multiple = false, wide = false, ...rest }) {
  const name = useId();
  if (multiple) {
    const flip = (one) =>
      onChange(value.includes(one) ? value.filter((each) => each !== one) : [...value, one]);
    return (
      <fieldset {...rest} className={cx('choice', wide && 'wide')}>
        {label && <legend>{label}</legend>}
        <div className="choices">
          {data.map((each) => (
            <SelectableTile
              key={each.value}
              id={`${name}-${each.value}`}
              value={each.value}
              selected={value.includes(each.value)}
              onChange={() => flip(each.value)}
            >
              {each.label}
            </SelectableTile>
          ))}
        </div>
      </fieldset>
    );
  }
  return (
    <div className={cx('choice', wide && 'wide')}>
      <TileGroup
        {...rest}
        legend={label}
        name={name}
        valueSelected={value}
        onChange={(chosen) => onChange(chosen)}
      >
        {data.map((each) => (
          <RadioTile key={each.value} id={`${name}-${each.value}`} value={each.value}>
            {each.label}
          </RadioTile>
        ))}
      </TileGroup>
    </div>
  );
}

/** The presets in one row, each in the colour of the light it sets; `chosen`: the name of the one marked. */
export function PresetRow({ chosen, onChoose }) {
  const group = useId();
  return (
    <div className="choice presets">
      {/* Never undefined: Carbon would keep the last one marked, and a second tap on it would send nothing. */}
      <TileGroup legend="Preset" name={group} valueSelected={chosen ?? ''} onChange={onChoose}>
        {PRESETS.map(([each, kelvin, brightness]) => (
          <div key={each} className="preset" style={tint(kelvin, brightness)}>
            <RadioTile id={`${group}-${each}`} value={each}>
              {each}
            </RadioTile>
          </div>
        ))}
      </TileGroup>
    </div>
  );
}

/** A throttled send that does not lose its last value when its control goes away before that was sent: a
 *  panel closed, or another light picked, right after a slider or a colour was moved. */
export function useThrottledSend(send, ms) {
  const latest = useRef(send);
  latest.current = send;
  const unsent = useRef(null); // what was last asked for, until it has gone out
  const throttled = useThrottledCallback((...args) => {
    unsent.current = null;
    latest.current(...args);
  }, ms);
  useEffect(() => () => unsent.current && latest.current(...unsent.current), []);
  return (...args) => {
    unsent.current = args;
    throttled(...args);
  };
}

/** Carbon's slider, following the finger and sending about five values a second while it moves.
 *  `hint` says the value in words after the label ("Brightness · 60%"). */
export function Level({ label, hint, value, onSend, className, min, max, step = 1 }) {
  const [shown, hold, sent, holding] = useHeld(value ?? min);
  const send = useThrottledSend((next) => sent(onSend(next)), 200);
  // While the finger's value is held, Carbon's slider keeps its own: handing it each value back would race
  // its own state one step behind, forever. It takes the server's again once nothing is held.
  const given = useRef(shown);
  // Carbon's slider says every value it is handed back as a change, a moment later. By then the server's may
  // have moved on (a room's average, while its lights are set one by one), so that what comes back is not what
  // is shown: taken for a finger's, it would set the whole room to that average. What was handed to it since a
  // finger last came down is therefore never a finger's.
  const handed = useRef(new Set());
  if (!holding && given.current !== shown) {
    given.current = shown;
    handed.current.add(shown);
  }
  const touch = () => handed.current.clear();
  // If the server did not take the finger's value, the slider is started again on the server's.
  const moved = useRef(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (holding || moved.current === null) return;
    if (moved.current !== shown) setRound((n) => n + 1);
    moved.current = null;
  }, [holding, shown]);
  const move = ({ value: next }) => {
    if (next === shown || handed.current.has(next)) return;
    handed.current.clear();
    moved.current = next;
    hold(next);
    send(next);
  };
  return (
    <div className={cx('level', className)} onPointerDownCapture={touch} onKeyDownCapture={touch}>
      <Slider
        key={round}
        labelText={hint ? `${label} · ${hint(shown)}` : label}
        value={given.current}
        min={min}
        max={max}
        step={step}
        onChange={move}
        hideTextInput
        formatLabel={() => ''}
      />
    </div>
  );
}

/** A button that asks once more before it acts: Carbon's danger tertiary (or the `kind` given), then danger,
 *  saying `armedLabel`. */
export function Confirm({
  onConfirm,
  children,
  armedLabel = 'Tap again to confirm',
  size = 'md',
  kind = 'danger--tertiary',
  className,
}) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return undefined;
    const timer = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(timer);
  }, [armed]);
  return (
    <Button
      className={className}
      size={size}
      kind={armed ? 'danger' : kind}
      onClick={(event) => {
        event.stopPropagation();
        if (armed) onConfirm();
        else setArmed(true);
      }}
    >
      {armed ? armedLabel : children}
    </Button>
  );
}

/** A name, saved when the field is left or on Enter. Left empty, or refused, the saved one comes back. */
export function NameField({ name, onSave, onDone, autoFocus = false }) {
  const id = useId();
  const [typed, setTyped] = useState(null); // what is in the field while that is not the saved name
  const save = async () => {
    const next = typed?.trim();
    // A name the server refuses stays in the field, to be put right.
    if (next && next !== name && !(await onSave(next))) return;
    setTyped((now) => (now === typed ? null : now)); // unless typing went on meanwhile
    onDone?.();
  };
  return (
    <TextInput
      id={id}
      labelText="Name"
      autoFocus={autoFocus}
      maxLength={32}
      value={typed ?? name}
      onChange={(event) => setTyped(event.currentTarget.value)}
      onBlur={save}
      onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
    />
  );
}
