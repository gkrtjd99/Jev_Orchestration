// Notification endpoints.
//
// Carriers and customers register an address to which the depot posts shipment events. Before an
// endpoint is stored it has to pass the checks below. They are made on the parsed address, in the
// order listed, and the first one that fails decides the error code.
import { ValidationError } from '../util/errors.mjs';
import { hostChecks } from './hosts.mjs';
import { DEFAULT_PORTS, parse } from './parse.mjs';

const DEFAULT_PORT_LIST = Object.freeze([443, 8443]);

/**
 * The port an address connects to: the one it names, or the default of its protocol.
 * null for protocols without a default port. Throws ValidationError BAD_ADDRESS.
 */
export function effectivePort(address) {
  const url = parse(address);
  if (url.port !== '') return Number(url.port);
  return DEFAULT_PORTS[url.protocol] ?? null;
}

/**
 * Checks a notification endpoint and returns it in the form in which it is stored:
 *
 *   checkEndpoint('HTTPS://Hooks.Carrier.Example:8443/depot/events?tenant=7#x')
 *   -> { address: 'https://hooks.carrier.example:8443/depot/events?tenant=7',
 *        host: 'hooks.carrier.example', port: 8443, path: '/depot/events?tenant=7' }
 *
 * policy (all optional):
 *   allowHttp     accept http as well as https (test tenants); default false
 *   allowPrivate  accept hosts on private networks; default false
 *   ports         the ports an endpoint may use; default [443, 8443], plus 80 when allowHttp is set
 *
 * Errors, in this order (ValidationError):
 *   BAD_ADDRESS            the address cannot be parsed
 *   ENDPOINT_SCHEME        not https (or http, when allowed)
 *   ENDPOINT_CREDENTIALS   the address contains a user name or a password
 *   ENDPOINT_NO_HOST       the address has no host
 *   ENDPOINT_PRIVATE_HOST  the host is private (see isPrivateHost) and allowPrivate is not set
 *   ENDPOINT_PORT          the port is not one of the allowed ports
 *
 * A fragment is dropped: it is never sent to a server. The returned record is frozen.
 */
export function checkEndpoint(address, policy = {}) {
  const url = parse(address);
  const allowHttp = policy.allowHttp === true;
  if (url.protocol !== 'https:' && !(allowHttp && url.protocol === 'http:')) {
    throw new ValidationError('ENDPOINT_SCHEME', `Endpoints must use https: ${url.protocol}`);
  }
  if (url.username !== '' || url.password !== '') {
    throw new ValidationError('ENDPOINT_CREDENTIALS', 'Endpoints must not contain credentials');
  }
  if (url.hostname === '') throw new ValidationError('ENDPOINT_NO_HOST', 'Endpoints need a host');
  if (policy.allowPrivate !== true && hostChecks.isPrivate(url)) {
    throw new ValidationError('ENDPOINT_PRIVATE_HOST', `Endpoints must be reachable from outside: ${url.hostname}`);
  }
  const port = url.port !== '' ? Number(url.port) : DEFAULT_PORTS[url.protocol];
  const ports = policy.ports ?? (allowHttp ? [...DEFAULT_PORT_LIST, 80] : DEFAULT_PORT_LIST);
  if (!ports.includes(port)) throw new ValidationError('ENDPOINT_PORT', `Port ${port} is not open for endpoints`);
  url.hash = '';
  return Object.freeze({ address: url.href, host: url.hostname, port, path: `${url.pathname}${url.search}` });
}

/**
 * Checks a list of endpoints for the tenant import and reports instead of throwing:
 *   [{ address: <as given>, ok: true, endpoint: {...} } | { address: <as given>, ok: false, code }]
 */
export function checkEndpoints(addresses, policy = {}) {
  if (!Array.isArray(addresses)) throw new ValidationError('BAD_ADDRESS_LIST', 'A list of addresses is required');
  return addresses.map((address) => {
    try {
      return { address, ok: true, endpoint: checkEndpoint(address, policy) };
    } catch (error) {
      if (!(error instanceof ValidationError)) throw error;
      return { address, ok: false, code: error.code };
    }
  });
}
