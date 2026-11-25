// Return addresses.
//
// Pages of the customer portal carry the address to go back to in a query parameter
// ('/login?return=/shipments/77'). Following such a parameter blindly sends people wherever a
// crafted link says, so a return address is only accepted when it stays on the site it came from.
import { ValidationError } from '../util/errors.mjs';
import { parse, parseRelative } from './parse.mjs';

const DEFAULT_PARAM = 'return';

/**
 * The return address a page address carries, as an absolute address, or null when it carries none.
 *
 *   returnAddress('https://portal.example/login?return=%2Fshipments%2F77%3Ftab%3D2')
 *   -> 'https://portal.example/shipments/77?tab=2'
 *
 * The value of the parameter (options.param, default 'return'; the first one when there are several)
 * is read as a reference relative to the page address, exactly as a browser would follow it.
 * It is accepted only when the result has the origin of the page; user name and password are
 * removed from it.
 *
 * Throws ValidationError BAD_ADDRESS for the page address, NO_RETURN_ORIGIN when the page address
 * has no origin to compare with, BAD_RETURN for a value that cannot be resolved, FOREIGN_RETURN for
 * one that leads elsewhere.
 */
export function returnAddress(address, options = {}) {
  const page = parse(address);
  if (page.origin === 'null') throw new ValidationError('NO_RETURN_ORIGIN', `Not a page address: ${page.protocol}`);
  const value = page.searchParams.get(options.param ?? DEFAULT_PARAM);
  if (value === null) return null;
  const target = parseRelative(value, page.href, 'BAD_RETURN');
  if (target.origin !== page.origin) throw new ValidationError('FOREIGN_RETURN', `Leads away from ${page.origin}`);
  target.username = '';
  target.password = '';
  return target.href;
}

/**
 * A page address that carries a return address:
 *
 *   withReturn('https://portal.example/login', 'https://portal.example/shipments/77?tab=2')
 *   -> 'https://portal.example/login?return=%2Fshipments%2F77%3Ftab%3D2'
 *
 * `target` is read relative to the page address and must have its origin (FOREIGN_RETURN). It is
 * stored as path, query and fragment. An earlier return address is replaced.
 * Throws ValidationError BAD_ADDRESS, NO_RETURN_ORIGIN, BAD_RETURN, FOREIGN_RETURN.
 */
export function withReturn(address, target, options = {}) {
  const page = parse(address);
  if (page.origin === 'null') throw new ValidationError('NO_RETURN_ORIGIN', `Not a page address: ${page.protocol}`);
  const url = parseRelative(target, page.href, 'BAD_RETURN');
  if (url.origin !== page.origin) throw new ValidationError('FOREIGN_RETURN', `Leads away from ${page.origin}`);
  page.searchParams.set(options.param ?? DEFAULT_PARAM, `${url.pathname}${url.search}${url.hash}`);
  return page.href;
}
