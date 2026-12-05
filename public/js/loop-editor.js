import { ColorRow } from './color-row.js';
import { ColorWheel } from './color-wheel.js';
import { h } from './dom.js';
import { HeldInput } from './held-input.js';
import { touchSlider } from './touch-slider.js';

/** Palettes to start from: one tap and Play is a loop. */
export const STARTER_PALETTES = [
  { name: 'Sunset', colors: ['#ff7a1a', '#ff4d6d', '#7b2cbf', '#ffd166'] },
  { name: 'Ocean', colors: ['#00b4d8', '#0057ff', '#00e0c6'] },
  { name: 'Forest', colors: ['#1fa34a', '#9be000', '#00b37a'] },
  { name: 'Candy', colors: ['#ff5cb8', '#9b5cff', '#4d7cff'] },
  { name: 'Fire', colors: ['#ff2a00', '#ff7b00', '#ffb800'] },
  { name: 'Rainbow', colors: ['#ff0000', '#ffa500', '#ffff00', '#00ff00', '#0000ff', '#8b00ff'] },
];
/** The speed slider's ends: five minutes a turn is a slow drift, five seconds the server's fastest. */
const SLOWEST_MS = 300_000;
const FASTEST_MS = 5000;
const DEFAULT_PERIOD_MS = 60_000;
/** A palette of one colour is not a loop; more than nine no longer reads as a palette. */
const MIN_COLORS = 2;
const MAX_COLORS = 9;

/** Slider position 0 (slow) to 100 (fast) to a period, on a log scale so each step feels the same. */
export const periodFor = (speed) => Math.round(SLOWEST_MS * (FASTEST_MS / SLOWEST_MS) ** (speed / 100));
export const speedFor = (periodMs) =>
  Math.min(
    100,
    Math.max(0, Math.round((100 * Math.log(periodMs / SLOWEST_MS)) / Math.log(FASTEST_MS / SLOWEST_MS))),
  );

/**
 * Colours that move: a palette of 2 to 9 colour chips (the selected one is edited with its own
 * wheel), six starter palettes, a Slow…Fast speed slider, and Play or Stop. While the lights play,
 * every edit is sent at once, and the server keeps their place so a speed change never jumps.
 */
export class LoopEditor {
  #onChange;
  #holdMs;
  #colors = [...STARTER_PALETTES[0].colors];
  #periodMs = DEFAULT_PERIOD_MS;
  #playing = false;
  /** Until when the palette, speed and play state are the person's rather than the server's. */
  #heldUntil = 0;
  #chips;
  #add = h('button', {
    type: 'button',
    class: 'chip chip-action',
    textContent: '+',
    attrs: { 'aria-label': 'Add a colour to the loop' },
  });
  #remove = h('button', {
    type: 'button',
    class: 'chip chip-action',
    textContent: '−',
    attrs: { 'aria-label': 'Remove this colour from the loop' },
  });
  #wheel;
  #speed;
  #play = h('button', { type: 'button', class: 'button play-button' });

  /**
   * @param {object} options
   * @param {number} options.holdMs
   * @param {(change: object) => void} options.onChange
   * @param {string} options.spokenName
   */
  constructor({ holdMs, onChange, spokenName }) {
    this.#onChange = onChange;
    this.#holdMs = holdMs;
    this.#chips = new ColorRow({
      label: 'Loop colours',
      onSelect: () => this.#wheel.reset(this.#selectedColor()),
      extra: [this.#add, this.#remove],
    });
    this.#add.addEventListener('click', () => this.#addColor());
    this.#remove.addEventListener('click', () => this.#removeColor());
    this.#wheel = new ColorWheel({
      holdMs,
      onPick: (hex) => this.#pick(hex),
      label: `${spokenName} loop colour`,
    });
    const palettes = STARTER_PALETTES.map(({ name, colors }) => {
      const button = h('button', { type: 'button', class: 'palette' }, [
        h('span', { class: 'palette-swatch', attrs: { 'aria-hidden': 'true' } }),
        h('span', { class: 'palette-name', textContent: name }),
      ]);
      button.firstChild.style.background = `linear-gradient(90deg, ${colors.join(', ')})`;
      button.addEventListener('click', () => this.#edit(() => (this.#colors = [...colors]), true));
      return button;
    });
    const input = h('input', { type: 'range', class: 'slider slider-speed', min: 0, max: 100, step: 1 });
    input.setAttribute('aria-label', `${spokenName} loop speed`);
    this.#speed = new HeldInput(input, {
      holdMs,
      onInput: (value) => this.#edit(() => (this.#periodMs = periodFor(Number(value)))),
    });
    this.#play.addEventListener('click', () => this.#toggle());
    this.element = h('section', { class: 'sheet-section loop-editor' }, [
      h('h3', { class: 'sheet-section-title', textContent: 'Loop' }),
      h('div', { class: 'palettes', attrs: { role: 'group', 'aria-label': 'Starter palettes' } }, palettes),
      this.#chips.element,
      this.#wheel.element,
      h('div', { class: 'sheet-field' }, [
        h('div', { class: 'field-head' }, [h('span', { class: 'field-label', textContent: 'Speed' })]),
        touchSlider(input),
        h('div', { class: 'slider-ends', attrs: { 'aria-hidden': 'true' } }, [
          h('span', { textContent: 'Slow' }),
          h('span', { textContent: 'Fast' }),
        ]),
      ]),
      this.#play,
    ]);
    this.#paint(true);
  }

  /** Follows the server's loop (null when none plays), except while the person is editing. */
  sync(loop) {
    if (Date.now() < this.#heldUntil) return;
    this.#playing = Boolean(loop);
    if (loop) {
      this.#colors = [...loop.colors];
      this.#periodMs = loop.periodMs;
    }
    this.#paint(false);
  }

  /** Shows `loop` now, as for a newly picked light. */
  reset(loop) {
    this.release();
    this.sync(loop);
    this.#chips.select('0');
    this.#wheel.reset(this.#selectedColor());
  }

  release() {
    this.#heldUntil = 0;
    this.#speed.release();
    this.#wheel.release();
  }

  setDisabled(disabled) {
    this.#play.disabled = disabled;
    this.#wheel.setDisabled(disabled);
    this.#speed.element.disabled = disabled;
  }

  get #loop() {
    return { colors: [...this.#colors], periodMs: this.#periodMs };
  }

  #selectedColor() {
    return this.#colors[Number(this.#chips.selected ?? 0)] ?? this.#colors[0];
  }

  /** Applies a change of palette or speed; while playing it is sent at once. */
  #edit(apply, resetWheel = false) {
    apply();
    this.#heldUntil = Date.now() + this.#holdMs;
    this.#paint(resetWheel);
    if (this.#playing) this.#onChange({ loop: this.#loop });
  }

  #pick(hex) {
    const index = Number(this.#chips.selected ?? 0);
    this.#edit(() => (this.#colors[index] = hex));
  }

  #addColor() {
    if (this.#colors.length >= MAX_COLORS) return;
    this.#edit(() => this.#colors.push(this.#colors.at(-1)));
    this.#chips.select(String(this.#colors.length - 1));
    this.#paint(true);
  }

  #removeColor() {
    const index = Number(this.#chips.selected ?? 0);
    if (this.#colors.length <= MIN_COLORS) return;
    this.#edit(() => this.#colors.splice(index, 1));
    this.#chips.select(String(Math.max(0, index - 1)));
    this.#paint(true);
  }

  #toggle() {
    this.#playing = !this.#playing;
    this.#heldUntil = Date.now() + this.#holdMs;
    this.#paint(false);
    this.#onChange({ loop: this.#playing ? this.#loop : null });
  }

  #paint(resetWheel) {
    this.#chips.update(
      this.#colors.map((color, index) => ({ key: String(index), label: String(index + 1), color })),
    );
    this.#add.disabled = this.#colors.length >= MAX_COLORS;
    this.#remove.disabled = this.#colors.length <= MIN_COLORS;
    this.#speed.sync(speedFor(this.#periodMs));
    this.#play.textContent = this.#playing ? 'Stop' : 'Play';
    this.#play.classList.toggle('button-secondary', this.#playing);
    if (resetWheel) this.#wheel.reset(this.#selectedColor());
    else this.#wheel.sync(this.#selectedColor());
  }
}
