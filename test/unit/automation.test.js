import assert from 'node:assert/strict';
import { test } from 'node:test';
import { automationUsing, checkAutomationInput, parseAutomation } from '../../src/automation.js';
import { ValidationError } from '../../src/errors.js';

const NOW = Date.UTC(2026, 11, 4, 12);
const OFF = [{ group: 'all', set: { on: false } }];
/** Stands in for the engine's parseActions: accepts what it is given, refuses an empty list. */
const parseActions = ({ actions }) => {
  if (!Array.isArray(actions) || actions.length === 0) {
    throw new ValidationError('"actions" must be a list of 1 to 20 actions', { field: 'actions' });
  }
  return actions;
};
const parse = (doc, whenChanged = true) =>
  parseAutomation(
    { id: 'a1', name: 'Night', actions: OFF, ...doc },
    { parseActions, nowMs: NOW, whenChanged },
  );
const refusedAt = (doc, whenChanged) => {
  try {
    parse(doc, whenChanged);
  } catch (err) {
    return err.field;
  }
  return 'accepted';
};

test('a clock automation is kept as given, on by default, all seven days the same as none', () => {
  assert.deepEqual(parse({ when: { time: '22:30', days: ['sun', 'mon'] } }), {
    id: 'a1',
    name: 'Night',
    enabled: true,
    when: { time: '22:30', days: ['mon', 'sun'] },
    actions: OFF,
  });
  const everyDay = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  assert.deepEqual(parse({ when: { time: '07:00', days: everyDay } }).when, { time: '07:00' });
});

test('a sun automation keeps its offset, guards and dates', () => {
  const automation = parse({
    enabled: false,
    when: { sun: 'sunset', offsetMs: -900000, from: '12-01', to: '01-31' },
    onlyIf: { dark: true, after: '16:00', before: '23:00' },
  });
  assert.deepEqual(automation.when, { sun: 'sunset', offsetMs: -900000, from: '12-01', to: '01-31' });
  assert.deepEqual(automation.onlyIf, { dark: true, after: '16:00', before: '23:00' });
  assert.equal(automation.enabled, false);
});

test('a timer in minutes is stored as the instant it fires', () => {
  assert.deepEqual(parse({ when: { inMs: 1_200_000 } }).when, { at: '2026-12-04T12:20:00.000Z' });
  assert.deepEqual(parse({ when: { at: '2026-12-05T07:00:00Z' } }).when, { at: '2026-12-05T07:00:00.000Z' });
});

test('every refused shape names its field', () => {
  for (const [doc, field] of [
    [{ when: { time: '24:00' } }, 'when.time'],
    [{ when: { time: '7:00' } }, 'when.time'],
    [{ when: { time: '07:00', sun: 'sunset' } }, 'when'],
    [{ when: {} }, 'when'],
    [{ when: null }, 'when'],
    [{ when: { time: '07:00', offsetMs: 5 } }, 'when.offsetMs'],
    [{ when: { sun: 'noon' } }, 'when.sun'],
    [{ when: { sun: 'sunset', offsetMs: 10_800_001 } }, 'when.offsetMs'],
    [{ when: { time: '07:00', days: [] } }, 'when.days'],
    [{ when: { time: '07:00', days: ['monday'] } }, 'when.days'],
    [{ when: { time: '07:00', from: '02-30' } }, 'when.from'],
    [{ when: { time: '07:00', from: '2027-02-29' } }, 'when.from'],
    [{ when: { time: '07:00', from: '12-01', to: '2027-01-01' } }, 'when.to'],
    [{ when: { time: '07:00', from: '2027-02-01', to: '2027-01-01' } }, 'when.to'],
    [{ when: { time: '07:00', to: '01-01' } }, 'when.from'],
    [{ when: { inMs: 999 } }, 'when.inMs'],
    [{ when: { inMs: 2_592_000_001 } }, 'when.inMs'],
    [{ when: { at: '2026-12-04T11:00:00Z' } }, 'when.at'],
    [{ when: { at: 'tomorrow' } }, 'when.at'],
    [{ when: { occupied: true } }, 'when'],
    [{ when: { time: '07:00' }, onlyIf: { dark: 'yes' } }, 'onlyIf.dark'],
    [{ when: { time: '07:00' }, onlyIf: { after: '25:00' } }, 'onlyIf.after'],
    [{ when: { time: '07:00' }, onlyIf: { occupied: true } }, 'onlyIf.occupied'],
    [{ when: { time: '07:00' }, enabled: 'yes' }, 'enabled'],
    [{ when: { time: '07:00' }, name: '' }, 'name'],
    [{ when: { time: '07:00' }, actions: [] }, 'actions'],
    [{ when: { time: '07:00' }, colour: 'red' }, 'colour'],
    [{ when: { time: '07:00' }, lastRunAt: null }, 'lastRunAt'],
  ]) {
    assert.equal(refusedAt(doc), field, JSON.stringify(doc));
  }
});

test('a past "at" is accepted when the trigger was not what changed', () => {
  assert.equal(refusedAt({ when: { at: '2026-12-04T11:00:00Z' } }, false), 'accepted');
});

test('a client may not send the id or the run times', () => {
  for (const field of ['id', 'lastRunAt', 'nextRunAt']) {
    assert.throws(() => checkAutomationInput({ [field]: 'x' }), { field });
  }
  assert.throws(() => checkAutomationInput([]), /JSON object/);
});

test('the automation that uses a device, group or one of a group’s scenes is found', () => {
  const lists = {
    automations: [
      { name: 'Wake', actions: [{ device: 'd1', set: { on: true } }] },
      { name: 'Movie', actions: [{ scene: 's1' }] },
    ],
    scenes: [{ id: 's1', groupId: 'g1' }],
  };
  const store = { list: (collection) => lists[collection] ?? [] };
  assert.equal(automationUsing(store, 'devices', 'd1').name, 'Wake');
  assert.equal(automationUsing(store, 'groups', 'g1').name, 'Movie');
  assert.equal(automationUsing(store, 'scenes', 's1').name, 'Movie');
  assert.equal(automationUsing(store, 'groups', 'g2'), undefined);
  assert.equal(automationUsing(store, 'automations', 'x'), undefined);
});
