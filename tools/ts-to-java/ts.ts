// The engine's own TypeScript, which still has a compiler API; ours is the native TypeScript 7.
import { createRequire } from 'node:module';
import type * as T from '../../vendor/osrs-dps-calc/node_modules/typescript/lib/typescript.d.ts';

const require = createRequire(import.meta.url);
const ts: typeof T = require('../../vendor/osrs-dps-calc/node_modules/typescript');

export default ts;
