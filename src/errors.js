/**
 * An expected failure whose message is safe to show to the person using the app. Each kind
 * carries the HTTP status and the stable `code` the API answers with, so clients can tell
 * failures apart without reading the message.
 */
export class AppError extends Error {
  status = 500;
  code = 'internal';

  /**
   * @param {string} message what happened and what to do next
   * @param {ErrorOptions & {field?: string}} [options] `field` names the bad value, e.g. "actions[0].set.brightness"
   */
  constructor(message, options = {}) {
    super(message, options);
    this.name = this.constructor.name;
    if (options.field) this.field = options.field;
  }
}

/** The request itself is wrong: not JSON, a bad URL, too large, or a bad value. */
export class ValidationError extends AppError {
  status = 400;
  code = 'bad_request';
}

/** The request reached the server in a way it does not serve (wrong address, another website). */
export class ForbiddenError extends AppError {
  status = 403;
  code = 'forbidden';
}

/** The thing being addressed does not exist. */
export class NotFoundError extends AppError {
  status = 404;
  code = 'not_found';
}

/** The request clashes with how things are now (pairing with a different bridge, an action not offered). */
export class ConflictError extends AppError {
  status = 409;
  code = 'conflict';
}

/** A Change that does not say "on" was aimed at one device that is off: it would do nothing. */
export class DeviceOffError extends AppError {
  status = 409;
  code = 'device_off';
}

/** The request body is not in the format the API takes. */
export class UnsupportedMediaTypeError extends AppError {
  status = 415;
  code = 'unsupported_media_type';
}

/** A device or bridge answered, with an error. */
export class DeviceError extends AppError {
  status = 502;
  code = 'device_refused';
}

/** A device or bridge did not answer in time, or could not be reached at all. */
export class UnreachableError extends AppError {
  status = 504;
  code = 'device_unreachable';
}

/** What a person is told about a bug: the details are in the log, never in an answer. */
export const BUG_MESSAGE = 'Something went wrong on the server. Its log has the details';

/** The API's one error shape: `{code, message, field?}`. Anything not an AppError is a bug. */
export function errorBody(err) {
  if (!(err instanceof AppError)) return { code: 'internal', message: BUG_MESSAGE };
  return { code: err.code, message: err.message, ...(err.field ? { field: err.field } : {}) };
}

/** The HTTP status that goes with each device failure code, for answers built from results. */
export const STATUS_BY_CODE = {
  internal: 500,
  device_off: 409,
  device_refused: 502,
  device_unreachable: 504,
};
