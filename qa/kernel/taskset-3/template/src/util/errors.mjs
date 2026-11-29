// Error types shared by every subsystem. Callers tell failures apart by `code`.
class CodedError extends Error {
  constructor(code, message) {
    super(message ?? code);
    this.name = this.constructor.name;
    this.code = code;
  }
}

/** The input is not acceptable. */
export class ValidationError extends CodedError {}
/** The request is acceptable but collides with the current state. */
export class ConflictError extends CodedError {}
/** The thing asked for does not exist. */
export class NotFoundError extends CodedError {}
