// Telegrams of the handheld scanners.
//
//   STX (0x02)  symbology letter  data  ETX (0x03)  two hexadecimal digits  CR LF
//
// The two digits are the XOR of every byte between STX and ETX. The data is text in the encoding
// the scanner is configured for (latin1 unless the depot says otherwise).
import { ValidationError } from '../util/errors.mjs';
import { plain, requireText, view } from './bytes.mjs';

const STX = 0x02;
const ETX = 0x03;

const xorOf = (buffer) => buffer.reduce((sum, byte) => sum ^ byte, 0);

/**
 * The telegram of a scan { symbology, text }. options: { encoding = 'latin1' }.
 * Throws ValidationError BAD_SCAN when symbology is not one ASCII letter or text is not a string,
 * and what Buffer throws for the encoding.
 */
export function buildScan(scan, options = {}) {
  const { encoding = 'latin1' } = options;
  if (scan === null || typeof scan !== 'object' || typeof scan.symbology !== 'string' || !/^[A-Za-z]$/.test(scan.symbology)) throw new ValidationError('BAD_SCAN', 'A scan needs a symbology letter');
  const body = Buffer.concat([Buffer.from(scan.symbology, 'latin1'), Buffer.from(requireText(scan.text, 'BAD_SCAN'), encoding)]);
  const check = Buffer.from([xorOf(body)]).toString('hex').toUpperCase();
  return plain(Buffer.concat([Buffer.from([STX]), body, Buffer.from([ETX]), Buffer.from(`${check}\r\n`, 'latin1')]));
}

/**
 * The scan in a telegram: { symbology, text, checksum, valid }. Bytes before STX are ignored;
 * `checksum` is the two characters after ETX as sent and `valid` says whether they are the right digits.
 * Throws ValidationError BAD_BYTES / NOT_A_SCAN (no STX, no ETX behind it, or nothing between them),
 * and what Buffer throws for the encoding.
 */
export function parseScan(bytes, options = {}) {
  const { encoding = 'latin1' } = options;
  const buffer = view(bytes);
  const start = buffer.indexOf(STX);
  const end = start === -1 ? -1 : buffer.indexOf(ETX, start + 1);
  if (end === -1 || end === start + 1) throw new ValidationError('NOT_A_SCAN', 'No telegram');
  const checksum = buffer.toString('latin1', end + 1, end + 3);
  const digits = Buffer.from(checksum, 'hex');
  return {
    symbology: buffer.toString('latin1', start + 1, start + 2),
    text: buffer.toString(encoding, start + 2, end),
    checksum,
    valid: checksum.length === 2 && digits.length === 1 && digits.readUInt8(0) === xorOf(buffer.subarray(start + 1, end)),
  };
}

/**
 * The scans of a stream of telegrams: { scans, rest }. A telegram ends with CR LF; lines that are
 * not telegrams are left out, and `rest` is what follows the last CR LF.
 * Throws ValidationError BAD_BYTES, and what Buffer throws for the encoding.
 */
export function parseScans(bytes, options = {}) {
  const buffer = view(bytes);
  const scans = [];
  let from = 0;
  for (let at = buffer.indexOf('\r\n', from, 'latin1'); at !== -1; at = buffer.indexOf('\r\n', from, 'latin1')) {
    try {
      scans.push(parseScan(buffer.subarray(from, at), options));
    } catch (error) {
      if (!(error instanceof ValidationError)) throw error;
    }
    from = at + 2;
  }
  return { scans, rest: plain(buffer.subarray(from)) };
}
