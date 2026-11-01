import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { config } from '../../config';
import { errors } from '../../platform/errors';
import { staff } from '../../platform/auth';
import { platformAudit } from '../../platform/audit';
import { checkNow, discardStaged, installNow, receiveFile, setAuto, startDownload, updatesView } from '../../platform/updates';

/**
 * «التحديثات» in the Windows program's settings: what version this is, what is waiting, and the owner's three buttons — look
 * now, install now, open a file that came on a flash drive or over WhatsApp. Owner only; changes sit behind the owner's password
 * like the rest of Administration (registered under adminGuard in index.ts).
 */
export async function updatesRoutes(app: FastifyInstance) {
  const owner = (req: FastifyRequest) => {
    if (config.edition !== 'desktop') throw errors.notFound('Updates');
    const s = staff(req);
    if (!s.isOwner) throw errors.denied('Only the owner of the shop can update the program', 'تحديث البرنامج لصاحب المحل بس.');
    return s;
  };
  const who = (req: FastifyRequest) => { const s = staff(req); return { type: 'user' as const, id: s.id, label: s.username, ip: req.ip }; };

  // the file arrives as it is (application/octet-stream) and goes to disk as it comes: an update can be tens of megabytes
  app.addContentTypeParser('application/octet-stream', (_req, payload, done) => done(null, payload));

  app.get('/updates', async (req) => { owner(req); return updatesView(); });

  app.post('/updates/check', async (req) => {
    owner(req);
    await checkNow();
    startDownload();
    return updatesView();
  });

  app.post('/updates/install', async (req) => {
    const s = owner(req);
    const r = await installNow('now', s.username);
    await platformAudit({ actor: who(req), action: 'update.install_asked', after: { to: r.version } }).catch(() => undefined);
    return { ...(await updatesView()), started: r.version };
  });

  app.post('/updates/file', async (req) => {
    owner(req);
    if (!req.body || typeof (req.body as any).pipe !== 'function') throw errors.validation('Send the update file itself', 'اختار ملف التحديث نفسه');
    const st = await receiveFile(req.body as any);
    await platformAudit({ actor: who(req), action: 'update.file_opened', after: { version: st.version } }).catch(() => undefined);
    return updatesView();
  });

  app.put('/updates/settings', async (req) => {
    owner(req);
    const b = z.object({ auto: z.boolean() }).parse(req.body);
    await setAuto(b.auto);
    return updatesView();
  });

  app.delete('/updates/staged', async (req) => {
    owner(req);
    await discardStaged();
    await platformAudit({ actor: who(req), action: 'update.discarded' }).catch(() => undefined);
    return updatesView();
  });
}
