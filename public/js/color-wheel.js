import { h } from './dom.js';

/** Travel before a touch counts as a drag (as touchSlider); less than this on release is a tap. */
const DRAG_START_PX = 8;
/** How far one arrow key moves hue (degrees) or saturation (percent). */
const KEY_STEP = 5;

export const PRESET_COLORS = [
  ['Red', '#ff5a4d'],
  ['Orange', '#ff9a3c'],
  ['Yellow', '#ffd23c'],
  ['Green', '#5bd66b'],
  ['Cyan', '#3cc8d8'],
  ['Blue', '#4d7cff'],
  ['Purple', '#9b5cff'],
  ['Pink', '#ff5cb8'],
];

const hex2 = (unit) =>
  Math.round(unit * 255)
    .toString(16)
    .padStart(2, '0');

/** Hue in degrees and saturation 0-1 at full value, as the server stores a colour (largest channel 255). */
export function hsToHex(hue, saturation) {
  const channel = (n) => {
    const k = (n + hue / 60) % 6;
    return 1 - saturation * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return `#${hex2(channel(5))}${hex2(channel(3))}${hex2(channel(1))}`;
}

/** The inverse of hsToHex; brightness is ignored, as the server ignores it. */
export function hexToHs(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const delta = max - Math.min(r, g, b);
  if (max === 0 || delta === 0) return { hue: 0, saturation: 0 };
  let hue;
  if (max === r) hue = ((g - b) / delta + 6) % 6;
  else if (max === g) hue = (b - r) / delta + 2;
  else hue = (r - g) / delta + 4;
  return { hue: Math.round(hue * 60) % 360, saturation: delta / max };
}

/**
 * A colour disc: angle is hue (red at the top, clockwise as the CSS conic gradient), distance
 * from the centre is saturation. Like touchSlider, touch-down alone sets nothing, because that is
 * how a scroll starts: a tap sets the colour on release, a drag once the finger has moved 8px.
 * The handle is a keyboard slider too, with eight preset swatches underneath.
 */
export class ColorWheel {
  #disc = h('div', { class: 'wheel-disc' });
  #handle = h('div', { class: 'wheel-handle', tabIndex: 0, attrs: { role: 'slider' } });
  #presets;
  #hue = 0;
  #saturation = 0;
  #heldUntil = 0;
  #touch = null;
  #disabled = false;
  #holdMs;
  #onPick;

  /**
   * @param {object} options
   * @param {number} options.holdMs how long a picked colour wins over live updates (see HeldInput)
   * @param {(hex: string) => void} options.onPick
   * @param {string} [options.label] spoken name of the handle
   */
  constructor({ holdMs, onPick, label = 'Colour' }) {
    this.#holdMs = holdMs;
    this.#onPick = onPick;
    this.#handle.setAttribute('aria-label', label);
    this.#handle.setAttribute('aria-valuemin', '0');
    this.#handle.setAttribute('aria-valuemax', '359');
    this.#disc.append(this.#handle);
    this.#presets = PRESET_COLORS.map(([name, color]) => {
      const button = h('button', {
        type: 'button',
        class: 'swatch-button',
        title: name,
        attrs: { 'aria-label': name },
      });
      button.style.background = color;
      button.addEventListener('click', () => {
        this.#set(hexToHs(color));
        this.#heldUntil = Date.now() + this.#holdMs;
        this.#onPick(color);
      });
      return button;
    });
    this.element = h('div', { class: 'wheel' }, [this.#disc, h('div', { class: 'swatches' }, this.#presets)]);
    this.#listen();
    this.#paint();
  }

  /** The colour shown. */
  get value() {
    return hsToHex(this.#hue, this.#saturation);
  }

  /** True for a while after the person picked, and while a finger is on the disc. */
  get held() {
    return this.#touch !== null || Date.now() < this.#heldUntil;
  }

  /** A colour reported by the server: shown unless the person is picking. */
  sync(hex) {
    if (!hex || this.held) return;
    this.#set(hexToHs(hex));
  }

  /** Shows `hex` at once, as when the person picks another thing to edit. */
  reset(hex) {
    this.release();
    this.sync(hex);
  }

  release() {
    this.#heldUntil = 0;
  }

  setDisabled(disabled) {
    this.#disabled = disabled;
    this.#disc.classList.toggle('is-disabled', disabled);
    this.#handle.setAttribute('aria-disabled', String(disabled));
    for (const button of this.#presets) button.disabled = disabled;
  }

  #listen() {
    this.#disc.addEventListener('pointerdown', (event) => {
      if (this.#disabled) return;
      this.#touch = { id: event.pointerId, x: event.clientX, y: event.clientY, dragging: false };
    });
    this.#disc.addEventListener('pointermove', (event) => {
      const touch = this.#touch;
      if (event.pointerId !== touch?.id) return;
      if (!touch.dragging && Math.hypot(event.clientX - touch.x, event.clientY - touch.y) < DRAG_START_PX)
        return;
      if (!touch.dragging) {
        touch.dragging = true;
        this.#disc.setPointerCapture?.(event.pointerId);
      }
      this.#pick(this.#at(event));
    });
    this.#disc.addEventListener('pointerup', (event) => {
      if (event.pointerId !== this.#touch?.id) return;
      this.#touch = null;
      this.#pick(this.#at(event));
    });
    this.#disc.addEventListener('pointercancel', () => {
      this.#touch = null;
    });
    this.#handle.addEventListener('keydown', (event) => {
      const moves = {
        ArrowRight: [KEY_STEP, 0],
        ArrowLeft: [-KEY_STEP, 0],
        ArrowUp: [0, KEY_STEP],
        ArrowDown: [0, -KEY_STEP],
      };
      const move = moves[event.key];
      if (!move || this.#disabled) return;
      event.preventDefault();
      const saturation = Math.round(this.#saturation * 100) + move[1];
      this.#pick({
        hue: (this.#hue + move[0] + 360) % 360,
        saturation: Math.min(100, Math.max(0, saturation)) / 100,
      });
    });
  }

  /** The hue and saturation under a pointer. */
  #at({ clientX, clientY }) {
    const rect = this.#disc.getBoundingClientRect();
    const radius = rect.width / 2;
    const dx = clientX - (rect.left + radius);
    const dy = clientY - (rect.top + rect.height / 2);
    const hue = Math.round((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;
    const saturation = Math.min(1, Math.hypot(dx, dy) / Math.max(1, radius));
    return { hue, saturation: Math.round(saturation * 100) / 100 };
  }

  #pick(color) {
    const before = this.value;
    this.#set(color);
    this.#heldUntil = Date.now() + this.#holdMs;
    if (this.value !== before) this.#onPick(this.value);
  }

  #set({ hue, saturation }) {
    this.#hue = hue;
    this.#saturation = saturation;
    this.#paint();
  }

  #paint() {
    const radians = (this.#hue * Math.PI) / 180;
    const reach = this.#saturation * 50;
    this.#handle.style.left = `${50 + reach * Math.sin(radians)}%`;
    this.#handle.style.top = `${50 - reach * Math.cos(radians)}%`;
    this.#handle.style.setProperty('--handle-color', this.value);
    this.#handle.setAttribute('aria-valuenow', String(this.#hue));
    this.#handle.setAttribute(
      'aria-valuetext',
      `Hue ${this.#hue}°, saturation ${Math.round(this.#saturation * 100)}%`,
    );
  }
}
