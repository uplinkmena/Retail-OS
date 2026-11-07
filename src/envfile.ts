import fs from 'node:fs';
import path from 'node:path';

/**
 * The Windows program keeps its settings and secrets in one file in the shop's data folder (readable by the system and
 * administrators only) and points ENV_FILE at it, so no secret sits in the service definition. Loaded before
 * anything else reads the environment; a value already set from outside wins.
 */
const file = process.env.ENV_FILE;
if (file) {
  try {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
    }
  } catch (e) { console.error(`ENV_FILE ${file} could not be read: ${(e as Error).message}`); }
}

/**
 * The Windows program starts faster from its second start on: Node keeps the compiled code of the program's own files on disk, in
 * the data folder's cache, instead of compiling thousands of them again every time the PC starts. Loaded before every other file
 * (index.ts imports this one first); a Node without it carries on the same.
 */
if (file && process.env.EDITION === 'desktop') {
  try {
    const mod = require('node:module') as { enableCompileCache?: (dir: string) => unknown };
    mod.enableCompileCache?.(path.join(path.dirname(file), 'cache', 'node'));
  } catch { /* no cache, the same program */ }
}
