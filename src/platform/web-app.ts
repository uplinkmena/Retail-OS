import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import fstatic from '@fastify/static';

/**
 * The web app (back office, till, platform console, customer pages) as the files in web/dist.
 *
 * How long a browser may keep each file is what stood behind the white screen of the Windows program after an update: the window
 * opened the page it had kept from the version before, and that page asked for script files the new version no longer has. So:
 *   · index.html, which answers every screen's address, is never used without asking the server first (a quick 304 when unchanged),
 *   · the files under /assets/ carry a hash of their content in their name, so a name never changes meaning: kept for a year,
 *   · a file under /assets/ that does not exist is a 404, never index.html: an old page then fails cleanly and opens afresh, instead
 *     of choking on a web page where it expected a script.
 */

const YEAR = 'public, max-age=31536000, immutable';
const ASK_FIRST = 'no-cache';
const HOUR = 'public, max-age=3600';

/** How long a browser may keep this file of the web app (its path inside web/dist, with forward slashes). */
export function cacheRule(rel: string): string {
  const p = rel.replace(/^\/+/, '');
  if (p.startsWith('assets/')) return YEAR;
  if (p.endsWith('.html') || p === 'sw.js' || p.endsWith('.webmanifest')) return ASK_FIRST;
  return HOUR;
}

/**
 * The name of the app's own script in this index.html (`index-<hash>`). A page knows the one it was opened with, so the two
 * together tell a page kept from an older version (web/src/app/updating.ts, and the window in desktop/shell/src/guard.rs).
 */
export function buildOf(html: string): string | null {
  const m = /\/assets\/(index-[\w-]+)\.js/.exec(html);
  return m ? m[1] : null;
}

export function readBuild(webDist: string): string | null {
  try { return buildOf(fs.readFileSync(path.join(webDist, 'index.html'), 'utf8')); } catch { return null; }
}

export async function registerWebApp(app: FastifyInstance, webDist: string): Promise<void> {
  await app.register(fstatic, {
    root: webDist, prefix: '/', decorateReply: true, wildcard: false, index: false,
    // the rule is set per file below; the plugin's own one-size header would overwrite it
    cacheControl: false,
    setHeaders: (res, file) => { res.setHeader('Cache-Control', cacheRule(path.relative(webDist, file).split(path.sep).join('/'))); },
  });
  app.setNotFoundHandler(async (req, reply) => {
    const url = req.url.split('?')[0];
    if (req.method !== 'GET' || url.startsWith('/api/') || url.startsWith('/media/')) return reply.code(404).send({ error: 'not_found', message: 'Not found' });
    if (url.startsWith('/assets/')) return reply.code(404).header('Cache-Control', 'no-store').type('text/plain; charset=utf-8').send('Not found');
    reply.header('Cache-Control', ASK_FIRST);
    return reply.sendFile('index.html');
  });
}
