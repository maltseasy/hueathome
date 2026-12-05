import { Driver } from '../../src/drivers/driver.js';
import { UnreachableError } from '../../src/errors.js';

/** A light as a FakeDriver reports it; override any field. */
export const sighting = (nativeId, fields = {}) => ({
  nativeId,
  address: `zigbee:00000000000000${nativeId.padStart(2, '0')}`,
  name: `Light ${nativeId}`,
  kind: 'light',
  parent: null,
  reachable: true,
  capabilities: {
    on: { type: 'boolean' },
    brightness: { type: 'number', min: 1, max: 100, unit: '%' },
  },
  state: { on: true, brightness: 50 },
  fades: { color: true, gradient: false },
  ...fields,
});

/** A driver the test drives by hand: it reports what it is told to and records what it is sent. */
export class FakeDriver extends Driver {
  /** Every set() call, as {nativeIds, change}. */
  calls = [];
  /** Native ids whose commands fail as unreachable. */
  failing = new Set();
  current = { status: 'ok', message: null, actions: [] };
  roomList = [];
  /** What `busy` answers: true while the test says a send would have to wait. */
  waiting = false;
  /** Sends one Change costs, for every Change. */
  sends = 1;

  constructor({ id = 'fake', clock } = {}) {
    super({ id, name: `Fake ${id}`, clock });
  }

  get busy() {
    return this.waiting;
  }

  cost() {
    return this.sends;
  }

  status() {
    return this.current;
  }

  setStatus(status, message = null) {
    this.current = { status, message, actions: [] };
    this.emit('status');
  }

  /** Reports these devices, then that the report is complete. */
  report(...devices) {
    for (const device of devices) this.emit('device', device);
    this.emit('synced');
  }

  async set(nativeIds, change) {
    this.calls.push({ nativeIds, change });
    return nativeIds
      .filter((id) => this.failing.has(id))
      .map((nativeId) => ({ nativeId, error: new UnreachableError(`${nativeId} did not answer`) }));
  }

  rooms() {
    return this.roomList;
  }
}
