// Volumes and dimensions on packing lists and load plans.
import { figure } from './guard.mjs';

/** A volume in cubic metres with four significant digits: '12.50 m3', '1.250e+4 m3'. */
export function formatVolume(cubicMetres) {
  return `${figure(cubicMetres).toPrecision(4)} m3`;
}

/** Length, width and height in centimetres, one decimal each: '120.0 x 80.0 x 95.5 cm'. */
export function formatDimensions(length, width, height) {
  figure(length);
  figure(width);
  figure(height);
  return `${length.toFixed(1)} x ${width.toFixed(1)} x ${height.toFixed(1)} cm`;
}

/** How full a container is, as a percentage with one decimal: '87.5%'. */
export function loadFactor(used, capacity) {
  figure(used);
  figure(capacity);
  return `${((used / capacity) * 100).toFixed(1)}%`;
}
