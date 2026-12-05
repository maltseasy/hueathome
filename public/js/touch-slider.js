import { h } from './dom.js';

/** Sideways travel before a touch counts as a drag; less than this on release is a tap. */
const DRAG_START_PX = 8;

/**
 * Wraps a range input so a finger can use the whole bar: drag from anywhere on
 * it, or tap a spot to jump there. Phone browsers otherwise make you grab the
 * small thumb exactly.
 *
 * Nothing changes when the touch first lands, because that is also how a
 * scroll starts. The value moves only once the finger travels sideways, or
 * lifts without having moved. On touch screens the stylesheet turns off the
 * input's own touch handling (see .slider-touch), so the two never fight.
 * Mouse and keyboard keep using the input directly.
 *
 * @param {HTMLInputElement} input
 * @returns {HTMLElement} the wrapper to put on the page
 */
export function touchSlider(input) {
  const wrapper = h('div', { class: 'slider-touch' }, [input]);
  const view = input.ownerDocument.defaultView;
  /** The touch in progress, if any: where it started and whether it has become a drag. */
  let touch = null;

  const valueAt = (clientX) => {
    const rect = input.getBoundingClientRect();
    // The thumb's centre cannot reach the very ends of the bar, so measure within its travel.
    const thumb = parseFloat(view.getComputedStyle(input).getPropertyValue('--thumb-size')) || 0;
    const travel = Math.max(1, rect.width - thumb);
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left - thumb / 2) / travel));
    const [min, max, step] = [Number(input.min), Number(input.max), Number(input.step) || 1];
    return min + Math.round((ratio * (max - min)) / step) * step;
  };

  const moveTo = (clientX) => {
    const value = String(valueAt(clientX));
    if (value === input.value) return;
    input.value = value;
    input.dispatchEvent(new view.Event('input', { bubbles: true }));
  };

  wrapper.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' || input.disabled) return;
    touch = { id: event.pointerId, startX: event.clientX, dragging: false };
    // Live updates must not move the bar under a resting finger (see HeldInput.held).
    input.dataset.touching = '';
  });

  wrapper.addEventListener('pointermove', (event) => {
    if (event.pointerId !== touch?.id) return;
    if (!touch.dragging && Math.abs(event.clientX - touch.startX) < DRAG_START_PX) return;
    if (!touch.dragging) {
      touch.dragging = true;
      wrapper.setPointerCapture?.(event.pointerId);
    }
    moveTo(event.clientX);
  });

  wrapper.addEventListener('pointerup', (event) => {
    if (event.pointerId !== touch?.id) return;
    moveTo(event.clientX);
    touch = null;
    delete input.dataset.touching;
  });

  // The browser took over the touch, usually to scroll the page.
  wrapper.addEventListener('pointercancel', () => {
    touch = null;
    delete input.dataset.touching;
  });

  return wrapper;
}
