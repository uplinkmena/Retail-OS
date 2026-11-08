/** A decor's goods pictures (web/src/ui/decor/art/<decor>.ts, made by web/scripts/decor-art.py). */
export type ArtSet = {
  /** each picture's inner SVG on a 32x32 canvas, its own ids already made unique */
  items: Record<string, string>;
  /** the goods spread on the floor behind the work */
  floor: string[];
  /** the picture of the login and the first screen: the big one, two beside it, and small goods spilled in front */
  hero: { main: string; two: string; three: string; scatter: string[] };
};
