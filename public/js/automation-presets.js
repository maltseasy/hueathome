// The editor's starting points. They only prefill the form: nothing is saved until Create.

const MINUTE = 60_000;

/**
 * What a preset fills in; it only prefills the form, nothing is saved until Save. `room` is the
 * first room by name, or all lights without one.
 */
export const PRESETS = [
  [
    'Wake up',
    (room) => ({
      name: 'Wake up',
      when: { time: '07:00', days: ['mon', 'tue', 'wed', 'thu', 'fri'] },
      actions: [
        { group: room, set: { on: true, brightness: 1, kelvin: 2200 } },
        { group: room, set: { brightness: 100, kelvin: 4000, transitionMs: 30 * MINUTE } },
      ],
    }),
  ],
  [
    'Go to sleep',
    (room) => ({
      name: 'Go to sleep',
      when: { time: '22:30' },
      actions: [{ group: room, set: { on: false, transitionMs: 15 * MINUTE } }],
    }),
  ],
  [
    'Lights off at…',
    () => ({ name: 'Lights off', when: { time: '23:00' }, actions: [{ group: 'all', set: { on: false } }] }),
  ],
  [
    'Timer',
    () => ({ name: 'Timer', when: { inMs: 20 * MINUTE }, actions: [{ group: 'all', set: { on: false } }] }),
  ],
];
