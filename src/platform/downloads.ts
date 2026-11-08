import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';

/**
 * Where a customer gets the Windows program: /download is one page in Arabic with the newest installer, and /download/<file> is the
 * file itself, served from a folder on the server (DOWNLOADS_DIR, mounted read-only), never from the code. A release puts the
 * installer there with a small latest.json beside it:
 *   { "version": "0.42.0", "file": "UPLINKO-Retail-OS-Setup-0.42.0.exe", "size": 308190565, "sha256": "…", "date": "2026-11-08" }
 * GitHub refuses files over 100 MB and the repository is private, so a shop cannot be sent there. Server edition only.
 */

export type Latest = { version: string; file: string; size: number; sha256: string; date?: string; tag: string };

/** A file's size and time as one short mark: the same file, the same mark (its ETag, and the key of its link on the page). */
export const fileTag = (st: fs.Stats) => `${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}`;

/** Only plain names straight inside the folder, of the kinds a release puts there: no path, no hidden file, nothing else. */
export const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.(exe|uplinko|pdf)$/;

export function readLatest(dir: string): Latest | null {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dir, 'latest.json'), 'utf8'));
    if (typeof j?.version !== 'string' || typeof j?.file !== 'string' || !SAFE_NAME.test(j.file)) return null;
    const st = fs.statSync(path.join(dir, j.file));
    if (!st.isFile()) return null;
    return { version: j.version, file: j.file, size: st.size, sha256: typeof j.sha256 === 'string' && /^[0-9a-f]{64}$/i.test(j.sha256) ? j.sha256.toLowerCase() : '', date: typeof j.date === 'string' ? j.date : undefined, tag: fileTag(st) };
  } catch {
    return null;
  }
}

/**
 * The app's own Arabic face (IBM Plex Sans Arabic, already in the web app's build): a phone or PC with no Arabic font of its own
 * showed the page's words as separate letters. The files carry a hash in their names, so they are looked up once in the build.
 */
export function fontFaces(webDist: string | undefined): string {
  if (!webDist) return '';
  let names: string[] = [];
  try { names = fs.readdirSync(path.join(webDist, 'assets')); } catch { return ''; }
  const face = (sub: string, w: number, range: string) => {
    const f = names.find((n) => n.startsWith(`ibm-plex-sans-arabic-${sub}-${w}-normal-`) && n.endsWith('.woff2'));
    return f ? `@font-face{font-family:"Plex Arabic";font-weight:${w};font-display:swap;src:url(/assets/${f}) format("woff2");unicode-range:${range}}` : '';
  };
  const AR = 'U+0600-06FF,U+0750-077F,U+0870-08FF,U+FB50-FDFF,U+FE70-FEFF,U+200C-200E', LA = 'U+0000-00FF,U+2000-206F';
  return [face('arabic', 400, AR), face('arabic', 700, AR), face('latin', 400, LA), face('latin', 700, LA)].join('');
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
const mb = (n: number) => `${Math.round(n / 1048576)} ميجا`;

/** The page itself: no script, so it opens the same on an old phone, and the header rule of the rest of the site still holds. */
export function downloadPage(latest: Latest | null, fonts = ''): string {
  // the mark makes the link new for Cloudflare: its copy under the bare name was cut at 113 MB (2026-11-08) and would stall there
  const file = latest ? `/download/${encodeURIComponent(latest.file)}?k=${latest.tag}` : '';
  const main = latest
    ? `<a class="get" href="${file}" download>نزّل البرنامج</a>
      <ul class="facts" aria-label="عن الملف">
        <li>النسخة <b dir="ltr">${esc(latest.version)}</b></li>
        <li>الحجم <b>${mb(latest.size)}</b></li>
        <li>ويندوز 10 أو 11، 64 بت</li>
      </ul>`
    : `<p class="soon">النسخة الجديدة بتترفع دلوقتي. جرّب تاني بعد شوية.</p>`;
  const hash = latest?.sha256
    ? `<details><summary>للفني: اتأكد إن الملف نزل سليم</summary>
        <p>افتح موجه الأوامر في فولدر التنزيلات واكتب:</p>
        <code dir="ltr">certutil -hashfile ${esc(latest.file)} SHA256</code>
        <p>لازم يطلع نفس الرقم ده:</p>
        <code dir="ltr" class="sum">${esc(latest.sha256)}</code>
      </details>`
    : '';
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>نزّل UPLINKO Retail OS</title>
<meta name="description" content="برنامج المحل على الكمبيوتر: بيبيع ويطبع من غير نت، وبيانات المحل بتفضل عندك.">
<link rel="icon" href="/icons/icon.svg" type="image/svg+xml">
<style>
${fonts}
:root{--night:#0E1A2B;--night-2:#16263D;--amber:#F2B233;--paper:#F6F4EF;--ink:#16202C;--ink-2:#4A5563;--line:#DCD8CF}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:17px/1.7 "Plex Arabic","Segoe UI",Tahoma,"Noto Sans Arabic",Arial,sans-serif}
.top{background:var(--night);color:#fff;padding:40px 16px 56px}
.wrap{max-width:760px;margin:0 auto}
.brand{display:flex;align-items:center;gap:12px;font-weight:700;letter-spacing:.2px}
.brand img{width:44px;height:44px}
h1{font-size:clamp(28px,6vw,40px);line-height:1.3;margin:28px 0 8px}
.lead{color:#C9D3E0;margin:0 0 28px;max-width:34em}
.get{display:inline-flex;align-items:center;justify-content:center;min-height:56px;padding:0 36px;border-radius:14px;background:var(--amber);color:#1B1405;font-size:20px;font-weight:700;text-decoration:none}
.get:hover{background:#F6C45A}
.get:focus-visible,summary:focus-visible{outline:3px solid #fff;outline-offset:3px}
.facts{list-style:none;display:flex;flex-wrap:wrap;gap:8px 20px;padding:0;margin:18px 0 0;color:#C9D3E0;font-size:15px}
.facts b{color:#fff;font-weight:600}
.soon{background:var(--night-2);border-radius:12px;padding:16px 20px;margin:0}
main{padding:40px 16px 56px}
h2{font-size:22px;margin:0 0 16px}
ol{margin:0;padding:0;list-style:none;counter-reset:s}
ol>li{counter-increment:s;position:relative;padding:0 52px 22px 0}
ol>li::before{content:counter(s);position:absolute;right:0;top:0;width:36px;height:36px;border-radius:50%;background:var(--night);color:var(--amber);display:grid;place-items:center;font-weight:700}
ol>li b{display:block}
.note{border-inline-start:4px solid var(--amber);background:#fff;padding:14px 18px;border-radius:0 10px 10px 0;margin:8px 0 28px;color:var(--ink-2)}
details{background:#fff;border:1px solid var(--line);border-radius:12px;padding:12px 18px}
summary{cursor:pointer;font-weight:600;min-height:32px}
code{display:block;background:var(--paper);border:1px solid var(--line);border-radius:8px;padding:10px 12px;font:14px/1.5 Consolas,monospace;overflow-wrap:anywhere;text-align:left}
.sum{font-size:13px}
footer{color:var(--ink-2);font-size:15px;padding:0 16px 40px}
footer a{color:var(--ink)}
</style>
</head>
<body>
<header class="top"><div class="wrap">
  <div class="brand"><img src="/icons/icon.svg" alt="" width="44" height="44"><span>UPLINKO Retail OS</span></div>
  <h1>برنامج المحل على الكمبيوتر</h1>
  <p class="lead">بيبيع ويطبع الفاتورة من غير نت، والبيانات بتفضل على جهاز المحل. لو النت قطع أو النور قطع، بيكمّل من مكانه.</p>
  ${main}
</div></header>
<main><div class="wrap">
  <h2>التسطيب</h2>
  <ol>
    <li><b>استنى التحميل يخلص.</b>الملف كبير، فممكن ياخد وقت. لو وقف في النص، افتح التنزيلات في المتصفح ودوس «استئناف» أو Resume، وهيكمّل من مكانه.</li>
    <li><b>افتح الملف اللي نزل.</b>لو المتصفح قال إن الملف مش منتشر، اختار «الاحتفاظ بالملف» أو Keep.</li>
    <li><b>لو ويندوز قال «Windows protected your PC»</b>دوس «More info» وبعدين «Run anyway». ده بيظهر لأي برنامج جديد على الجهاز.</li>
    <li><b>اختار المكان ودوس «تنصيب».</b>ويندوز هيسألك تسمح للبرنامج، دوس «Yes». التسطيب بياخد حوالي 3 دقايق.</li>
    <li><b>افتح البرنامج من الأيقونة اللي على سطح المكتب.</b>فعّله بالكود اللي هيوصلك من UPLINKO، واكتب اسم المحل ورقم موبايلك وكلمة سر.</li>
  </ol>
  <p class="note">لو عدّت 3 دقايق ومظهرش سؤال ويندوز «تسمح للبرنامج؟»، اعمل ريستارت للجهاز وافتح الملف تاني.</p>
  ${hash}
</div></main>
<footer><div class="wrap">محتاج مساعدة في التسطيب؟ كلّم UPLINKO من <a href="https://uplinko-tech.com">uplinko-tech.com</a></div></footer>
</body>
</html>`;
}

/** One `bytes=a-b` range of a file of `size` bytes: null = the whole file, 'bad' = a range outside it. Several ranges get the whole file. */
export function byteRange(h: string | undefined, size: number): { start: number; end: number } | null | 'bad' {
  const m = /^bytes=(\d*)-(\d*)$/.exec((h || '').trim());
  if (!m || (!m[1] && !m[2])) return null;
  let start: number, end: number;
  if (!m[1]) { const n = Number(m[2]); if (n === 0) return 'bad'; start = Math.max(0, size - n); end = size - 1; }
  else { start = Number(m[1]); end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1; }
  if (start >= size || start > end) return 'bad';
  return { start, end };
}

export async function downloadRoutes(app: FastifyInstance, opts: { dir: string; webDist?: string }): Promise<void> {
  const dir = opts.dir;
  const fonts = fontFaces(opts.webDist);
  app.get('/download', async (_req, reply) => {
    reply.header('Cache-Control', 'no-cache').type('text/html; charset=utf-8');
    return downloadPage(readLatest(dir), fonts);
  });
  app.get<{ Params: { file: string } }>('/download/:file', async (req, reply) => {
    const name = req.params.file;
    const full = path.join(dir, name);
    let st: fs.Stats | null = null;
    if (SAFE_NAME.test(name)) { try { st = fs.statSync(full); } catch { st = null; } }
    if (!st?.isFile()) return reply.code(404).header('Cache-Control', 'no-store').type('text/plain; charset=utf-8').send('الملف ده مش موجود. افتح /download وخد النسخة الجديدة.');
    const span = byteRange(req.headers.range, st.size);
    if (span === 'bad') return reply.code(416).header('Content-Range', `bytes */${st.size}`).send();
    // never kept by Cloudflare: for a file it may keep, it ignores the browser's «the rest from byte N» and pulls the whole file from
    // here first, and over this server's slow upload that pull broke at ~110 MB every time (2026-11-08), so a dropped download could
    // never go on. Passed straight through, the browser's «استئناف» (or a download manager) picks up exactly where it stopped.
    reply.header('Cache-Control', 'private, no-store').header('Accept-Ranges', 'bytes').header('ETag', `"${fileTag(st)}"`)
      .header('Last-Modified', st.mtime.toUTCString()).header('Content-Disposition', `attachment; filename="${name}"`)
      .type(name.endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream');
    // a weak line that drops half-way picks up from where it stopped (the browser asks for the rest), never from the start
    if (span) {
      reply.code(206).header('Content-Range', `bytes ${span.start}-${span.end}/${st.size}`).header('Content-Length', String(span.end - span.start + 1));
      return reply.send(fs.createReadStream(full, { start: span.start, end: span.end }));
    }
    reply.header('Content-Length', String(st.size));
    return reply.send(fs.createReadStream(full));
  });
}
