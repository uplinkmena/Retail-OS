import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { need, staff } from '../../platform/auth';
import { errors } from '../../platform/errors';
import { config } from '../../config';
import { readScale, saveScaleCfg, scaleCfg, scalePorts, type ScaleCfg } from '../../platform/scale';

/** The scale on this PC's serial port (the Windows program): its setting, its ports, and one reading for the till. */
export async function scaleRoutes(app: FastifyInstance) {
  app.get('/scale', { preHandler: need('pos.sell') }, async () => ({ edition: config.edition, ...(config.edition === 'desktop' ? await scaleCfg() : { on: false }) }));
  app.get('/scale/read', { preHandler: need('pos.sell') }, async () => {
    const r = await readScale();
    if ('error' in r && r.error && !('kg' in r)) return { ok: false, error: r.error };
    return { ok: true, ...r };
  });
  app.get('/scale/ports', { preHandler: need('settings.manage') }, async () => ({ ports: config.edition === 'desktop' ? await scalePorts() : [] }));
  app.put('/scale', { preHandler: need('settings.manage') }, async (req) => {
    if (config.edition !== 'desktop') throw errors.state('Desktop only', 'الميزان على الكابل للويندوز بس. على الويب بيتوصل من Chrome.');
    if (!staff(req).isOwner && !staff(req).permissions.has('settings.manage')) throw errors.forbidden();
    const b = z.object({ on: z.boolean(), port: z.string().regex(/^COM\d{1,3}$/i), baud: z.coerce.number().int().refine((n) => [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200].includes(n)),
      data_bits: z.union([z.literal(7), z.literal(8)]), parity: z.enum(['None', 'Even', 'Odd']), stop_bits: z.enum(['One', 'Two']), request: z.enum(['none', 'W', 'P', 'ENQ', 'SI', 'R']), unit: z.enum(['kg', 'g']), auto: z.boolean().default(true) }).parse(req.body);
    const cfg = { ...b, port: b.port.toUpperCase() } as ScaleCfg;
    await saveScaleCfg(cfg);
    return { cfg, test: cfg.on ? await readScale(cfg) : null };
  });
}
