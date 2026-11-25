// Live status feeds.
//
// Carriers that offer a live feed serve it from the same host as their API, over a WebSocket, under
// 'feeds/<channel>' below the API's path. Operations only configures the API address; the feed
// address is derived from it here, and a feed address is mapped back to its API here.
import { ValidationError } from '../util/errors.mjs';
import { parse } from './parse.mjs';

const CHANNEL = /^[a-z0-9][a-z0-9-]{0,39}$/;
const TO_FEED = { 'http:': 'ws:', 'https:': 'wss:', 'ws:': 'ws:', 'wss:': 'wss:' };
const TO_SERVICE = { 'ws:': 'http:', 'wss:': 'https:' };

/**
 * The address of a feed channel of a carrier API.
 *
 *   feedAddress('https://api.carrier.example/v2?key=abc#docs', 'shipments', { since: 1700000000, topics: ['eta', 'customs'] })
 *   -> 'wss://api.carrier.example/v2/feeds/shipments?since=1700000000&topic=eta&topic=customs'
 *
 * http becomes ws and https becomes wss; an address that is ws or wss already keeps its scheme.
 * User name, password, query and fragment of the API address are not carried over. options:
 *   since    only events after this time (whole seconds since the epoch)
 *   topics   a list of topics, one `topic` parameter each
 *
 * Throws ValidationError BAD_ADDRESS, NOT_A_FEED_SERVICE for other schemes, BAD_CHANNEL for a channel
 * that is not a lower-case word (letters, digits, dashes; at most 40 characters), BAD_SINCE, BAD_TOPIC.
 */
export function feedAddress(service, channel, options = {}) {
  const url = parse(service);
  const scheme = TO_FEED[url.protocol];
  if (scheme === undefined) throw new ValidationError('NOT_A_FEED_SERVICE', `No feed over ${url.protocol}`);
  if (typeof channel !== 'string' || !CHANNEL.test(channel)) throw new ValidationError('BAD_CHANNEL', 'A channel is a lower-case word');
  if (options.since !== undefined && (!Number.isInteger(options.since) || options.since < 0)) {
    throw new ValidationError('BAD_SINCE', 'since is a whole number of seconds');
  }
  const topics = options.topics ?? [];
  if (!Array.isArray(topics) || topics.some((topic) => typeof topic !== 'string' || topic === '')) {
    throw new ValidationError('BAD_TOPIC', 'topics is a list of text');
  }
  url.protocol = scheme;
  url.username = '';
  url.password = '';
  url.pathname = `${url.pathname.endsWith('/') ? url.pathname : `${url.pathname}/`}feeds/${channel}`;
  url.search = '';
  url.hash = '';
  if (options.since !== undefined) url.searchParams.set('since', String(options.since));
  for (const topic of topics) url.searchParams.append('topic', topic);
  return url.href;
}

/**
 * The API a feed address belongs to and the channel it names:
 *
 *   feedService('wss://api.carrier.example/v2/feeds/shipments?since=1700000000')
 *   -> { service: 'https://api.carrier.example/v2/', channel: 'shipments', since: 1700000000, topics: [] }
 *
 * since is null when the address has no usable `since` parameter.
 * Throws ValidationError BAD_ADDRESS, and NOT_A_FEED for an address that is not ws or wss or whose
 * path does not end with 'feeds/<channel>'.
 */
export function feedService(feed) {
  const url = parse(feed);
  const scheme = TO_SERVICE[url.protocol];
  const match = /^(.*\/)feeds\/([^/]+)$/.exec(url.pathname);
  if (scheme === undefined || match === null || !CHANNEL.test(match[2])) throw new ValidationError('NOT_A_FEED', `Not a feed address: ${url.href}`);
  const since = url.searchParams.get('since');
  const topics = url.searchParams.getAll('topic');
  url.protocol = scheme;
  url.pathname = match[1];
  url.search = '';
  url.hash = '';
  return { service: url.href, channel: match[2], since: since !== null && /^\d{1,15}$/.test(since) ? Number(since) : null, topics };
}
