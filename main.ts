// Sandbox entrypoint for predicted-crypto-week-02 (Node 22).
// Copies PREDICTED.json to /output/PREDICTED.json and does nothing else;
// the live bot is bot.mjs, executed outside the sandbox.

import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
mkdirSync('/output', { recursive: true });
copyFileSync(join(here, 'PREDICTED.json'), '/output/PREDICTED.json');
