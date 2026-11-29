// Reading what a caller passed to a command.
//
// Callers are the counter terminals, the hand scanners and the night jobs. They send whatever their
// forms contain, so nothing is taken on trust and a misspelt argument is an error, not a default.
import { ValidationError } from '../util/errors.mjs';
import { parseRef } from './refs.mjs';

/** Arguments every command takes besides its own. */
export const SHARED_ARGUMENTS = Object.freeze(['operator', 'note', 'requestId', 'dryRun']);

const REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;
const isVersion = (value) => Number.isSafeInteger(value) && value >= 1;

/**
 * The arguments of a command as a plain object of its known keys.
 *
 * @param {unknown} args what the caller passed
 * @param {readonly string[]} own the command's own argument names
 * @returns {object} a copy; the caller's object is not kept
 */
export function readArgs(args, own) {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) {
    throw new ValidationError('INVALID_ARGUMENTS', 'the arguments of a command are an object');
  }
  for (const key of Object.keys(args)) {
    if (!SHARED_ARGUMENTS.includes(key) && !own.includes(key)) throw new ValidationError('UNKNOWN_ARGUMENT', `unknown argument: ${key}`);
  }
  return { ...args };
}

/**
 * The operator who gives the command. Who is asking is settled before anything else is looked at.
 *
 * @param {object} desk
 * @param {object} input the result of readArgs
 * @returns {{ id: string, role: string, active: boolean }}
 */
export function readOperator(desk, input) {
  const id = input.operator;
  if (typeof id !== 'string' || id === '') throw new ValidationError('OPERATOR_REQUIRED', 'a command names its operator');
  const operator = desk.operators.get(id);
  if (!operator) throw new ValidationError('UNKNOWN_OPERATOR', `no operator ${id} at this desk`);
  if (!operator.active) throw new ValidationError('OPERATOR_INACTIVE', `operator ${id} is signed off`);
  return operator;
}

function readRequestId(input) {
  const requestId = input.requestId ?? null;
  if (requestId !== null && (typeof requestId !== 'string' || !REQUEST_ID.test(requestId))) {
    throw new ValidationError('INVALID_REQUEST_ID', 'a request id is 8 to 64 letters, digits, "_" or "-"');
  }
  return requestId;
}

function readDryRun(input) {
  const dryRun = input.dryRun ?? false;
  if (typeof dryRun !== 'boolean') throw new ValidationError('INVALID_FLAG', 'dryRun is true or false');
  return dryRun;
}

/**
 * How a command is to be run.
 *
 *   requestId        the caller's name for this request, see requests.mjs; null when not given
 *   dryRun           true to be told what the command would do without anything being done
 *   expectedVersion  the version of the parcel the caller was looking at; null when not given
 *
 * @param {object} input the result of readArgs
 * @returns {{ requestId: string | null, dryRun: boolean, expectedVersion: number | null }}
 */
export function readOptions(input) {
  const requestId = readRequestId(input);
  const dryRun = readDryRun(input);
  const expectedVersion = input.expectedVersion ?? null;
  if (expectedVersion !== null && !isVersion(expectedVersion)) throw new ValidationError('INVALID_VERSION', 'expectedVersion is a version number');
  return { requestId, dryRun, expectedVersion };
}

/**
 * The same for a command that works on several parcels. Instead of one expectedVersion it takes
 * expectedVersions, an object from parcel reference to version, for all or some of its parcels. The
 * keys are read the way references are read everywhere; a version for a parcel the command does not
 * name is a mistake of the caller.
 *
 * @param {object} input the result of readArgs
 * @param {string[]} refs the parcels of the command, in label form
 * @returns {{ requestId: string | null, dryRun: boolean, expectedVersions: Record<string, number> }}
 */
export function readBatchOptions(input, refs) {
  const requestId = readRequestId(input);
  const dryRun = readDryRun(input);
  const given = input.expectedVersions ?? {};
  if (given === null || typeof given !== 'object' || Array.isArray(given)) throw new ValidationError('INVALID_VERSION', 'expectedVersions is an object');
  const expectedVersions = {};
  for (const [key, version] of Object.entries(given)) {
    let ref;
    try { ref = parseRef(key); } catch { throw new ValidationError('INVALID_VERSION', `expectedVersions: ${key} is not a parcel reference`); }
    if (!refs.includes(ref) || ref in expectedVersions || !isVersion(version)) throw new ValidationError('INVALID_VERSION', `expectedVersions: ${key}`);
    expectedVersions[ref] = version;
  }
  return { requestId, dryRun, expectedVersions };
}

/**
 * One word out of a fixed list, such as a reason or a way of paying. Case and blanks around the word
 * do not matter; what comes back is the word as the list has it.
 *
 * @param {unknown} value
 * @param {readonly string[]} choices lower-case words
 * @param {string} code the code of the ValidationError when the value is not one of them
 * @returns {string}
 */
export function readChoice(value, choices, code) {
  const word = typeof value === 'string' ? value.trim().toLowerCase() : null;
  if (word === null || !choices.includes(word)) throw new ValidationError(code, `expected one of: ${choices.join(', ')}`);
  return word;
}
