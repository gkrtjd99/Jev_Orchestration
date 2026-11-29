// What a command gives back.
//
// A command either does what it was asked (done) or declines (refused). Declining is an ordinary answer,
// not an exception: the terminals show it to the operator. Exceptions are for calls that make no sense
// (ValidationError) and for things that do not exist (NotFoundError). Results are frozen all the way
// down, so a caller cannot change what the desk keeps for a repeated request.

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}

/** One thing that stands in the way: of a parcel, or of the command as a whole (ref null). */
export function problem(code, ref = null) {
  return { ref, code };
}

/**
 * The result of a command that did, or in a dry run would do, what it was asked.
 *
 *   ok        true
 *   command   the name of the command
 *   dryRun    whether this was a dry run
 *   replayed  false; true only on the copy a repeated request gets, see requests.mjs
 *   voucher   the voucher number when the command moved money, otherwise null
 *   entries   the sequence numbers of the journal entries the command wrote, in order
 *   parcels   the parcels the command changed, as they are afterwards, in ascending order of reference
 *   ...       what the command adds of its own
 *
 * A dry run gives the same result as the real run would, except that nothing was written: voucher is
 * null and entries is empty.
 *
 * @param {string} command
 * @param {{ dryRun: boolean }} options
 * @param {object} [fields]
 */
export function done(command, options, fields = {}) {
  return deepFreeze({ ok: true, command, dryRun: options.dryRun, replayed: false, voucher: null, entries: [], parcels: [], ...fields });
}

/**
 * The result of a command that declines.
 *
 *   ok        false
 *   command   the name of the command
 *   dryRun    whether this was a dry run
 *   code      the code of the first problem
 *   problems  everything that stands in the way, see problem()
 *
 * A command that declines has done nothing at all.
 *
 * @param {string} command
 * @param {{ dryRun: boolean }} options
 * @param {{ ref: string | null, code: string }[]} problems at least one
 */
export function refused(command, options, problems) {
  return deepFreeze({ ok: false, command, dryRun: options.dryRun, code: problems[0].code, problems });
}

/** A frozen deep copy of a result with other values for some of its top-level fields. */
export function copyOf(result, fields = {}) {
  return deepFreeze({ ...structuredClone(result), ...fields });
}
