/**
 * Shrinks big photos in the browser before upload (phone cameras easily produce 4000px / 6 MB files).
 * The server re-encodes everything anyway; this only saves time and mobile data. GIFs and small files pass through.
 */
export async function prepareImage(file: File, maxSide = 2000, maxBytes = 1.5 * 1024 * 1024): Promise<Blob> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
  let bmp: ImageBitmap;
  try { bmp = await createImageBitmap(file); } catch { return file; }
  const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  if (scale === 1 && file.size <= maxBytes) { bmp.close?.(); return file; }
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale);
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close?.();
  const out = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.9));
  return out && out.size < file.size ? out : file;
}
