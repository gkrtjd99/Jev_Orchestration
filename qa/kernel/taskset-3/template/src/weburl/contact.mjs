// `mailto:` and `tel:` links on contact cards.
//
// Carrier and customer records carry contact links as they were pasted from web pages and mail
// signatures. The desks' software wants the parts.
import { ValidationError } from '../util/errors.mjs';
import { parse } from './parse.mjs';

function unescape(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    throw new ValidationError('BAD_CONTACT', `Not readable: ${text}`);
  }
}

/**
 * The parts of a contact link.
 *
 *   parseContact('mailto:Ops@Carrier.Example,night@carrier.example?subject=Dock+7&cc=lead@carrier.example')
 *   -> { kind: 'mail', recipients: ['Ops@Carrier.Example', 'night@carrier.example'],
 *        subject: 'Dock 7', cc: ['lead@carrier.example'], body: null }
 *
 *   parseContact('tel:+82-51-555-0100;ext=12')
 *   -> { kind: 'phone', number: '+82515550100', extension: '12' }
 *
 * mail:   recipients are the comma-separated addresses before the query, unescaped and trimmed,
 *         empty ones left out; subject and body are the first parameter of that name (null when
 *         absent); cc collects the comma-separated addresses of every cc parameter.
 * phone:  the number is everything before the first ';' without spaces, dots, dashes and brackets;
 *         extension is the value of an ';ext=' parameter, or null.
 *
 * Throws ValidationError BAD_ADDRESS, NOT_A_CONTACT for other schemes, BAD_CONTACT for a link whose
 * escapes cannot be read or that names nobody.
 */
export function parseContact(link) {
  const url = parse(link);
  if (url.protocol === 'mailto:') {
    const split = (list) => list.split(',').map((entry) => entry.trim()).filter((entry) => entry !== '');
    const recipients = split(unescape(url.pathname));
    const cc = url.searchParams.getAll('cc').flatMap(split);
    if (recipients.length === 0 && cc.length === 0) throw new ValidationError('BAD_CONTACT', 'A mail link needs a recipient');
    return { kind: 'mail', recipients, subject: url.searchParams.get('subject'), cc, body: url.searchParams.get('body') };
  }
  if (url.protocol === 'tel:') {
    const [subscriber, ...parameters] = unescape(url.pathname).split(';');
    const number = subscriber.replace(/[\s.\-()]/g, '');
    if (number === '') throw new ValidationError('BAD_CONTACT', 'A phone link needs a number');
    const extension = parameters.find((parameter) => parameter.startsWith('ext='));
    return { kind: 'phone', number, extension: extension === undefined ? null : extension.slice(4) };
  }
  throw new ValidationError('NOT_A_CONTACT', `Not a contact link: ${url.protocol}`);
}

/**
 * A mail link for a recipient list, with optional subject and body:
 *   mailLink(['ops@carrier.example'], { subject: 'Dock 7' }) -> 'mailto:ops@carrier.example?subject=Dock+7'
 * Throws ValidationError BAD_CONTACT when there is no recipient or a recipient is not text.
 */
export function mailLink(recipients, fields = {}) {
  if (!Array.isArray(recipients) || recipients.length === 0 || recipients.some((entry) => typeof entry !== 'string' || entry.trim() === '')) {
    throw new ValidationError('BAD_CONTACT', 'A mail link needs a recipient');
  }
  const url = new URL(`mailto:${recipients.map((entry) => encodeURIComponent(entry.trim()).replaceAll('%40', '@')).join(',')}`);
  if (typeof fields.subject === 'string') url.searchParams.set('subject', fields.subject);
  if (typeof fields.body === 'string') url.searchParams.set('body', fields.body);
  return url.href;
}
