// Pure: what a Change to a Govee lamp or one of its parts sends, and what the lamp shows after it.

import { kelvinToHex } from '../../color.js';
import {
  brightnessFrame,
  brightnessMessage,
  colorMessage,
  colourFrame,
  partPowerFrame,
  powerOnFrame,
  ptRealMessages,
  sceneFrame,
  segmentFrames,
  speedFrame,
  turnMessage,
} from './govee-frames.js';
import { bySegment, DROPPED_WHEN_LIT, hasParts, PART_NAMES, resample, SCENES } from './govee-model.js';

/**
 * The datagrams for one Change, in order, and the lamp's record moved on to what it shows after
 * them. `changed` names what the record now says differently, besides the target itself.
 *
 * @param {object} lamp the lamp's record (see newLamp); changed in place
 * @param {string | null} part the part the Change is for, or null for the whole lamp
 * @param {import('../../change.js').Change} change valid and fitted
 * @param {number} now clock time, for which part was lit longest
 * @returns {{messages: object[], changed: Set<string>}} `changed` holds 'lamp' and part names
 */
export function plan(lamp, part, change, now) {
  const changed = new Set();
  const messages = part
    ? partMessages(lamp, part, change, now, changed)
    : lampMessages(lamp, change, changed);
  return { messages, changed };
}

function lampMessages(lamp, change, changed) {
  const messages = [];
  if (change.on !== undefined) {
    messages.push(turnMessage(change.on));
    lamp.on = change.on;
  }
  if (change.brightness !== undefined) {
    messages.push(brightnessMessage(change.brightness));
    lamp.brightness = change.brightness;
  }
  const colour = colourOf(change);
  if (!hasParts(lamp.sku)) {
    if (colour) messages.push(colorMessage(colour));
    if (colour) Object.assign(lamp, { color: swatch(colour), kelvin: colour.kelvin ?? null });
    return messages;
  }
  const frames = [];
  if (colour) {
    // Sent to every part that is lit, without a power frame: a colour never switches a lamp on.
    for (const name of PART_NAMES) {
      const held = lamp.parts[name];
      if (!held.on || (name === 'lower' && !colour.kelvin)) continue;
      frames.push(colourFrame(name, colour));
      setColour(held, name, colour);
      changed.add(name);
    }
    Object.assign(lamp, { color: swatch(colour), kelvin: colour.kelvin ?? null, effect: 'none' });
  } else if (change.effect === 'none') {
    // Ending a scene: the lit parts go back to what was last set here.
    for (const name of PART_NAMES) if (lamp.parts[name].on) frames.push(...heldColourFrames(lamp, name));
    lamp.effect = 'none';
  } else if (change.effect !== undefined) {
    frames.push(sceneFrame(SCENES[change.effect]));
    Object.assign(lamp, { effect: change.effect, color: null, kelvin: null });
  }
  return [...messages, ...ptRealMessages(frames)];
}

function partMessages(lamp, part, change, now, changed) {
  const held = lamp.parts[part];
  const colour = colourOf(change);
  if (change.on === false) {
    held.on = false;
    Object.assign(held, valuesOf(change, part));
    if (colour) setColour(held, part, colour);
    return ptRealMessages([partPowerFrame(part, false)]);
  }
  const frames = [];
  if (change.on === true) {
    frames.push(powerOnFrame());
    const dropped = !held.on && droppedFor(lamp, part);
    if (dropped) {
      frames.push(partPowerFrame(dropped, false));
      lamp.parts[dropped].on = false;
      changed.add(dropped);
    }
    frames.push(partPowerFrame(part, true));
    if (!held.on) held.litAt = now;
    held.on = true;
    if (!lamp.on) changed.add('lamp');
    lamp.on = true;
  }
  if (colour) setColour(held, part, colour);
  Object.assign(held, valuesOf(change, part));
  // Switching a part on sends all it shows, so it converges even if the Govee app changed it.
  const full = change.on === true;
  if (colour || full) frames.push(...heldColourFrames(lamp, part));
  if (change.brightness !== undefined || full) frames.push(brightnessFrame(part, held.brightness));
  if (part === 'ripple' && (change.speed !== undefined || full)) frames.push(speedFrame(held.speed));
  if (colour && (lamp.color !== null || lamp.kelvin !== null || lamp.effect !== 'none')) {
    Object.assign(lamp, { color: null, kelvin: null, effect: 'none' });
    changed.add('lamp');
  }
  return ptRealMessages(frames);
}

/** The part the lamp drops when `part` is lit as the third, or null while fewer are lit. */
function droppedFor(lamp, part) {
  const lit = PART_NAMES.filter((name) => name !== part && lamp.parts[name].on);
  if (lit.length < 2) return null;
  const named = DROPPED_WHEN_LIT[part];
  if (lit.includes(named)) return named;
  return lit.reduce((a, b) => ((lamp.parts[a].litAt ?? 0) <= (lamp.parts[b].litAt ?? 0) ? a : b));
}

/** The frames that show a part's remembered colour, gradient or white. */
function heldColourFrames(lamp, part) {
  const held = lamp.parts[part];
  if (part === 'lower') return [colourFrame('lower', { kelvin: held.kelvin })];
  if (held.kelvin) return [colourFrame(part, { kelvin: held.kelvin })];
  if (part === 'ring' && held.gradient) return segmentFrames(bySegment(resample(held.gradient)));
  return [colourFrame(part, { color: held.color })];
}

function setColour(held, part, colour) {
  if (part === 'lower') {
    held.kelvin = colour.kelvin;
    return;
  }
  held.kelvin = colour.kelvin ?? null;
  held.color = colour.gradient ? colour.gradient[0] : swatch(colour);
  if (part === 'ring') held.gradient = colour.gradient ?? null;
}

/** The brightness and speed a Change names for a part. */
function valuesOf(change, part) {
  const values = {};
  if (change.brightness !== undefined) values.brightness = change.brightness;
  if (part === 'ripple' && change.speed !== undefined) values.speed = change.speed;
  return values;
}

/** The colour source a Change names: a colour, a white or a gradient. */
function colourOf(change) {
  if (change.color !== undefined) return { color: change.color };
  if (change.kelvin !== undefined) return { kelvin: change.kelvin };
  if (change.gradient !== undefined) return { gradient: change.gradient };
  return null;
}

const swatch = ({ color, kelvin }) => (kelvin ? kelvinToHex(kelvin) : color);
