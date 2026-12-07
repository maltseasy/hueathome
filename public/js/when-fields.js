import { h } from './dom.js';

const MINUTE = 60_000;
const DAYS = [
  ['mon', 'Mon'],
  ['tue', 'Tue'],
  ['wed', 'Wed'],
  ['thu', 'Thu'],
  ['fri', 'Fri'],
  ['sat', 'Sat'],
  ['sun', 'Sun'],
];
const KINDS = [
  ['time', 'Time'],
  ['sunrise', 'Sunrise'],
  ['sunset', 'Sunset'],
  ['timer', 'Timer'],
];

/** An error to show at one field of the editor. */
export const fieldError = (field, message) => Object.assign(new Error(message), { field });

const timeInput = (label) =>
  h('input', { type: 'time', class: 'text-input', attrs: { 'aria-label': label } });
const textInput = (label, placeholder) =>
  h('input', {
    type: 'text',
    class: 'text-input',
    placeholder,
    inputMode: 'numeric',
    attrs: { 'aria-label': label },
  });
const labelled = (text, ...children) =>
  h('label', { class: 'field' }, [h('span', { class: 'field-label', textContent: text }), ...children]);

/**
 * The "When" part of the automation editor: at a time, at sunrise or sunset (with minutes before
 * or after), or a timer in minutes; then the weekdays and optional dates for the first three.
 */
export class WhenFields {
  #kinds = {};
  #time = timeInput('Time');
  #offset = h('input', {
    type: 'number',
    class: 'text-input',
    min: 0,
    max: 180,
    inputMode: 'numeric',
    attrs: { 'aria-label': 'Minutes' },
  });
  #side = h('select', { class: 'text-input', attrs: { 'aria-label': 'Before or after' } }, [
    h('option', { value: 'before', textContent: 'minutes before' }),
    h('option', { value: 'after', textContent: 'minutes after' }),
  ]);
  #minutes = h('input', {
    type: 'number',
    class: 'text-input',
    min: 1,
    inputMode: 'numeric',
    attrs: { 'aria-label': 'Minutes from now' },
  });
  #timerHint = h('p', { class: 'field-hint' });
  #days = new Map();
  #from = textInput('From date', 'MM-DD');
  #to = textInput('To date', 'MM-DD');
  #noPlace = h('p', {
    class: 'notice notice-inline',
    textContent: 'Set your location in Settings to use sunrise and sunset.',
  });
  #rows;
  /** The trigger as it was opened, kept when a timer is not started again. */
  #opened = null;

  constructor() {
    const segments = KINDS.map(([value, label]) => {
      const input = h('input', { type: 'radio', name: 'when-kind', value });
      input.addEventListener('change', () => this.#paint());
      this.#kinds[value] = input;
      return h('label', { class: 'segment' }, [input, h('span', { textContent: label })]);
    });
    const dayChips = DAYS.map(([value, label]) => {
      const chip = h('button', { type: 'button', class: 'chip day-chip', textContent: label });
      chip.addEventListener('click', () =>
        chip.setAttribute('aria-pressed', String(chip.getAttribute('aria-pressed') !== 'true')),
      );
      this.#days.set(value, chip);
      return chip;
    });
    this.#rows = {
      time: labelled('At', this.#time),
      sun: h('div', { class: 'field when-sun' }, [
        h('div', { class: 'action-level' }, [this.#offset, this.#side]),
      ]),
      timer: labelled('In how many minutes', this.#minutes, this.#timerHint),
      days: h('div', { class: 'field', attrs: { role: 'group', 'aria-label': 'Days' } }, [
        h('span', { class: 'field-label', textContent: 'Days' }),
        h('div', { class: 'day-chips' }, dayChips),
      ]),
      dates: h('div', { class: 'field' }, [
        h('span', { class: 'field-label', textContent: 'Only on these dates (optional)' }),
        h('span', { class: 'field-hint', textContent: 'MM-DD for every year, or YYYY-MM-DD for one year.' }),
        h('div', { class: 'action-level' }, [this.#from, this.#to]),
      ]),
    };
    this.element = h('div', { class: 'when-fields' }, [
      h(
        'div',
        { class: 'segments segments-4', attrs: { role: 'radiogroup', 'aria-label': 'When' } },
        segments,
      ),
      this.#rows.time,
      this.#rows.sun,
      this.#noPlace,
      this.#rows.timer,
      this.#rows.days,
      this.#rows.dates,
    ]);
    this.fill({ time: '07:00' });
  }

  /** Shows a trigger: an automation's `when`, or a preset's. */
  fill(when) {
    this.#opened = when;
    const kind = when.at !== undefined || when.inMs !== undefined ? 'timer' : (when.sun ?? 'time');
    this.#kinds[kind].checked = true;
    this.#time.value = when.time ?? '07:00';
    const offset = when.offsetMs ?? 0;
    this.#offset.value = String(Math.abs(offset) / MINUTE);
    this.#side.value = offset > 0 ? 'after' : 'before';
    this.#minutes.value = when.inMs ? String(when.inMs / MINUTE) : '';
    this.#timerHint.textContent = when.at
      ? `Runs at ${new Date(when.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. Enter minutes to start it again.`
      : '';
    for (const [day, chip] of this.#days)
      chip.setAttribute('aria-pressed', String(!when.days || when.days.includes(day)));
    this.#from.value = when.from ?? '';
    this.#to.value = when.to ?? '';
    this.#paint();
  }

  /** Whether the home has a location, for the sunrise and sunset notice. */
  set hasPlace(value) {
    this.element.classList.toggle('has-place', value);
    this.#paint();
  }

  get #kind() {
    return Object.keys(this.#kinds).find((kind) => this.#kinds[kind].checked);
  }

  /** The `when` to save; for a timer left as it was, the one it was opened with. */
  value() {
    const kind = this.#kind;
    if (kind === 'timer') {
      if (this.#minutes.value === '' && this.#opened?.at) return { at: this.#opened.at };
      const minutes = Number(this.#minutes.value);
      if (!Number.isInteger(minutes) || minutes < 1) {
        throw fieldError('when', 'Enter the whole number of minutes until it runs.');
      }
      return { inMs: minutes * MINUTE };
    }
    const when = {};
    if (kind === 'time') {
      if (!this.#time.value) throw fieldError('when', 'Enter the time it runs.');
      when.time = this.#time.value;
    } else {
      when.sun = kind;
      const minutes = Number(this.#offset.value || 0);
      if (minutes) when.offsetMs = minutes * MINUTE * (this.#side.value === 'before' ? -1 : 1);
    }
    const days = [...this.#days].filter(([, chip]) => chip.getAttribute('aria-pressed') === 'true');
    if (days.length === 0) throw fieldError('when', 'Choose at least one day.');
    if (days.length < 7) when.days = days.map(([day]) => day);
    if (this.#from.value.trim()) when.from = this.#from.value.trim();
    if (this.#to.value.trim()) when.to = this.#to.value.trim();
    return when;
  }

  #paint() {
    const kind = this.#kind;
    this.#rows.time.hidden = kind !== 'time';
    this.#rows.sun.hidden = kind !== 'sunrise' && kind !== 'sunset';
    this.#rows.timer.hidden = kind !== 'timer';
    this.#rows.days.hidden = kind === 'timer';
    this.#rows.dates.hidden = kind === 'timer';
    this.#noPlace.hidden = this.#rows.sun.hidden || this.element.classList.contains('has-place');
    const sun = `${kind === 'sunset' ? 'sunset' : 'sunrise'}`;
    this.#side.options[0].textContent = `min before ${sun}`;
    this.#side.options[1].textContent = `min after ${sun}`;
  }
}
