import fs from 'node:fs';
import { pack, verifyFile } from './format';
import { UPDATE_KEYS } from './keys';

/**
 * Makes and checks update files. desktop/build.sh runs it on web01, where the signing key lives:
 *
 *   node dist/updater/pack-cli.js pack --app <staged app> --out <file.uplinko> --version 0.36.1 --min-from 0.36.0 \
 *        --node 22.23.4 --modules-sha <sha256 of package-lock.json> --notes <notes.txt> --key <private.pem> --kid <kid> \
 *        [--launcher <UPLINKO.exe>] [--no-modules]
 *   node dist/updater/pack-cli.js verify <file.uplinko>
 *
 * The notes file is what the owner reads before pressing «حدّث»: one line per point, plain Arabic; lines starting with # are skipped.
 */
function arg(name: string): string | undefined { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; }
function need(name: string): string { const v = arg(name); if (!v) { console.error(`missing ${name}`); process.exit(2); } return v; }

async function main() {
  const cmd = process.argv[2];
  if (cmd === 'verify') {
    const v = await verifyFile(process.argv[3], UPDATE_KEYS);
    console.log(JSON.stringify({ ok: true, kid: v.kid, sha256: v.sha256, size: v.size, manifest: v.manifest }, null, 1));
    return;
  }
  if (cmd !== 'pack') { console.error('usage: pack-cli pack|verify …'); process.exit(2); }
  const notes = arg('--notes') ? fs.readFileSync(arg('--notes')!, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')) : [];
  const m = pack({
    appDir: need('--app'), out: need('--out'), version: need('--version'), minFrom: need('--min-from'), node: need('--node'),
    modulesSha: need('--modules-sha'), withModules: !process.argv.includes('--no-modules'), launcherExe: arg('--launcher') || null, notes,
    key: { kid: need('--kid'), privateKeyPem: fs.readFileSync(need('--key'), 'utf8') },
  });
  // the file is checked the way a shop's PC will check it, with the keys the program carries, before anyone is offered it
  const v = await verifyFile(need('--out'), UPDATE_KEYS);
  console.log(`${need('--out')}: ${m.version} (from ${m.min_from}), ${m.files} files, ${(v.size / 1048576).toFixed(1)} MB, sha256 ${v.sha256}`);
}
main().catch((e) => { console.error(e?.messageAr ? `${e.message} — ${e.messageAr}` : e); process.exit(1); });
