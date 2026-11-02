import fs from 'node:fs';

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
