import { h } from './dom.js';
import { HeldInput } from './held-input.js';
import { touchSlider } from './touch-slider.js';

/** True when a capability exists and a client may set it. */
export const writable = (descriptor) => Boolean(descriptor) && descriptor.access !== 'r';

export const capitalise = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/** Shown on a control whose device cannot report the value, so a person knows not to trust it blindly. */
export const ASSUMED_TEXT = 'As last set here';

const LABELS = {
  on: 'Power',
  brightness: 'Brightness',
  kelvin: 'Temperature',
  color: 'Colour',
  gradient: 'Gradient',
  gradientStyle: 'Gradient style',
  effect: 'Effect',
  speed: 'Speed',
};

/** A capability's name as a person reads it; one the page has never heard of is spelled out ("fanMode" → "Fan mode"). */
export const labelFor = (name) => LABELS[name] ?? capitalise(name.replace(/([A-Z])/g, ' $1').toLowerCase());

/** An enum value as a person reads it: "candle" → "Candle", "none" → "None". */
export const valueLabel = (value) => capitalise(String(value).replace(/_/g, ' '));

/** Kelvin moves in steps a person can see; finer steps would only add requests while dragging. */
const STEP = { kelvin: 50 };

/**
 * The capabilities of a group: every name any member has. A number spans the widest range, an
 * enum offers every member's values, and a value is writable when any member can take it (the
 * server sends each member the keys it has, clamped to its range).
 */
export function union(capabilityMaps) {
  const merged = {};
  for (const map of capabilityMaps) {
    for (const [name, descriptor] of Object.entries(map)) {
      const seen = merged[name];
      if (!seen) {
        merged[name] = { ...descriptor, ...(descriptor.values && { values: [...descriptor.values] }) };
        continue;
      }
      if (descriptor.access !== 'r') delete seen.access;
      if (descriptor.assumed) seen.assumed = true;
      if ('min' in descriptor) seen.min = Math.min(seen.min, descriptor.min);
      if ('max' in descriptor) seen.max = Math.max(seen.max, descriptor.max);
      for (const value of descriptor.values ?? []) if (!seen.values.includes(value)) seen.values.push(value);
    }
  }
  return merged;
}

/**
 * A labelled block of a sheet: the label, an optional live value on the right, the control, and
 * the "As last set here" caption when the device cannot report this value.
 */
export function field(label, descriptor, control, valueNode = null) {
  const head = h('div', { class: 'field-head' }, [h('span', { class: 'field-label', textContent: label })]);
  if (valueNode) head.append(valueNode);
  const block = h('div', { class: 'sheet-field' }, [head, control]);
  if (descriptor?.assumed) block.append(h('p', { class: 'assumed', textContent: ASSUMED_TEXT }));
  return block;
}

const unitText = (value, unit) => (unit === '%' ? `${value}%` : unit ? `${value} ${unit}` : String(value));

/**
 * A control for one capability, built from its descriptor alone: a switch for a boolean, a
 * slider for a number, a select for an enum. Colours, lists and loops have components of their
 * own, so they get null here. Built once; `sync` keeps it in step with the server.
 *
 * @param {string} name capability name, the key sent in a Change
 * @param {object} descriptor
 * @param {object} options
 * @param {number} options.holdMs see HeldInput
 * @param {(change: object) => void} options.onChange
 * @param {string} [options.label]
 * @param {string} [options.spokenName] what the control belongs to, for screen readers ("Desk lamp")
 */
export function buildControl(
  name,
  descriptor,
  { holdMs, onChange, label = labelFor(name), spokenName = '' },
) {
  let element;
  let view;
  let valueNode = null;
  if (descriptor.type === 'boolean') {
    element = h('input', { type: 'checkbox', class: 'switch-input', attrs: { role: 'switch' } });
    view = h('label', { class: 'switch' }, [element, h('span', { class: 'switch-track' })]);
  } else if (descriptor.type === 'number') {
    element = h('input', {
      type: 'range',
      class: `slider slider-${name === 'kelvin' ? 'temperature' : name}`,
      min: descriptor.min,
      max: descriptor.max,
      step: STEP[name] ?? 1,
    });
    view = touchSlider(element);
    valueNode = h('span', { class: 'field-value' });
  } else if (descriptor.type === 'enum') {
    element = h(
      'select',
      { class: 'select' },
      descriptor.values.map((value) => h('option', { value, textContent: valueLabel(value) })),
    );
    view = element;
  } else {
    return null;
  }
  element.setAttribute('aria-label', `${spokenName} ${label}`.trim());
  const showValue = () => {
    if (valueNode) valueNode.textContent = unitText(input.value, descriptor.unit);
  };
  const input = new HeldInput(element, {
    holdMs,
    onInput: (value) => {
      showValue();
      onChange({ [name]: value });
    },
  });
  return {
    name,
    input,
    element: field(label, descriptor, view, valueNode),
    sync(value) {
      input.sync(value);
      showValue();
    },
    /** Shows a value at once, as when a person picks another light to edit. */
    reset(value) {
      input.release();
      input.sync(value);
      showValue();
    },
  };
}
