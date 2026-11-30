// Errors of the portal. Callers tell failures apart by `code`.
export { ConflictError, NotFoundError, ValidationError } from '../util/errors.mjs';

/** The actor is not allowed to do this. */
export class ForbiddenError extends Error {
  constructor(code = 'FORBIDDEN', message) {
    super(message ?? code);
    this.name = 'ForbiddenError';
    this.code = code;
  }
}
