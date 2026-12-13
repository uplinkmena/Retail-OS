import fs from 'node:fs';
import path from 'node:path';
import sharp, { type Metadata } from 'sharp';
import { config } from '../config';
import { errors } from './errors';
import { sha256 } from './crypto';

/**
 * Image storage. Uploads are decoded and re-encoded to WebP (this validates the file, strips EXIF/GPS and
 * kills polyglots — no SVG, no raw pass-through). Files are content-addressed: the same photo uploaded twice,
 * even by two stores, is stored once on disk; each store still gets its own DB record, so access is per store.
 */
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const SIZES: Record<string, Record<string, number>> = {
  logo: { sm: 128, md: 512 },
  favicon: { sm: 64, md: 192 },
  product: { sm: 256, md: 640, lg: 1200 },
  category: { sm: 256, md: 640 },
  avatar: { sm: 128, md: 256 },
  // a receipt has to stay legible: the numbers on it are the whole point
  payment_proof: { sm: 256, md: 1200 },
  // a nursery's photos of children: private, shown in the room and to the child's own family only
  nursery: { sm: 320, md: 1080 },
  // a pet's photo: private to the clinic and the pet's owner
  pet: { sm: 256, md: 800 },
  // a prescription's photo: private to the pharmacy, and sharp enough to read the doctor's hand
  rx: { sm: 320, md: 1400 },
  // a used device's photos and the seller's ID card: private, and the card sharp enough to read
  used: { sm: 320, md: 1200 },
  id_card: { sm: 320, md: 1400 },
  // the staff module: a person's photo, and the camera's picture at each clock-in
  staff: { sm: 128, md: 400 },
  attendance: { sm: 240, md: 640 },
  // the owner's own picture behind the first screen and the login: wide, and sharp on a big screen
  hero: { md: 960, lg: 1800 },
};
export type StoredImage = { sha256: string; mime: string; bytes: number; width: number; height: number; storageKey: string; variants: Record<string, { w: number; h: number; bytes: number }> };

export async function storeImage(buf: Buffer, mime: string, kind: keyof typeof SIZES): Promise<StoredImage> {
  if (!IMAGE_TYPES.includes(mime)) throw errors.badMedia();
  if (buf.length > MAX_IMAGE_BYTES) throw errors.tooLarge('Image is larger than 8 MB');
  let meta: Metadata;
  try { meta = await sharp(buf, { limitInputPixels: 40_000_000 }).metadata(); } catch { throw errors.badMedia(); }
  if (!meta.format || !['jpeg', 'png', 'webp', 'gif'].includes(meta.format)) throw errors.badMedia();
  const sha = sha256(buf);
  const rel = path.posix.join('blobs', sha.slice(0, 2), sha.slice(2, 4), sha);
  const dir = path.join(config.mediaDir, path.dirname(rel));
  fs.mkdirSync(dir, { recursive: true });
  const variants: StoredImage['variants'] = {};
  for (const [name, size] of Object.entries(SIZES[kind] || SIZES.product)) {
    const file = path.join(config.mediaDir, `${rel}-${name}.webp`);
    if (!fs.existsSync(file)) {
      const tmp = `${file}.${process.pid}.tmp`;
      // a file whose header reads fine but whose pixels are broken is the sender's problem, not a server error
      try { await sharp(buf, { limitInputPixels: 40_000_000, animated: false }).rotate().resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toFile(tmp); }
      catch { fs.rmSync(tmp, { force: true }); throw errors.badMedia(); }
      fs.renameSync(tmp, file);
    }
    const m = await sharp(file).metadata();
    variants[name] = { w: m.width || 0, h: m.height || 0, bytes: fs.statSync(file).size };
  }
  return { sha256: sha, mime: 'image/webp', bytes: buf.length, width: meta.width || 0, height: meta.height || 0, storageKey: rel, variants };
}

/** Absolute path of one variant, refusing anything that is not a plain variant name. */
export function variantPath(storageKey: string, variant: string): string | null {
  if (!/^[a-z]{2,3}$/.test(variant) || !/^blobs\/[0-9a-f]{2}\/[0-9a-f]{2}\/[0-9a-f]{64}$/.test(storageKey)) return null;
  const p = path.join(config.mediaDir, `${storageKey}-${variant}.webp`);
  return fs.existsSync(p) ? p : null;
}
export const mediaUrl = (id: string | null | undefined, variant = 'md') => (id ? `/media/${id}/${variant}.webp` : null);
/** the owner's own pictures for the first screen and the login (branding.hero_media), largest size, in their order */
export const heroUrls = (b: any): string[] => (Array.isArray(b?.hero_media) ? b.hero_media : []).slice(0, 6).map((id: string) => mediaUrl(id, 'lg')!).filter(Boolean);
