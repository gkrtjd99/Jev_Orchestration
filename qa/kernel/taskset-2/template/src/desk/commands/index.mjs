// The commands of the desk, by name.
import { annotate } from './annotate.mjs';
import { bank } from './bank.mjs';
import { charge } from './charge.mjs';
import { dispose } from './dispose.mjs';
import { extend } from './extend.mjs';
import { float } from './float.mjs';
import { forward } from './forward.mjs';
import { handover } from './handover.mjs';
import { hold } from './hold.mjs';
import { pay } from './pay.mjs';
import { receive } from './receive.mjs';
import { relabel } from './relabel.mjs';
import { release } from './release.mjs';
import { relocate } from './relocate.mjs';
import { reweigh } from './reweigh.mjs';
import { undo } from './undo.mjs';
import { waive } from './waive.mjs';

export const COMMANDS = Object.freeze({
  annotate,
  bank,
  charge,
  dispose,
  extend,
  float,
  forward,
  handover,
  hold,
  pay,
  receive,
  relabel,
  release,
  relocate,
  reweigh,
  undo,
  waive,
});
