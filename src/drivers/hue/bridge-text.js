// What a device at a bridge address sends back, made safe to save, show and log.

/**
 * As much of a text from outside as is shown and logged: its first 200 characters. A bridge
 * explains an error in one short sentence, but whatever answers at an address could send megabytes.
 * The "u" flag counts an emoji as one character, so the cut never leaves half of one; "s" lets a
 * line break be one of the characters.
 */
export const START_OF_TEXT = /^.{0,200}/su;
/** A bridge's key is about 40 characters. The limit stops another device having any amount of text saved. */
const MAX_KEY_CHARS = 128;
/** As a key these would be read as "this folder" and "the one above", moving requests out of /api/<key>. */
const DOT_SEGMENTS = ['.', '..'];

/**
 * What a refused device presented, for the log: verified HTTPS on this API has little use in the
 * field yet, so a refusal must say enough to find out why. Names are cut like any text from outside.
 * @param {unknown} err a DeviceError from a request, or the BridgeRequestError behind it
 */
export function certificateFields(err) {
  const certificate = err?.certificate ?? err?.cause?.certificate;
  if (!certificate) return {};
  const name = (parts) =>
    Object.entries(parts)
      .map(([key, value]) => `${key}=${value}`)
      .join(', ')
      .match(START_OF_TEXT)[0];
  return {
    subject: name(certificate.subject),
    issuer: name(certificate.issuer),
    fingerprint: certificate.fingerprint,
  };
}

/** Whether the key in a pairing reply is text that can be saved and can name one folder in a URL. */
export function isUsableKey(key) {
  if (typeof key !== 'string' || !key.isWellFormed()) return false;
  return key.length > 0 && key.length <= MAX_KEY_CHARS && !DOT_SEGMENTS.includes(key);
}

/** The explanation a device gave for an error, cut to a length fit to show and to log, if it gave one. */
export function errorText(error) {
  const text = error?.description;
  return typeof text === 'string' && text ? text.match(START_OF_TEXT)[0] : undefined;
}
