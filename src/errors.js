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

/** The request reached the server in a way it does not serve (wrong address, another website). */
export class ForbiddenError extends AppError {
  status = 403;
}

/** The thing being addressed does not exist. */
export class NotFoundError extends AppError {
  status = 404;
}

/** The request clashes with what is already set up (pairing with a different bridge, say). */
export class ConflictError extends AppError {
  status = 409;
}

/** The request body is not in the format the API takes. */
export class UnsupportedMediaTypeError extends AppError {
  status = 415;
}

/** A device or bridge refused the command or could not be reached. */
export class DeviceError extends AppError {
  status = 502;
}
