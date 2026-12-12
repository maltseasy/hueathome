import { SidePanel } from '@carbon/ibm-products';
import { Power as PowerIcon } from '@carbon/icons-react';
import { Button, IconButton, RadioTile, SelectableTile, Slider, TextInput, TileGroup } from '@carbon/react';
import { useMediaQuery, useThrottledCallback } from '@mantine/hooks';
import { useEffect, useId, useRef, useState } from 'react';
import { cx } from './look.jsx';

/** A control shows what the finger set for a moment, then the server's value again. The third value says
 *  whether the finger's is the one shown. */
export function useHeld(value) {
  const [held, setHeld] = useState(null);
  useEffect(() => {
    if (held === null) return undefined;
    const timer = setTimeout(() => setHeld(null), 2000);
    return () => clearTimeout(timer);
  }, [held]);
  return [held ?? value, setHeld, held !== null];
}

/** The square power button, lit in the colour of what it switches (the `--solid` and `--ink` around it). */
export function Power({ name, on, onSend }) {
  const [shown, hold] = useHeld(on);
  const press = (event) => {
    event.stopPropagation(); // not also a tap on the tile it sits on
    hold(!shown);
    onSend(!shown);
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
      onClick={press}
    >
      <PowerIcon size={20} />
    </IconButton>
  );
}

/** Carbon's large breakpoint, where its side navigation stays open: room for the panel beside the page. */
export const useWide = () => useMediaQuery('(min-width: 66rem)');

/**
 * The panel, Carbon's side panel: over the page on a phone (all of its width), and on a laptop, with
 * `beside`, next to the page, which stays in use, so a tap on another tile shows that one.
 */
export function Sheet({ opened, onClose, title, subtitle, actions, children, beside = false }) {
  const wide = useWide();
  const slide = wide && beside;
  // Beside the page the panel narrows it; if the window narrows meanwhile, the page gets its width back.
  useEffect(() => {
    if (beside && !slide) document.querySelector('#main-content')?.style.removeProperty('margin-inline-end');
  }, [beside, slide]);
  // Over the page the panel closes on Escape by itself; beside it, it does not.
  useEffect(() => {
    if (!opened || !slide) return undefined;
    const key = (event) => event.key === 'Escape' && onClose();
    document.addEventListener('keydown', key, true); // first: a slider under focus keeps Escape to itself
    return () => document.removeEventListener('keydown', key, true);
  }, [opened, slide, onClose]);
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
      actions={actions}
      closeIconDescription="Close"
      selectorPrimaryFocus=".panel-start"
    >
      {/* Where focus starts, so it is not on the close button with its tooltip showing. */}
      <span className="panel-start" tabIndex={-1} />
      {children}
    </SidePanel>
  );
}

/**
 * A few choices, all in view and one tap each, as Carbon's tiles in a grid: one of them, or with `multiple`,
 * any number. `wide` gives each tile more room, for long names.
 */
export function Choice({ label, data, value, onChange, multiple = false, wide = false }) {
  const name = useId();
  if (multiple) {
    const flip = (one) =>
      onChange(value.includes(one) ? value.filter((each) => each !== one) : [...value, one]);
    return (
      <fieldset className={cx('choice', wide && 'wide')}>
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
      <TileGroup legend={label} name={name} valueSelected={value} onChange={(chosen) => onChange(chosen)}>
        {data.map((each) => (
          <RadioTile key={each.value} id={`${name}-${each.value}`} value={each.value}>
            {each.label}
          </RadioTile>
        ))}
      </TileGroup>
    </div>
  );
}

/** Carbon's slider, following the finger and sending about five values a second while it moves.
 *  `hint` says the value in words after the label ("Brightness · 60%"). */
export function Level({ label, hint, value, onSend, className, min, max, step = 1 }) {
  const [shown, hold, holding] = useHeld(value ?? min);
  const send = useThrottledCallback(onSend, 200);
  // While the finger's value is held, Carbon's slider keeps its own: handing it each value back would race
  // its own state one step behind, forever. It takes the server's again once nothing is held.
  const given = useRef(shown);
  if (!holding) given.current = shown;
  // If the server did not take the finger's value, the slider is started again on the server's.
  const moved = useRef(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (holding || moved.current === null) return;
    if (moved.current !== shown) setRound((n) => n + 1);
    moved.current = null;
  }, [holding, shown]);
  const move = ({ value: next }) => {
    if (next === shown) return;
    moved.current = next;
    hold(next);
    send(next);
  };
  return (
    <div className={cx('level', className)}>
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

/** A button that asks once more before it acts: Carbon's danger tertiary (or the `kind` given), then danger. */
export function Confirm({ onConfirm, children, size = 'md', kind = 'danger--tertiary', className }) {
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
      {armed ? 'Tap again to confirm' : children}
    </Button>
  );
}

/** A name that is saved when the field is left. */
export function NameField({ name, onSave }) {
  const id = useId();
  const save = (event) => {
    const typed = event.currentTarget.value.trim();
    if (typed && typed !== name) onSave(typed);
  };
  return <TextInput key={name} id={id} labelText="Name" defaultValue={name} maxLength={32} onBlur={save} />;
}
