// `file:` links into the document store.
//
// Scanned waybills and customs papers are referenced by file links. The document store is mounted
// on a POSIX path on every host the back office runs on, so paths are always read the POSIX way,
// also when a developer runs the code on a Windows machine.
import { fileURLToPath } from 'node:url';
import { ValidationError } from '../util/errors.mjs';

/**
 * The path a file link points to:
 *
 *   documentPath('file:///srv/docs/2024/way%20bill.pdf')  -> '/srv/docs/2024/way bill.pdf'
 *
 * Throws ValidationError:
 *   BAD_ADDRESS        the link cannot be parsed
 *   NOT_A_FILE_LINK    the link is not a file link
 *   REMOTE_FILE_LINK   the link names another machine
 *   BAD_FILE_PATH      the path cannot be a path in the store (an encoded '/', bytes that are not text)
 */
export function documentPath(link) {
  if (typeof link !== 'string') throw new ValidationError('BAD_ADDRESS', 'A link must be text');
  try {
    return fileURLToPath(link, { windows: false });
  } catch (error) {
    if (error.code === 'ERR_INVALID_URL') throw new ValidationError('BAD_ADDRESS', `Not a web address: ${link}`);
    if (error.code === 'ERR_INVALID_URL_SCHEME') throw new ValidationError('NOT_A_FILE_LINK', `Not a file link: ${link}`);
    if (error.code === 'ERR_INVALID_FILE_URL_HOST') throw new ValidationError('REMOTE_FILE_LINK', `The document store is local: ${link}`);
    throw new ValidationError('BAD_FILE_PATH', `Not a path in the document store: ${link}`);
  }
}

/**
 * Whether a file link points into a directory of the store (or is that directory).
 * `root` is an absolute POSIX path; slashes at its end do not matter.
 * Links that documentPath rejects are not under anything. Never throws for a text link.
 */
export function isDocumentUnder(link, root) {
  if (typeof root !== 'string' || !root.startsWith('/')) throw new ValidationError('BAD_ROOT', 'The root must be an absolute path');
  let path;
  try {
    path = documentPath(link);
  } catch (error) {
    if (!(error instanceof ValidationError)) throw error;
    return false;
  }
  const directory = root.replace(/\/+$/, '');
  return path === directory || path === `${directory}/` || path.startsWith(`${directory}/`);
}

/** The file name of a document link: the last part of its path ('' for a link to a directory). */
export function documentName(link) {
  const path = documentPath(link);
  return path.slice(path.lastIndexOf('/') + 1);
}
