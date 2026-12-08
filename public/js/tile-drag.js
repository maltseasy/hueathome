/**
 * How long a finger rests on a tile before the tile lifts. Long enough that a tap, or a resting
 * finger that then scrolls, never lifts one by mistake.
 */
export const PICK_UP_MS = 400;
/** Travel that turns a resting finger into a scroll, and a mouse press into a drag. */
const MOVE_PX = 8;
/** Within this distance of the top or bottom of the screen (past the phone tab bar), the page scrolls under a dragged tile. */
const EDGE_PX = 100;
/** How far the page scrolls per frame at the very edge; slower further in. */
const SCROLL_PX = 10;
/** A tap that ends a drag must not also switch the light, but must not swallow the next real tap. */
const SWALLOW_CLICK_MS = 400;

/**
 * Moves lights between rooms by dragging their tiles. Hold the top of a tile (a finger rests
 * PICK_UP_MS, a mouse just drags), and it lifts and follows the pointer; elements with
 * `data-drop` are the places it can land, and `data-drop=""` means "in no room". The tile under
 * the pointer is found through `data-device-id`, and where it came from through the closest
 * `data-drop` around it.
 *
 * Touch screens scroll when a finger moves, so the drag stops that with a non-passive touchmove
 * listener once a tile is up. Before that, nothing is prevented: scrolling over tiles still works.
 */
export class TileDrag {
  #element;
  #onDrop;
  #onLift;
  #onEnd;
  #pickUpMs;
  #view;
  /** The press that may become a drag: pointer, start point, tile, and its timer. */
  #press = null;
  /** The drag in progress: the lifted tile's copy, where it started, and the target under it. */
  #drag = null;

  /**
   * @param {object} options
   * @param {HTMLElement} options.element the screen holding the tiles and drop places
   * @param {(deviceId: string, from: string, to: string) => void} options.onDrop a tile landed
   *   somewhere new; room ids, '' for no room
   * @param {() => void} options.onLift a tile went up: show every place it can land
   * @param {() => void} options.onEnd the drag is over, dropped or not
   * @param {number} [options.pickUpMs]
   */
  constructor({ element, onDrop, onLift, onEnd, pickUpMs = PICK_UP_MS }) {
    this.#element = element;
    this.#onDrop = onDrop;
    this.#onLift = onLift;
    this.#onEnd = onEnd;
    this.#pickUpMs = pickUpMs;
    this.#view = element.ownerDocument.defaultView;
    element.addEventListener('pointerdown', (event) => this.#down(event));
    element.addEventListener('pointermove', (event) => this.#move(event));
    element.addEventListener('pointerup', (event) => this.#up(event));
    element.addEventListener('pointercancel', () => this.#cancel());
    element.addEventListener('touchmove', (event) => this.#drag && event.preventDefault(), {
      passive: false,
    });
    // A long press would otherwise open the browser's menu for the text under the finger.
    element.addEventListener('contextmenu', (event) => (this.#press || this.#drag) && event.preventDefault());
    element.ownerDocument.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.#drag) this.#cancel();
    });
  }

  /** Whether a tile is up. */
  get dragging() {
    return Boolean(this.#drag);
  }

  #down(event) {
    if (this.#press || this.#drag || event.button > 0) return;
    const head = event.target.closest?.('.tile-head');
    if (!head || event.target.closest('.switch, .more-button')) return;
    const tile = head.closest('[data-device-id]');
    if (!tile) return;
    this.#press = {
      id: event.pointerId,
      mouse: event.pointerType === 'mouse',
      x: event.clientX,
      y: event.clientY,
      head,
      tile,
    };
    if (!this.#press.mouse) {
      this.#press.timer = this.#view.setTimeout(() => this.#lift(this.#press), this.#pickUpMs);
    }
  }

  #move(event) {
    if (this.#drag) {
      if (event.pointerId !== this.#drag.id) return;
      event.preventDefault();
      this.#follow(event.clientX, event.clientY);
      return;
    }
    const press = this.#press;
    if (!press || event.pointerId !== press.id) return;
    const travel = Math.hypot(event.clientX - press.x, event.clientY - press.y);
    if (travel < MOVE_PX) return;
    if (press.mouse) {
      this.#lift(press);
      this.#follow(event.clientX, event.clientY);
    } else {
      this.#release();
    }
  }

  #up(event) {
    if (this.#drag && event.pointerId === this.#drag.id) {
      this.#follow(event.clientX, event.clientY);
      const { deviceId, from, target } = this.#drag;
      const to = target?.dataset.drop;
      this.#finish();
      this.#swallowClick();
      if (to !== undefined && to !== from) this.#onDrop(deviceId, from, to);
      return;
    }
    if (this.#press && event.pointerId === this.#press.id) this.#release();
  }

  #lift(press) {
    if (!press || press !== this.#press) return;
    this.#release();
    const { tile, head, id, x, y } = press;
    const rect = tile.getBoundingClientRect();
    const ghost = tile.cloneNode(true);
    ghost.classList.add('tile-ghost');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.inert = true;
    ghost.style.width = `${rect.width}px`;
    ghost.style.left = `${rect.left}px`;
    ghost.style.top = `${rect.top}px`;
    this.#element.ownerDocument.body.append(ghost);
    tile.classList.add('is-lifted');
    try {
      // Keeps the pointer's events coming here even past the page's edge.
      head.setPointerCapture?.(id);
    } catch {
      // The pointer was already gone (or never real, as in a script). The drag works without capture.
    }
    this.#drag = {
      id,
      tile,
      ghost,
      deviceId: tile.dataset.deviceId,
      from: tile.parentElement?.closest('[data-drop]')?.dataset.drop ?? '',
      start: { x, y },
      at: { x, y },
      target: null,
      frame: null,
    };
    this.#element.classList.add('is-dragging');
    this.#view.navigator?.vibrate?.(10);
    this.#onLift();
    this.#follow(x, y);
    this.#scrollLoop();
  }

  /** Moves the copy under the pointer and marks the place it would land. */
  #follow(x, y) {
    const drag = this.#drag;
    drag.at = { x, y };
    drag.ghost.style.transform = `translate(${x - drag.start.x}px, ${y - drag.start.y}px) scale(1.03)`;
    const under = this.#element.ownerDocument.elementFromPoint?.(x, y);
    const target = under && this.#element.contains(under) ? under.closest('[data-drop]') : null;
    if (target === drag.target) return;
    drag.target?.classList.remove('is-drop-target');
    drag.target = target;
    // Landing where it started changes nothing, so that place is not lit up.
    if (target && target.dataset.drop !== drag.from) target.classList.add('is-drop-target');
  }

  /** Near the top or bottom edge, scrolls the page every frame, so rooms off screen can be reached. */
  #scrollLoop() {
    const drag = this.#drag;
    if (!drag) return;
    const { y } = drag.at;
    const height = this.#view.innerHeight;
    const depth = y < EDGE_PX ? y - EDGE_PX : y > height - EDGE_PX ? y - (height - EDGE_PX) : 0;
    if (depth !== 0) {
      this.#view.scrollBy(0, Math.round((depth / EDGE_PX) * SCROLL_PX));
      this.#follow(drag.at.x, drag.at.y);
    }
    drag.frame = this.#view.requestAnimationFrame(() => this.#scrollLoop());
  }

  #cancel() {
    this.#release();
    if (this.#drag) this.#finish();
  }

  #release() {
    if (this.#press) this.#view.clearTimeout(this.#press.timer);
    this.#press = null;
  }

  #finish() {
    const { tile, ghost, target, frame } = this.#drag;
    this.#view.cancelAnimationFrame(frame);
    ghost.remove();
    tile.classList.remove('is-lifted');
    target?.classList.remove('is-drop-target');
    this.#element.classList.remove('is-dragging');
    this.#drag = null;
    this.#onEnd();
  }

  /** The browser follows a pointerup on the tile's top with a click, which would switch the light. */
  #swallowClick() {
    const doc = this.#element.ownerDocument;
    const swallow = (event) => {
      event.stopPropagation();
      event.preventDefault();
    };
    doc.addEventListener('click', swallow, { capture: true, once: true });
    this.#view.setTimeout(
      () => doc.removeEventListener('click', swallow, { capture: true }),
      SWALLOW_CLICK_MS,
    );
  }
}
