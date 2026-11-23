/** An expected failure whose message is safe to show to the person using the app. */
export class AppError extends Error {
  /** HTTP status the API responds with. */
  status = 500;

  constructor(message, options) {
    super(message, options);
    this.name = this.constructor.name;
  }
}

/** The request itself is wrong (bad JSON, bad value). */
export class ValidationError extends AppError {
  status = 400;
}

/** The thing being addressed does not exist. */
export class NotFoundError extends AppError {
  status = 404;
}

/** A device or bridge refused the command or could not be reached. */
export class DeviceError extends AppError {
  status = 502;
}
