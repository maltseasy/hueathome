/** A clock for tests: time stands still until `advance` moves it, firing due timers in order. */
export class FakeClock {
  #now;
  #timers = [];
  #next = 1;

  constructor(start = Date.UTC(2026, 11, 4, 12)) {
    this.#now = start;
  }

  now() {
    return this.#now;
  }

  setTimeout(fn, ms) {
    const handle = this.#next++;
    this.#timers.push({ handle, at: this.#now + Math.max(0, ms), fn });
    return handle;
  }

  clearTimeout(handle) {
    this.#timers = this.#timers.filter((timer) => timer.handle !== handle);
  }

  /** How many timers are waiting. */
  get pending() {
    return this.#timers.length;
  }

  advance(ms) {
    const until = this.#now + ms;
    for (;;) {
      const due = this.#timers
        .filter((t) => t.at <= until)
        .sort((a, b) => a.at - b.at || a.handle - b.handle)[0];
      if (!due) break;
      this.#timers.splice(this.#timers.indexOf(due), 1);
      this.#now = Math.max(this.#now, due.at);
      due.fn();
    }
    this.#now = until;
  }

  /**
   * The computer sleeps for `ms`: the time moves on, but nothing fires, and every waiting timer
   * comes due that much later, because a timer counts only the time the computer is awake.
   */
  jump(ms) {
    this.#now += ms;
    for (const timer of this.#timers) timer.at += ms;
  }
}
