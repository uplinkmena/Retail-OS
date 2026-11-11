/**
 * «شكل نشاطك»: one decor per trade (docs/DESIGN.md). A decor is the whole room, not a colour: its own fonts, the shape of its
 * corners, a finish (elegant, bold, soft…), a background drawn from the trade's own things (hangers and shoes for a boutique,
 * barbells and stopwatches for a gym), a signature band, and a picture for the first screen and the login. The same keys and
 * templates are listed for the server in src/catalog/themes.ts (tests/decor.test.ts keeps the two in step).
 *
 * Each palette gives the few colours a designer chooses — the floor (ground), the cards (tile), the ink, the sidebar and the
 * drawings — and src/ui/decor/paint.ts works out the rest (lines, softer inks, hovers, shadows) so every decor reads at WCAG AA.
 */
export type DecorKey = 'boutique' | 'gym' | 'market' | 'roastery' | 'tech' | 'beauty' | 'barber' | 'diner' | 'sweets' | 'kids' | 'wedding'
  | 'laundry' | 'bakery' | 'oud' | 'garage' | 'library' | 'pets' | 'blueprint' | 'atelier' | 'press' | 'shop' | 'mall'
  | 'butcher' | 'materials' | 'timber' | 'optics' | 'florist' | 'tutor' | 'arcade' | 'stays' | 'pharmacy' | 'charge';
export type FontKey = 'plex' | 'almarai' | 'kufi' | 'lalezar' | 'messiri' | 'changa' | 'baloo' | 'markazi' | 'reem' | 'rakkas' | 'jbmono' | 'plexmono';
/** how the cards, headings and buttons are finished (web/src/ui/decor/decor.css) */
export type Finish = 'elegant' | 'bold' | 'soft' | 'fresh' | 'tech' | 'paper' | 'classic';
/** what lies under the drawings: a blueprint grid, ruled paper, diagonal stripes; confetti and bubbles join the drawings */
export type Layer = 'grid' | 'blueprint' | 'lines' | 'stripes' | 'confetti' | 'bubbles' | 'tiles' | 'grain' | 'chalk' | 'scan' | 'petals';
/** the signature band along the top of the sidebar, the till and the first screen's picture */
export type Band = 'pole' | 'hazard' | 'cmyk' | 'tape' | 'stripes' | 'gold' | 'awning' | 'brick' | 'wood' | 'chalk' | 'neon' | 'bloom' | 'cross' | 'signal';
export type Palette = {
  ground: string; tile: string; ink: string;
  side: string; sideInk: string;
  /** the drawings on the floor, and how strong (0..1) */
  motif: string; alpha: number;
  /** soft light pooled on the floor */
  wash: [string, string, string];
  /** brand as text = this % of the brand into the ink (default 78): a light brand on a light card needs less of itself */
  brandText?: number;
};
export type Decor = {
  key: DecorKey; ar: string; en: string; templates: string[];
  /** the side it is drawn for first; the other is there for the light/dark switch */
  mode: 'light' | 'dark';
  /** the store colour it starts with (the owner may change it): mid-tone, so it holds in light and dark */
  brand: string;
  font: FontKey; display: FontKey; title?: FontKey; mono?: FontKey;
  radius: [number, number, number];
  finish: Finish; layer?: Layer; band?: Band;
  motifs: string[];
  /** the picture: the big thing, then two smaller ones */
  hero: [string, string, string];
  light: Palette; dark: Palette;
};

export const DECOR_LIST: Decor[] = [
  { key: 'boutique', ar: 'بوتيك', en: 'Boutique', templates: ['FASHION', 'RENTAL'], mode: 'light', brand: '#B0174F',
    font: 'plex', display: 'messiri', radius: [4, 8, 14], finish: 'elegant', band: 'gold',
    motifs: ['hanger', 'dress', 'shirt', 'jacket', 'shoe', 'handbag', 'tie', 'sunglasses', 'tag', 'shopping-bag'], hero: ['hanger', 'handbag', 'dress'],
    light: { ground: '#F6F0EA', tile: '#FFFDFB', ink: '#1C1917', side: '#161211', sideInk: '#F3ECE6', motif: '#B0174F', alpha: 0.075, wash: ['#F7D3DF', '#EADBC3', '#FBEAEF'] },
    dark: { ground: '#120D0F', tile: '#1B1517', ink: '#F6EDF0', side: '#0D090A', sideInk: '#F3E9EC', motif: '#F0629A', alpha: 0.065, wash: ['#40162A', '#2E2416', '#2A1020'] } },
  { key: 'gym', ar: 'جيم', en: 'Gym', templates: ['SPORTS_CLUB'], mode: 'dark', brand: '#FF6A13',
    font: 'plex', display: 'changa', radius: [3, 5, 8], finish: 'bold', layer: 'stripes', band: 'stripes',
    motifs: ['barbell', 'weight', 'stopwatch', 'heartbeat', 'run', 'treadmill', 'trophy', 'medal', 'bike', 'stretching', 'shoe'], hero: ['barbell', 'stopwatch', 'trophy'],
    light: { ground: '#ECEEF1', tile: '#FFFFFF', ink: '#111317', side: '#15171B', sideInk: '#F1F2F4', motif: '#111317', alpha: 0.06, wash: ['#FFE0CC', '#E3E7ED', '#FFF1E6'], brandText: 50 },
    dark: { ground: '#0E0F12', tile: '#17191E', ink: '#F3F4F6', side: '#0A0B0D', sideInk: '#ECEDF0', motif: '#FF6A13', alpha: 0.075, wash: ['#3D1B08', '#23140C', '#10151F'] } },
  { key: 'market', ar: 'سوبر ماركت', en: 'Market', templates: ['SUPERMARKET', 'GROCERY'], mode: 'light', brand: '#15803D',
    font: 'almarai', display: 'almarai', radius: [6, 10, 16], finish: 'fresh',
    motifs: ['apple', 'carrot', 'lemon', 'milk', 'eggs', 'cheese', 'bread', 'basket', 'shopping-cart', 'cherry', 'fish'], hero: ['basket', 'apple', 'milk'],
    light: { ground: '#F1F7EE', tile: '#FFFFFF', ink: '#132012', side: '#0F3B23', sideInk: '#E8F6EC', motif: '#15803D', alpha: 0.075, wash: ['#D7F0D2', '#FFF1BD', '#E3F4F0'] },
    dark: { ground: '#0B120D', tile: '#121B14', ink: '#E9F4EB', side: '#070E09', sideInk: '#E2F0E5', motif: '#45C27A', alpha: 0.06, wash: ['#123A20', '#33300E', '#0D2A26'] } },
  { key: 'roastery', ar: 'محمصة', en: 'Roastery', templates: ['ROASTERY'], mode: 'light', brand: '#8B4513',
    font: 'plex', display: 'reem', radius: [6, 10, 14], finish: 'fresh',
    motifs: ['coffee', 'mug', 'cup', 'teapot', 'grain', 'scale', 'flame', 'leaf', 'paper-bag', 'package'], hero: ['coffee', 'scale', 'paper-bag'],
    light: { ground: '#F2EADF', tile: '#FFFBF5', ink: '#24170E', side: '#2A1A10', sideInk: '#F5ECE2', motif: '#8B4513', alpha: 0.08, wash: ['#E9D3B6', '#F2E1C2', '#EADCCB'] },
    dark: { ground: '#130D09', tile: '#1C140E', ink: '#F3E9DD', side: '#0C0805', sideInk: '#EFE4D7', motif: '#D08A4B', alpha: 0.065, wash: ['#3D2410', '#2C1D10', '#241810'] } },
  { key: 'tech', ar: 'موبايلات وتقنية', en: 'Tech', templates: ['ELECTRONICS', 'MOBILE_REPAIR', 'COMPUTER_SERVICE'], mode: 'light', brand: '#2563EB',
    font: 'plex', display: 'plex', mono: 'jbmono', radius: [8, 12, 16], finish: 'tech', layer: 'grid',
    motifs: ['device-mobile', 'device-laptop', 'cpu', 'headphones', 'battery-charging', 'plug-connected', 'device-watch', 'router', 'device-gamepad-2', 'tool'], hero: ['device-mobile', 'device-laptop', 'headphones'],
    light: { ground: '#EDF2F8', tile: '#FFFFFF', ink: '#0B1424', side: '#0B1424', sideInk: '#E6EDF7', motif: '#2563EB', alpha: 0.07, wash: ['#D6E5FF', '#D9F3F7', '#E9E4FF'] },
    dark: { ground: '#070B14', tile: '#0E1524', ink: '#E6EEFA', side: '#050810', sideInk: '#DEE7F5', motif: '#5B95FF', alpha: 0.07, wash: ['#0F2C63', '#06303A', '#1D1446'] } },
  { key: 'beauty', ar: 'بيوتي وسبا', en: 'Beauty', templates: ['SALON'], mode: 'light', brand: '#9D3D74',
    font: 'plex', display: 'messiri', radius: [10, 16, 24], finish: 'soft',
    motifs: ['sparkles', 'flower', 'spray', 'perfume', 'brush', 'leaf', 'droplets', 'scissors', 'diamond', 'comb'], hero: ['flower', 'spray', 'sparkles'],
    light: { ground: '#FBF0EF', tile: '#FFFFFF', ink: '#2B1B21', side: '#FFF7F6', sideInk: '#2B1B21', motif: '#9D3D74', alpha: 0.065, wash: ['#F7D2DB', '#D9EADC', '#F3E2F1'] },
    dark: { ground: '#150E12', tile: '#1F151B', ink: '#F8ECF2', side: '#100A0E', sideInk: '#F2E5EC', motif: '#E07BB1', alpha: 0.06, wash: ['#3D1631', '#17302A', '#2A1838'] } },
  { key: 'barber', ar: 'حلاق', en: 'Barber', templates: ['BARBER'], mode: 'light', brand: '#B3261E',
    font: 'almarai', display: 'almarai', title: 'rakkas', radius: [4, 6, 10], finish: 'classic', band: 'pole',
    motifs: ['scissors', 'razor', 'razor-electric', 'mustache', 'comb', 'armchair', 'brush', 'spray', 'droplet', 'sparkles'], hero: ['scissors', 'mustache', 'razor'],
    light: { ground: '#F3EEE4', tile: '#FFFDF8', ink: '#1A1F2B', side: '#1B2A41', sideInk: '#F1ECE2', motif: '#1B2A41', alpha: 0.075, wash: ['#EFE0C8', '#E1E7F0', '#F5E5E3'] },
    dark: { ground: '#0D1118', tile: '#151B26', ink: '#EEF1F6', side: '#0A0E14', sideInk: '#E8EBF1', motif: '#E5534B', alpha: 0.06, wash: ['#2D1416', '#14243D', '#1E1A12'] } },
  { key: 'diner', ar: 'مطعم وكافيه', en: 'Diner', templates: ['RESTAURANT'], mode: 'light', brand: '#C2410C',
    font: 'almarai', display: 'almarai', title: 'lalezar', radius: [8, 12, 18], finish: 'fresh',
    motifs: ['chef-hat', 'tools-kitchen-2', 'pizza', 'burger', 'soup', 'coffee', 'salad', 'meat', 'grill', 'cup'], hero: ['chef-hat', 'pizza', 'coffee'],
    light: { ground: '#FBF2E8', tile: '#FFFFFF', ink: '#241A14', side: '#2B1D16', sideInk: '#FBEFE3', motif: '#C2410C', alpha: 0.075, wash: ['#FFDDBE', '#FDE8D2', '#FBE3D9'] },
    dark: { ground: '#120D0A', tile: '#1C1511', ink: '#F8EEE6', side: '#0C0806', sideInk: '#F2E6DC', motif: '#FF7A3D', alpha: 0.065, wash: ['#3E1D0C', '#2E1B0F', '#2A140C'] } },
  { key: 'sweets', ar: 'حلواني', en: 'Sweets', templates: ['SWEETS'], mode: 'light', brand: '#C2255C',
    font: 'almarai', display: 'baloo', radius: [12, 18, 26], finish: 'soft', layer: 'confetti',
    motifs: ['cake', 'cupcake', 'cookie', 'candy', 'ice-cream', 'lollipop', 'cake-roll', 'cherry', 'gift', 'heart'], hero: ['cake', 'ice-cream', 'cupcake'],
    light: { ground: '#FFF2F5', tile: '#FFFFFF', ink: '#3A1E2A', side: '#FFE6ED', sideInk: '#3A1E2A', motif: '#C2255C', alpha: 0.075, wash: ['#FFD3E2', '#CFF3E8', '#FFE6C2'] },
    dark: { ground: '#160C11', tile: '#21131A', ink: '#FCEFF4', side: '#11090D', sideInk: '#F6E5ED', motif: '#FF6B9E', alpha: 0.065, wash: ['#41142B', '#0F332C', '#3A2410'] } },
  { key: 'kids', ar: 'حضانة', en: 'Nursery', templates: ['NURSERY'], mode: 'light', brand: '#FFB020',
    font: 'almarai', display: 'baloo', radius: [14, 20, 28], finish: 'soft', layer: 'confetti',
    motifs: ['baby-carriage', 'baby-bottle', 'horse-toy', 'lego', 'puzzle', 'balloon', 'mood-kid', 'abacus', 'star', 'sun', 'backpack'], hero: ['horse-toy', 'balloon', 'lego'],
    light: { ground: '#EFF6FF', tile: '#FFFFFF', ink: '#1E2A44', side: '#FFFFFF', sideInk: '#1E2A44', motif: '#3B82F6', alpha: 0.09, wash: ['#D6E8FF', '#FFEFC7', '#FFDCDA'], brandText: 36 },
    dark: { ground: '#0B1220', tile: '#121B2E', ink: '#EAF1FF', side: '#0A1020', sideInk: '#E3EBFA', motif: '#6AA8FF', alpha: 0.075, wash: ['#14305C', '#3A2F0C', '#3A1616'] } },
  { key: 'wedding', ar: 'قاعة أفراح', en: 'Hall', templates: ['EVENTS_HALL'], mode: 'light', brand: '#7A1E48',
    font: 'plex', display: 'messiri', radius: [6, 10, 16], finish: 'elegant', layer: 'confetti', band: 'gold',
    motifs: ['wedding-rings', 'confetti', 'cake', 'music', 'gift', 'sparkles', 'crown', 'flower', 'heart', 'candle'], hero: ['wedding-rings', 'cake', 'sparkles'],
    light: { ground: '#F8F2E8', tile: '#FFFDF8', ink: '#2A1A22', side: '#2A1220', sideInk: '#F7EEE9', motif: '#A07D3F', alpha: 0.11, wash: ['#F2E0BC', '#EED5E0', '#F8EBD9'] },
    dark: { ground: '#120A0F', tile: '#1B1017', ink: '#F7EDF2', side: '#0D070B', sideInk: '#F0E5EB', motif: '#D9A64E', alpha: 0.075, wash: ['#3E1A2D', '#33270F', '#24101C'] } },
  { key: 'laundry', ar: 'مغسلة', en: 'Laundry', templates: ['LAUNDRY'], mode: 'light', brand: '#0E7490',
    font: 'almarai', display: 'almarai', radius: [10, 14, 20], finish: 'soft', layer: 'bubbles',
    motifs: ['wash-machine', 'ironing-steam', 'hanger-2', 'shirt', 'droplets', 'sparkles', 'wash', 'sun', 'shirt-sport', 'wash-dry-hang'], hero: ['wash-machine', 'shirt', 'sparkles'],
    light: { ground: '#EDF7FA', tile: '#FFFFFF', ink: '#0F2A35', side: '#0B3B4A', sideInk: '#E6F6FA', motif: '#0E7490', alpha: 0.075, wash: ['#CDEFF7', '#E2EAFF', '#DDF6EF'] },
    dark: { ground: '#071318', tile: '#0D1D24', ink: '#E4F5FA', side: '#050E12', sideInk: '#DCEFF4', motif: '#2BC0DE', alpha: 0.065, wash: ['#0A3846', '#15224D', '#0B302A'] } },
  { key: 'bakery', ar: 'مخبز', en: 'Bakery', templates: ['BAKERY'], mode: 'light', brand: '#B45309',
    font: 'almarai', display: 'almarai', title: 'lalezar', radius: [8, 12, 18], finish: 'fresh',
    motifs: ['bread', 'baguette', 'wheat', 'grain', 'cookie', 'cake', 'flame', 'basket', 'egg', 'milk'], hero: ['bread', 'wheat', 'baguette'],
    light: { ground: '#F9F1E3', tile: '#FFFDF8', ink: '#2B1D0E', side: '#3A2412', sideInk: '#FAF0E1', motif: '#B45309', alpha: 0.08, wash: ['#F6DEAE', '#F2E5CF', '#FBE9C8'] },
    dark: { ground: '#130E08', tile: '#1D150C', ink: '#F7EBDA', side: '#0D0905', sideInk: '#F1E3CF', motif: '#E8A33D', alpha: 0.065, wash: ['#3D280E', '#2B1F10', '#33200A'] } },
  { key: 'oud', ar: 'عطور وعود', en: 'Perfumes', templates: ['PERFUMES'], mode: 'dark', brand: '#D4A944',
    font: 'plex', display: 'reem', radius: [4, 6, 10], finish: 'elegant', band: 'gold',
    motifs: ['perfume', 'spray', 'sparkles', 'diamond', 'crown', 'flower', 'droplet', 'leaf', 'gift', 'bottle'], hero: ['perfume', 'sparkles', 'flower'],
    light: { ground: '#F6F0E9', tile: '#FFFDF9', ink: '#22161E', side: '#241420', sideInk: '#F5ECE4', motif: '#8A6A2F', alpha: 0.09, wash: ['#EAD6E2', '#F1E1BF', '#F4E8EF'], brandText: 40 },
    dark: { ground: '#0F0A0E', tile: '#181116', ink: '#F6EEE6', side: '#0A0609', sideInk: '#F1E8DF', motif: '#D4A944', alpha: 0.075, wash: ['#3D1F35', '#3A2A10', '#1F1020'] } },
  { key: 'garage', ar: 'قطع غيار', en: 'Garage', templates: ['AUTO_PARTS'], mode: 'dark', brand: '#FACC15',
    font: 'plex', display: 'changa', radius: [2, 4, 6], finish: 'bold', band: 'hazard',
    motifs: ['car', 'engine', 'steering-wheel', 'wheel', 'tool', 'tools', 'car-suspension', 'battery-automotive', 'gas-station', 'settings', 'nut'], hero: ['car', 'engine', 'tool'],
    light: { ground: '#ECEDEF', tile: '#FFFFFF', ink: '#15171A', side: '#1A1C20', sideInk: '#F1F2F4', motif: '#15171A', alpha: 0.06, wash: ['#FFF2B8', '#E1E4E9', '#F5F1E0'], brandText: 34 },
    dark: { ground: '#101113', tile: '#18191C', ink: '#F1F2F4', side: '#0B0C0D', sideInk: '#E7E8EB', motif: '#FACC15', alpha: 0.06, wash: ['#2F2A08', '#1A1D22', '#24180A'] } },
  { key: 'library', ar: 'مكتبة', en: 'Library', templates: ['BOOKSHOP'], mode: 'light', brand: '#1E3A8A',
    font: 'plex', display: 'markazi', radius: [4, 8, 12], finish: 'paper', layer: 'lines',
    motifs: ['book', 'books', 'pencil', 'ballpen', 'notebook', 'backpack', 'ruler', 'abacus', 'bookmark', 'eraser', 'school'], hero: ['books', 'pencil', 'backpack'],
    light: { ground: '#F4EFE5', tile: '#FFFDF7', ink: '#1B2236', side: '#1B2236', sideInk: '#F3EEE4', motif: '#1E3A8A', alpha: 0.07, wash: ['#E9DDC5', '#E1E6F2', '#F2E3DA'] },
    dark: { ground: '#0D1019', tile: '#151A27', ink: '#EEF0F6', side: '#090C14', sideInk: '#E5E8F1', motif: '#8AA4FF', alpha: 0.065, wash: ['#1B264D', '#2D2717', '#1A1430'] } },
  { key: 'pets', ar: 'بيطري وبيت شوب', en: 'Pets', templates: ['VET_PETS'], mode: 'light', brand: '#0F766E',
    font: 'almarai', display: 'baloo', radius: [12, 18, 24], finish: 'soft',
    motifs: ['paw', 'dog', 'cat', 'bone', 'fish', 'dog-bowl', 'stethoscope', 'vaccine', 'heart', 'first-aid-kit'], hero: ['dog', 'cat', 'bone'],
    light: { ground: '#F1F8F5', tile: '#FFFFFF', ink: '#15302B', side: '#FFFFFF', sideInk: '#15302B', motif: '#0F766E', alpha: 0.075, wash: ['#D1EFE6', '#FFE6C9', '#E2EEF9'] },
    dark: { ground: '#0A1412', tile: '#11201D', ink: '#E6F4F0', side: '#08100E', sideInk: '#DEF0EA', motif: '#2DD4BF', alpha: 0.065, wash: ['#0D3832', '#3B250F', '#10223A'] } },
  { key: 'blueprint', ar: 'ورشة', en: 'Workshop', templates: ['WORKSHOP'], mode: 'light', brand: '#EA580C',
    font: 'plex', display: 'kufi', mono: 'jbmono', radius: [2, 4, 8], finish: 'paper', layer: 'blueprint', band: 'tape',
    motifs: ['ruler-measure', 'hammer', 'tools', 'pencil-ruler', 'nut', 'settings', 'hammer-drill', 'ruler-3', 'tool', 'box'], hero: ['tools', 'ruler-measure', 'hammer'],
    light: { ground: '#EDF2F8', tile: '#FFFFFF', ink: '#0E1F33', side: '#0F2747', sideInk: '#E6EEF8', motif: '#0F2747', alpha: 0.075, wash: ['#D9E5F4', '#FFE5D2', '#E3ECF7'], brandText: 50 },
    dark: { ground: '#081628', tile: '#0E2038', ink: '#E8F0FA', side: '#06101D', sideInk: '#DEE8F5', motif: '#7FB2E5', alpha: 0.08, wash: ['#0E2E58', '#2E1C0C', '#0A2240'] } },
  { key: 'atelier', ar: 'ترزي', en: 'Atelier', templates: ['TAILOR'], mode: 'light', brand: '#7F1D1D',
    font: 'plex', display: 'markazi', radius: [4, 8, 12], finish: 'paper', band: 'tape',
    motifs: ['needle-thread', 'needle', 'scissors', 'ruler-measure-2', 'shirt', 'tie', 'hanger', 'jacket', 'ruler', 'dress'], hero: ['needle-thread', 'scissors', 'ruler-measure-2'],
    light: { ground: '#F2EDE2', tile: '#FFFDF8', ink: '#22201C', side: '#22201C', sideInk: '#F3EEE4', motif: '#7F1D1D', alpha: 0.07, wash: ['#ECE0C7', '#F5E6A6', '#EFE3DE'] },
    dark: { ground: '#12100D', tile: '#1B1814', ink: '#F3EEE6', side: '#0C0A08', sideInk: '#ECE5DA', motif: '#E8C547', alpha: 0.06, wash: ['#3D1D19', '#312C10', '#221A14'] } },
  { key: 'press', ar: 'مطبعة', en: 'Print shop', templates: ['PRINT_SHOP'], mode: 'light', brand: '#D6006F',
    font: 'plex', display: 'kufi', radius: [2, 4, 8], finish: 'bold', band: 'cmyk',
    motifs: ['printer', 'palette', 'color-swatch', 'brush', 'paint', 'file-text', 'typography', 'color-picker', 'ruler-2', 'file-certificate'], hero: ['printer', 'color-swatch', 'palette'],
    light: { ground: '#F3F4F6', tile: '#FFFFFF', ink: '#111111', side: '#111111', sideInk: '#F4F4F4', motif: '#0091D0', alpha: 0.08, wash: ['#D3EEFB', '#FBDDEC', '#FFF5BF'] },
    dark: { ground: '#0B0B0D', tile: '#141417', ink: '#F2F2F4', side: '#070708', sideInk: '#EBEBED', motif: '#29B6F6', alpha: 0.07, wash: ['#062C3F', '#3F0628', '#393409'] } },
  // 2026-11-08: eight more trades. Butcher on white wall tiles under a red-and-white awning; building materials in concrete and
  // safety yellow with a brick band; timber on wood grain; optics clean and clinical; a florist among petals; a tutoring centre on a
  // chalkboard; a gaming lounge in neon on scan lines; furnished stays in navy and brass.
  { key: 'butcher', ar: 'جزارة', en: 'Butcher', templates: ['BUTCHER'], mode: 'light', brand: '#C8102E',
    font: 'almarai', display: 'almarai', title: 'lalezar', radius: [4, 8, 12], finish: 'classic', layer: 'tiles', band: 'awning',
    motifs: ['meat', 'fish', 'fish-bone', 'egg', 'scale', 'grill', 'flame', 'salt', 'lemon-2', 'truck-delivery'], hero: ['meat', 'fish', 'scale'],
    light: { ground: '#F3F4F2', tile: '#FFFFFF', ink: '#1C1516', side: '#2A1316', sideInk: '#F7ECEC', motif: '#C8102E', alpha: 0.07, wash: ['#F9D6DA', '#E5EFE8', '#FBE5D6'] },
    dark: { ground: '#120C0D', tile: '#1C1416', ink: '#F6ECEC', side: '#0C0809', sideInk: '#F0E4E4', motif: '#F2606B', alpha: 0.065, wash: ['#4A1419', '#14302A', '#3A220F'] } },
  { key: 'materials', ar: 'مواد بناء', en: 'Building materials', templates: ['BUILDING_MATERIALS'], mode: 'light', brand: '#E3A008',
    font: 'plex', display: 'changa', radius: [2, 4, 6], finish: 'bold', layer: 'grid', band: 'brick',
    motifs: ['wall', 'building-warehouse', 'paint', 'ruler-measure', 'bolt', 'plug', 'droplet', 'hammer', 'shovel', 'ladder', 'truck-delivery'], hero: ['wall', 'hammer', 'bolt'],
    light: { ground: '#ECEDEA', tile: '#FFFFFF', ink: '#1B1E21', side: '#262A2E', sideInk: '#F1F2F0', motif: '#3A4147', alpha: 0.065, wash: ['#FFEFB3', '#E1E4E7', '#F1E3D2'], brandText: 34 },
    dark: { ground: '#101214', tile: '#191C1F', ink: '#F0F1EF', side: '#0B0C0E', sideInk: '#E6E8E5', motif: '#F2BE2E', alpha: 0.06, wash: ['#3A2D07', '#1B2026', '#2E1E10'] } },
  { key: 'timber', ar: 'أخشاب', en: 'Timber', templates: ['TIMBER'], mode: 'light', brand: '#4D6B2A',
    font: 'plex', display: 'reem', radius: [4, 6, 10], finish: 'paper', layer: 'grain', band: 'wood',
    motifs: ['trees', 'tree', 'axe', 'ruler-3', 'ruler-measure', 'hammer', 'truck-delivery', 'box', 'nut', 'tools'], hero: ['trees', 'axe', 'ruler-3'],
    light: { ground: '#F3EBDD', tile: '#FFFCF6', ink: '#231A12', side: '#2B2117', sideInk: '#F5ECDF', motif: '#8A5A2B', alpha: 0.08, wash: ['#E8D3B0', '#DCE6CC', '#EFDDC6'] },
    dark: { ground: '#130F0A', tile: '#1D1710', ink: '#F4EADC', side: '#0D0A06', sideInk: '#EEE3D3', motif: '#C9915A', alpha: 0.065, wash: ['#3D2A12', '#1D2C14', '#2E1E0E'] } },
  { key: 'optics', ar: 'نظارات', en: 'Optics', templates: ['OPTICS'], mode: 'light', brand: '#0369A1',
    font: 'plex', display: 'plex', radius: [8, 12, 18], finish: 'elegant',
    motifs: ['eyeglass', 'eyeglass-2', 'eye', 'zoom-in', 'sun', 'sparkles', 'certificate', 'calendar', 'droplet', 'box'], hero: ['eyeglass-2', 'eye', 'sparkles'],
    light: { ground: '#F2F5F8', tile: '#FFFFFF', ink: '#0F1A24', side: '#FFFFFF', sideInk: '#0F1A24', motif: '#0369A1', alpha: 0.06, wash: ['#D5E9F7', '#E7ECF5', '#DFF3EF'] },
    dark: { ground: '#081019', tile: '#0F1A26', ink: '#E7F0F8', side: '#060C14', sideInk: '#DEE8F2', motif: '#38A9E8', alpha: 0.06, wash: ['#0A2E4A', '#141C33', '#0A2A26'] } },
  { key: 'florist', ar: 'ورد وهدايا', en: 'Florist', templates: ['FLORIST'], mode: 'light', brand: '#A21CAF',
    font: 'plex', display: 'messiri', radius: [10, 16, 24], finish: 'soft', layer: 'petals', band: 'bloom',
    motifs: ['flower', 'plant', 'gift', 'heart', 'cards', 'leaf', 'sparkles', 'truck-delivery', 'balloon', 'calendar'], hero: ['flower', 'gift', 'heart'],
    light: { ground: '#FBF3F8', tile: '#FFFFFF', ink: '#2A1730', side: '#2A1730', sideInk: '#F8ECF5', motif: '#A21CAF', alpha: 0.07, wash: ['#F6D3EC', '#D7EFD8', '#FCE4D6'] },
    dark: { ground: '#140C16', tile: '#1E1321', ink: '#F8EDF6', side: '#0E0810', sideInk: '#F2E4F0', motif: '#E06CEB', alpha: 0.065, wash: ['#43123F', '#123423', '#3A1E14'] } },
  { key: 'tutor', ar: 'سنتر دروس', en: 'Tutoring', templates: ['TUTORING'], mode: 'dark', brand: '#F4C430',
    font: 'almarai', display: 'almarai', title: 'rakkas', radius: [4, 8, 12], finish: 'paper', layer: 'chalk', band: 'chalk',
    motifs: ['school', 'book', 'pencil', 'math', 'abacus', 'chalkboard', 'certificate', 'clock', 'ruler-2', 'bulb'], hero: ['school', 'chalkboard', 'pencil'],
    light: { ground: '#EEF3EE', tile: '#FFFFFF', ink: '#14231C', side: '#1E3A2E', sideInk: '#EAF3EC', motif: '#1E3A2E', alpha: 0.07, wash: ['#D3E8D8', '#FFF0B8', '#E3EEF0'], brandText: 36 },
    dark: { ground: '#13261E', tile: '#1A3127', ink: '#F1F5EE', side: '#0D1B15', sideInk: '#E9EFE6', motif: '#F4F1E6', alpha: 0.075, wash: ['#1F3D30', '#3B3412', '#173029'] } },
  { key: 'arcade', ar: 'بلايستيشن', en: 'Gaming', templates: ['GAMING'], mode: 'dark', brand: '#7C3AED',
    font: 'plex', display: 'changa', mono: 'jbmono', radius: [6, 10, 14], finish: 'tech', layer: 'scan', band: 'neon',
    motifs: ['device-gamepad-2', 'device-gamepad-3', 'trophy', 'clock', 'headphones', 'device-tv', 'bolt', 'star', 'cup', 'ghost-2'], hero: ['device-gamepad-2', 'trophy', 'headphones'],
    light: { ground: '#F1F0F8', tile: '#FFFFFF', ink: '#15132A', side: '#15132A', sideInk: '#EEEDF8', motif: '#7C3AED', alpha: 0.065, wash: ['#E2D9FF', '#D3F4FA', '#FFDCE6'] },
    dark: { ground: '#0F0F23', tile: '#1A1932', ink: '#ECEBFA', side: '#09091A', sideInk: '#E4E3F5', motif: '#A78BFA', alpha: 0.07, wash: ['#2A1660', '#06343F', '#3F0F25'] } },
  { key: 'stays', ar: 'شقق وفندق', en: 'Stays', templates: ['STAYS'], mode: 'light', brand: '#A16207',
    font: 'plex', display: 'markazi', radius: [6, 10, 16], finish: 'elegant', band: 'gold',
    motifs: ['bed', 'key', 'bell-ringing', 'luggage', 'sofa', 'bath', 'wifi', 'home', 'coffee', 'calendar'], hero: ['bed', 'key', 'luggage'],
    light: { ground: '#F5F2EC', tile: '#FFFDF9', ink: '#16202E', side: '#13294B', sideInk: '#F2EEE6', motif: '#13294B', alpha: 0.07, wash: ['#EFE1C2', '#DCE4EF', '#F3E8DC'], brandText: 60 },
    dark: { ground: '#0B111C', tile: '#121A28', ink: '#EEF1F6', side: '#070C14', sideInk: '#E6EAF1', motif: '#D6A64A', alpha: 0.07, wash: ['#3A2C0E', '#13254A', '#241A12'] } },
  // 2026-11-09: a pharmacy, clean and clinical in deep green with a band of medical tape; a top-up and wallets shop at night in
  // charge-lime, on a fine grid, with signal bars along the top.
  { key: 'pharmacy', ar: 'صيدلية', en: 'Pharmacy', templates: ['PHARMACY'], mode: 'light', brand: '#047857',
    font: 'plex', display: 'almarai', radius: [8, 12, 18], finish: 'fresh', band: 'cross',
    motifs: ['pill', 'vaccine', 'first-aid-kit', 'stethoscope', 'thermometer', 'medicine-syrup', 'heartbeat', 'droplet', 'bandage', 'baby-bottle'], hero: ['first-aid-kit', 'pill', 'stethoscope'],
    light: { ground: '#F1F7F5', tile: '#FFFFFF', ink: '#0E1F1A', side: '#063B2E', sideInk: '#E6F4EF', motif: '#047857', alpha: 0.065, wash: ['#CFEDE2', '#E3EEF8', '#FDF0D5'] },
    dark: { ground: '#08120F', tile: '#0F1C18', ink: '#E6F3EE', side: '#050C0A', sideInk: '#DDEDE7', motif: '#34D399', alpha: 0.06, wash: ['#0B3A2C', '#10233A', '#33270B'] } },
  { key: 'charge', ar: 'شحن ومحافظ', en: 'Top-up & wallets', templates: ['MOBILE_WALLETS'], mode: 'dark', brand: '#84CC16',
    font: 'plex', display: 'changa', mono: 'jbmono', radius: [6, 10, 14], finish: 'tech', layer: 'grid', band: 'signal',
    motifs: ['device-mobile', 'wallet', 'cash', 'credit-card', 'antenna-bars-5', 'battery-charging', 'arrows-exchange', 'receipt', 'qrcode', 'coins'], hero: ['device-mobile-dollar', 'wallet', 'coins'],
    light: { ground: '#F2F5EE', tile: '#FFFFFF', ink: '#121A0E', side: '#141C12', sideInk: '#EEF4E8', motif: '#3F6212', alpha: 0.065, wash: ['#E4F5C8', '#D6F1F5', '#FFF1C2'], brandText: 40 },
    dark: { ground: '#0C110D', tile: '#141B15', ink: '#EEF5EA', side: '#080C09', sideInk: '#E5EEE1', motif: '#A3E635', alpha: 0.065, wash: ['#24390D', '#0B2E33', '#3A300B'] } },
  { key: 'shop', ar: 'محل', en: 'Shop', templates: ['GENERAL_RETAIL', 'CUSTOM'], mode: 'light', brand: '#4F46E5',
    font: 'almarai', display: 'almarai', radius: [8, 12, 18], finish: 'fresh',
    motifs: ['shopping-bag', 'tag', 'gift', 'package', 'basket', 'receipt', 'cash', 'building-store', 'star', 'discount'], hero: ['building-store', 'shopping-bag', 'tag'],
    light: { ground: '#F2F3FA', tile: '#FFFFFF', ink: '#151832', side: '#151832', sideInk: '#ECEEF8', motif: '#4F46E5', alpha: 0.07, wash: ['#DDE0FF', '#FFEFC4', '#E6F3FF'] },
    dark: { ground: '#0B0C17', tile: '#131525', ink: '#ECEEFA', side: '#080912', sideInk: '#E3E5F4', motif: '#8B85FF', alpha: 0.065, wash: ['#201D58', '#3A300C', '#0E2440'] } },
  { key: 'mall', ar: 'مول وسلسلة', en: 'Mall', templates: ['ENTERPRISE_RETAIL'], mode: 'light', brand: '#1F4E8C',
    font: 'plex', display: 'plex', mono: 'plexmono', radius: [6, 10, 14], finish: 'tech',
    motifs: ['buildings', 'building-skyscraper', 'building-store', 'building-warehouse', 'truck-delivery', 'packages', 'shopping-cart', 'device-desktop-analytics', 'cash-register', 'receipt'], hero: ['buildings', 'shopping-cart', 'truck-delivery'],
    light: { ground: '#F1F3F7', tile: '#FFFFFF', ink: '#0F172A', side: '#0F172A', sideInk: '#E8EDF5', motif: '#1F4E8C', alpha: 0.065, wash: ['#D9E4F2', '#E5F0EC', '#ECE8F6'] },
    dark: { ground: '#090D16', tile: '#101624', ink: '#E8EDF6', side: '#070A11', sideInk: '#DEE5F0', motif: '#5B9BEA', alpha: 0.065, wash: ['#14294D', '#0E2B2B', '#1C1838'] } },
];

export const DECORS: Record<DecorKey, Decor> = Object.fromEntries(DECOR_LIST.map((d) => [d.key, d])) as Record<DecorKey, Decor>;
export const DECOR_KEYS = DECOR_LIST.map((d) => d.key);
export const isDecor = (k: unknown): k is DecorKey => typeof k === 'string' && k in DECORS;
/** The decor a store shows: the one it chose, else its business's own, else the plain shop (the server's decorFor, the same rule). */
export function decorFor(template: string | null | undefined, chosen?: string | null): DecorKey {
  if (isDecor(chosen)) return chosen;
  return DECOR_LIST.find((d) => d.templates.includes(String(template || '')))?.key || 'shop';
}
