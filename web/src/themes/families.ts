/**
 * The families Endless draws from: hand-tuned ranges, so chance picks within
 * good taste. Lightness 0 to 1, chroma 0 to about 0.3, hue in OKLCH degrees
 * (25 red, 60 orange, 90 yellow, 150 green, 195 cyan, 260 blue, 300 violet, 350 pink).
 *
 * Any change here changes what existing seeds look like (docs/themes.md).
 */
import type { BubbleStyle, Corners, FontId, Motion, SurfaceStyle, TextureId, ThemeSpec } from './spec';

export type Range = readonly [number, number];
export interface Tone { l: Range; c: Range }
/** One colour plan: the accent and what goes with it. Hues of the page, second accent and spark are turns from the accent unless `at` is given. */
export interface Plan {
  hue: Range;
  page?: { turn?: Range; at?: Range };
  second: { turn?: Range; at?: Range } & Partial<Tone>;
  spark: { turn?: Range; at?: Range } & Partial<Tone>;
}
export interface Family {
  id: string;
  /** What it is, in a word or two: starts the description. */
  label: string;
  mode: ThemeSpec['mode'];
  /** How often it comes up. */
  weight: number;
  tags: readonly ('neon' | 'retro')[];
  page: Tone;
  /** Lightness of cards above the page, and their chroma as a share of the page's. */
  card: { lift: Range; share: number };
  text: Tone;
  accent: Tone;
  second: Tone;
  spark: Tone;
  plans: readonly Plan[];
  /** Texture with its strengths. An entry may repeat: it comes up more often. */
  textures: readonly (readonly [TextureId, 0 | 1 | 2 | 3, 0 | 1 | 2 | 3])[];
  corners: readonly Corners[];
  fonts: readonly FontId[];
  surfaces: readonly SurfaceStyle[];
  bubbles: readonly BubbleStyle[];
  motions: readonly Motion[];
  /** Every word belongs to one family only, or names repeat too soon. */
  words: readonly [readonly string[], readonly string[]];
  /** False: no living background, its colours turn to mud there. */
  scenes?: false;
  /** Colour words (WORD_HUES) are about the page here, not about the accent. */
  named?: 'page';
}

export const FAMILIES: readonly Family[] = [
  {
    id: 'neon', label: 'Neon', mode: 'dark', weight: 1.3, tags: ['neon'],
    page: { l: [0.12, 0.175], c: [0.045, 0.085] }, card: { lift: [0.045, 0.07], share: 1.15 }, text: { l: [0.95, 0.98], c: [0.01, 0.025] },
    accent: { l: [0.66, 0.76], c: [0.21, 0.28] }, second: { l: [0.62, 0.8], c: [0.16, 0.25] }, spark: { l: [0.82, 0.92], c: [0.13, 0.19] },
    plans: [
      { hue: [335, 358], page: { at: [285, 312] }, second: { at: [285, 300] }, spark: { at: [190, 205] } },
      { hue: [335, 355], page: { at: [262, 285] }, second: { at: [195, 215] }, spark: { at: [95, 108] } },
      { hue: [188, 205], page: { at: [255, 285] }, second: { at: [300, 340] }, spark: { at: [340, 355] } },
      { hue: [292, 308], page: { at: [270, 295] }, second: { at: [205, 235] }, spark: { at: [160, 175] } },
      { hue: [140, 152], page: { at: [265, 300] }, second: { at: [190, 205] }, spark: { at: [335, 350] } },
      { hue: [14, 26], page: { at: [318, 345] }, second: { at: [345, 358] }, spark: { at: [85, 98] } },
      { hue: [155, 170], page: { at: [195, 220] }, second: { at: [210, 235] }, spark: { at: [320, 340] } },
    ],
    textures: [['waves', 2, 3], ['grid', 2, 3], ['scanlines', 2, 3], ['stars', 2, 3], ['aurora', 3, 3]],
    corners: ['soft', 'soft', 'round', 'sharp'], fonts: ['grotesk', 'grotesk', 'mono', 'system'],
    surfaces: ['raised', 'outlined'], bubbles: ['filled', 'filled', 'outlined'], motions: ['pulse', 'pulse', 'drift'],
    words: [['Electric', 'Laser', 'Voltage', 'Turbo', 'Hyper', 'Ultra', 'Afterhours', 'Chrome', 'Vapor', 'Nitro', 'Plasma', 'Blacklight'],
      ['Arcade', 'Boulevard', 'Signal', 'Avenue', 'Motel', 'Circuit', 'Drive', 'Skyline', 'Club', 'Horizon', 'Runner', 'District']],
  },
  {
    id: 'earthy', label: 'Earthy', mode: 'dark', weight: 1, tags: [], named: 'page', scenes: false,
    page: { l: [0.19, 0.27], c: [0.028, 0.05] }, card: { lift: [0.045, 0.06], share: 1.1 }, text: { l: [0.93, 0.96], c: [0.015, 0.035] },
    accent: { l: [0.74, 0.82], c: [0.125, 0.16] }, second: { l: [0.72, 0.82], c: [0.1, 0.14] }, spark: { l: [0.7, 0.8], c: [0.1, 0.15] },
    plans: [
      { hue: [42, 60], page: { at: [40, 62] }, second: { at: [24, 36] }, spark: { at: [82, 92] } },
      { hue: [80, 90], page: { at: [150, 168] }, second: { at: [152, 168] }, spark: { at: [38, 48] } },
      { hue: [140, 154], page: { at: [155, 176] }, second: { at: [172, 190] }, spark: { at: [80, 92] } },
      { hue: [30, 42], page: { at: [22, 38] }, second: { at: [66, 78] }, spark: { at: [82, 92] } },
      { hue: [208, 228], page: { at: [38, 58] }, second: { at: [48, 62] }, spark: { at: [82, 92] } },
    ],
    textures: [['contours', 2, 3], ['contours', 3, 3], ['waves', 2, 3]],
    corners: ['soft', 'soft', 'round'], fonts: ['humanist', 'serif', 'humanist'],
    surfaces: ['inset', 'raised', 'flat'], bubbles: ['bar', 'filled', 'outlined'], motions: ['still', 'still', 'drift'],
    words: [['Canyon', 'Moss', 'Cedar', 'Clay', 'Saffron', 'Umber', 'Ember', 'Fern', 'Juniper', 'Ochre', 'Mesa', 'Harvest'],
      ['Trail', 'Ridge', 'Field', 'Basin', 'Lodge', 'Orchard', 'Terrace', 'Path', 'Hollow', 'Grove', 'Market', 'Camp']],
  },
  {
    id: 'pastel', label: 'Pastel', mode: 'light', weight: 0.9, tags: [],
    page: { l: [0.955, 0.975], c: [0.018, 0.032] }, card: { lift: [0.02, 0.035], share: 0.25 }, text: { l: [0.26, 0.32], c: [0.03, 0.05] },
    accent: { l: [0.54, 0.62], c: [0.14, 0.18] }, second: { l: [0.56, 0.66], c: [0.11, 0.16] }, spark: { l: [0.68, 0.78], c: [0.12, 0.15] },
    plans: [
      { hue: [292, 306], page: { turn: [-12, 12] }, second: { at: [345, 358] }, spark: { at: [55, 75] } },
      { hue: [348, 362], page: { turn: [-15, 15] }, second: { at: [292, 306] }, spark: { at: [55, 75] } },
      { hue: [255, 270], page: { turn: [-20, 15] }, second: { at: [300, 315] }, spark: { at: [350, 360] } },
      { hue: [178, 195], page: { turn: [-15, 15] }, second: { at: [235, 255] }, spark: { at: [30, 45] } },
      { hue: [32, 42], page: { at: [45, 75] }, second: { at: [350, 362] }, spark: { at: [75, 90] } },
    ],
    textures: [['none', 0, 0], ['waves', 1, 2], ['halftone', 1, 2], ['aurora', 2, 3]],
    corners: ['round', 'round', 'soft'], fonts: ['rounded', 'rounded', 'humanist'],
    surfaces: ['raised', 'flat'], bubbles: ['filled', 'filled', 'outlined'], motions: ['still', 'drift'],
    words: [['Lilac', 'Peach', 'Cloud', 'Petal', 'Mint', 'Sherbet', 'Powder', 'Blossom', 'Vanilla', 'Seashell', 'Lavender', 'Morning'],
      ['Milk', 'Drift', 'Garden', 'Letter', 'Whisper', 'Linen', 'Sky', 'Ribbon', 'Haze', 'Picnic', 'Lullaby', 'Cotton']],
  },
  {
    id: 'mono', label: 'One accent', mode: 'dark', weight: 0.9, tags: [],
    page: { l: [0.08, 0.25], c: [0, 0.006] }, card: { lift: [0.045, 0.06], share: 1 }, text: { l: [0.95, 0.98], c: [0, 0.006] },
    accent: { l: [0.66, 0.8], c: [0.17, 0.23] }, second: { l: [0.78, 0.88], c: [0, 0.008] }, spark: { l: [0.9, 0.97], c: [0, 0.01] },
    plans: [
      { hue: [28, 45], second: {}, spark: {} }, { hue: [335, 355], second: {}, spark: {} }, { hue: [190, 230], second: {}, spark: {} },
      { hue: [142, 156], second: {}, spark: {} }, { hue: [275, 300], second: {}, spark: {} }, { hue: [55, 70], second: {}, spark: {} },
    ],
    textures: [['halftone', 2, 3], ['grid', 2, 3], ['none', 0, 0], ['contours', 2, 3]],
    corners: ['sharp', 'soft', 'sharp'], fonts: ['grotesk', 'serif', 'system'],
    surfaces: ['flat', 'outlined', 'raised'], bubbles: ['bar', 'filled', 'outlined'], motions: ['still'],
    words: [['Single', 'Silent', 'Carbon', 'Shutter', 'Lone', 'Graphic', 'Stark', 'Razor', 'Obsidian', 'Plain', 'Hidden', 'Final'],
      ['Spark', 'Pulse', 'Frame', 'Note', 'Line', 'Match', 'Cue', 'Flare', 'Edge', 'Poster', 'Mark', 'Act']],
  },
  {
    id: 'print', label: 'Retro print', mode: 'light', weight: 0.9, tags: ['retro'],
    page: { l: [0.95, 0.968], c: [0.022, 0.036] }, card: { lift: [0.018, 0.028], share: 0.5 }, text: { l: [0.24, 0.3], c: [0.015, 0.035] },
    accent: { l: [0.5, 0.58], c: [0.15, 0.2] }, second: { l: [0.45, 0.56], c: [0.09, 0.14] }, spark: { l: [0.7, 0.78], c: [0.13, 0.16] },
    plans: [
      { hue: [32, 42], page: { at: [72, 90] }, second: { at: [195, 225] }, spark: { at: [78, 90] } },
      { hue: [255, 268], page: { at: [72, 88] }, second: { at: [30, 40], c: [0.15, 0.19] }, spark: { at: [78, 90] } },
      { hue: [352, 366], page: { at: [75, 92] }, second: { at: [255, 268], c: [0.12, 0.16] }, spark: { at: [75, 88] } },
      { hue: [172, 192], page: { at: [72, 90] }, second: { at: [35, 45], c: [0.14, 0.18] }, spark: { at: [75, 88] } },
    ],
    textures: [['halftone', 2, 3], ['halftone', 3, 3], ['grain', 1, 1], ['grid', 2, 3]],
    corners: ['sharp', 'soft'], fonts: ['serif', 'grotesk', 'mono'],
    surfaces: ['flat', 'outlined'], bubbles: ['bar', 'filled', 'outlined'], motions: ['still'],
    words: [['Riso', 'Matinee', 'Almanac', 'Postcard', 'Gazette', 'Letterpress', 'Overprint', 'Ticket', 'Sunday', 'Corner', 'Summer', 'Weekend'],
      ['Press', 'Edition', 'Broadsheet', 'Stamp', 'Column', 'Matchbook', 'Program', 'Cover', 'Supplement', 'Issue', 'Label', 'Reader']],
  },
  {
    id: 'terminal', label: 'Terminal', mode: 'dark', weight: 0.8, tags: ['retro'],
    page: { l: [0.1, 0.15], c: [0.028, 0.048] }, card: { lift: [0.04, 0.055], share: 1.1 }, text: { l: [0.9, 0.95], c: [0.03, 0.05] },
    accent: { l: [0.78, 0.86], c: [0.14, 0.2] }, second: { l: [0.78, 0.88], c: [0.1, 0.16] }, spark: { l: [0.9, 0.95], c: [0.07, 0.12] },
    plans: [
      { hue: [70, 82], page: { turn: [-12, 8] }, second: { turn: [-22, -12] }, spark: { turn: [12, 22] } },
      { hue: [142, 156], page: { turn: [-6, 12] }, second: { turn: [-32, -18] }, spark: { turn: [-45, -35] } },
      { hue: [190, 208], page: { turn: [5, 30] }, second: { turn: [-35, -22] }, spark: { at: [95, 108] } },
      { hue: [235, 250], page: { turn: [0, 15] }, second: { turn: [-45, -30] }, spark: { at: [85, 95] } },
      { hue: [328, 345], page: { turn: [-25, -10] }, second: { turn: [-50, -35] }, spark: { at: [195, 205] } },
    ],
    textures: [['scanlines', 2, 3], ['scanlines', 3, 3], ['grid', 2, 3]],
    corners: ['sharp'], fonts: ['mono'],
    surfaces: ['outlined', 'outlined', 'flat'], bubbles: ['outlined', 'outlined', 'bar'], motions: ['still', 'pulse'],
    words: [['Amber', 'Cathode', 'Mainframe', 'Serial', 'Kernel', 'Boot', 'Uplink', 'Vector', 'Console', 'Root', 'Teletype', 'Analog'],
      ['Shell', 'Prompt', 'Relay', 'Tape', 'Monitor', 'Loop', 'Packet', 'Cursor', 'Bay', 'Socket', 'Log', 'Daemon']],
  },
  {
    id: 'jewel', label: 'Jewel', mode: 'dark', weight: 1, tags: [],
    page: { l: [0.18, 0.27], c: [0.06, 0.1] }, card: { lift: [0.045, 0.06], share: 1.1 }, text: { l: [0.94, 0.97], c: [0.012, 0.03] },
    accent: { l: [0.78, 0.85], c: [0.11, 0.14] }, second: { l: [0.68, 0.78], c: [0.11, 0.16] }, spark: { l: [0.86, 0.92], c: [0.05, 0.09] },
    plans: [
      { hue: [80, 92], page: { at: [160, 176] }, second: { at: [165, 180] }, spark: { at: [85, 95] } },
      { hue: [78, 90], page: { at: [6, 20] }, second: { at: [5, 18] }, spark: { at: [80, 95] } },
      { hue: [80, 92], page: { at: [262, 275] }, second: { at: [250, 265] }, spark: { at: [85, 95] } },
      { hue: [345, 358], page: { at: [280, 298] }, second: { at: [290, 306] }, spark: { at: [80, 95] } },
      { hue: [178, 190], page: { at: [300, 318] }, second: { at: [300, 318] }, spark: { at: [85, 95] } },
      { hue: [305, 320], page: { at: [178, 198] }, second: { at: [180, 196] }, spark: { at: [85, 95] } },
      { hue: [228, 244], page: { at: [335, 352] }, second: { at: [338, 354] }, spark: { at: [75, 90] } },
    ],
    textures: [['none', 0, 0], ['aurora', 2, 3], ['grain', 1, 2], ['contours', 1, 2]],
    corners: ['soft', 'soft', 'round'], fonts: ['serif', 'serif', 'humanist'],
    surfaces: ['raised', 'raised', 'outlined'], bubbles: ['filled', 'bar', 'outlined'], motions: ['still', 'drift'],
    words: [['Emerald', 'Sapphire', 'Velvet', 'Garnet', 'Royal', 'Gilded', 'Opal', 'Regal', 'Amethyst', 'Topaz', 'Crown', 'Secret'],
      ['Room', 'Vault', 'Theatre', 'Salon', 'Chandelier', 'Library', 'Mask', 'Court', 'Goblet', 'Locket', 'Parlour', 'Gala']],
  },
  {
    id: 'film', label: 'Washed film', mode: 'dark', weight: 0.8, tags: ['retro'],
    page: { l: [0.22, 0.31], c: [0.03, 0.055] }, card: { lift: [0.045, 0.06], share: 1.1 }, text: { l: [0.9, 0.94], c: [0.015, 0.03] },
    accent: { l: [0.76, 0.83], c: [0.115, 0.15] }, second: { l: [0.72, 0.8], c: [0.085, 0.12] }, spark: { l: [0.82, 0.89], c: [0.09, 0.12] },
    plans: [
      { hue: [22, 40], page: { at: [195, 212] }, second: { at: [195, 215] }, spark: { at: [80, 92] } },
      { hue: [68, 78], page: { at: [325, 345] }, second: { at: [350, 365] }, spark: { at: [65, 85] } },
      { hue: [215, 235], page: { at: [35, 58] }, second: { at: [50, 64] }, spark: { at: [75, 90] } },
      { hue: [355, 370], page: { at: [280, 300] }, second: { at: [262, 285] }, spark: { at: [75, 90] } },
      { hue: [318, 335], page: { at: [8, 26] }, second: { at: [10, 28] }, spark: { at: [75, 90] } },
    ],
    textures: [['grain', 1, 2], ['aurora', 3, 3], ['aurora', 3, 3]],
    corners: ['soft', 'round'], fonts: ['humanist', 'serif', 'system'],
    surfaces: ['flat', 'raised'], bubbles: ['filled', 'bar'], motions: ['still', 'drift'],
    words: [['Faded', 'Super', 'Golden', 'Slow', 'Expired', 'Coastal', 'Late', 'Soft', 'Double', 'Quiet', 'Distant', 'Seventies'],
      ['Reel', 'Exposure', 'Hour', 'Negative', 'Encore', 'Holiday', 'Roadtrip', 'Polaroid', 'Contact', 'Darkroom', 'Slide', 'Celluloid']],
  },
  {
    id: 'contrast', label: 'High contrast', mode: 'dark', weight: 0.8, tags: [],
    page: { l: [0, 0.09], c: [0, 0.012] }, card: { lift: [0.1, 0.14], share: 1 }, text: { l: [0.98, 1], c: [0, 0.006] },
    accent: { l: [0.8, 0.9], c: [0.16, 0.21] }, second: { l: [0.74, 0.88], c: [0.12, 0.19] }, spark: { l: [0.92, 1], c: [0, 0.03] },
    plans: [
      { hue: [98, 108], second: { at: [82, 92], l: [0.82, 0.88], c: [0.15, 0.18] }, spark: {} },
      { hue: [120, 132], second: { at: [185, 200] }, spark: {} },
      { hue: [192, 208], second: { at: [340, 355], l: [0.7, 0.76] }, spark: {} },
      { hue: [55, 68], second: { at: [90, 100], l: [0.86, 0.92] }, spark: {} },
      { hue: [335, 350], second: { at: [95, 105], l: [0.86, 0.92] }, spark: {} },
    ],
    textures: [['none', 0, 0], ['halftone', 2, 3], ['grid', 3, 3], ['stars', 3, 3]],
    corners: ['sharp', 'round', 'soft'], fonts: ['grotesk', 'system', 'mono'],
    surfaces: ['outlined', 'outlined', 'flat'], bubbles: ['outlined', 'filled'], motions: ['still'],
    words: [['Caution', 'High', 'Hazard', 'Full', 'Night', 'Beacon', 'Marker', 'Bold', 'Stadium', 'Runway', 'Bright', 'Maximum'],
      ['Barrier', 'Vis', 'Lights', 'Volume', 'Shift', 'Sign', 'Stripe', 'Print', 'Floodlight', 'Marshal', 'Stencil', 'Alert']],
  },
  {
    id: 'candy', label: 'Candy', mode: 'light', weight: 0.7, tags: [],
    page: { l: [0.945, 0.965], c: [0.026, 0.042] }, card: { lift: [0.03, 0.045], share: 0.2 }, text: { l: [0.26, 0.31], c: [0.04, 0.05] },
    accent: { l: [0.58, 0.65], c: [0.2, 0.25] }, second: { l: [0.55, 0.65], c: [0.17, 0.22] }, spark: { l: [0.76, 0.84], c: [0.14, 0.17] },
    plans: [
      { hue: [348, 362], page: { turn: [-10, 10] }, second: { at: [296, 310] }, spark: { at: [70, 90] } },
      { hue: [296, 308], page: { turn: [-10, 20] }, second: { at: [345, 358] }, spark: { at: [75, 92] } },
      { hue: [235, 256], page: { at: [205, 240] }, second: { at: [340, 355] }, spark: { at: [85, 98] } },
      { hue: [340, 352], page: { at: [165, 190] }, second: { at: [190, 210], c: [0.1, 0.14] }, spark: { at: [85, 98] } },
    ],
    textures: [['halftone', 2, 3], ['waves', 2, 3], ['aurora', 3, 3], ['none', 0, 0]],
    corners: ['round'], fonts: ['rounded', 'rounded', 'grotesk'],
    surfaces: ['raised', 'flat'], bubbles: ['filled'], motions: ['pulse', 'drift'],
    words: [['Bubble', 'Jelly', 'Sugar', 'Fizzy', 'Sour', 'Gummy', 'Cherry', 'Taffy', 'Sprinkle', 'Soda', 'Marsh', 'Marzipan'],
      ['Pop', 'Rush', 'Parade', 'Bear', 'Counter', 'Lollipop', 'Carousel', 'Party', 'Machine', 'Drop', 'Fair', 'Swirl']],
  },
  {
    id: 'metal', label: 'Metal', mode: 'dark', weight: 0.7, tags: [],
    page: { l: [0.19, 0.31], c: [0.006, 0.022] }, card: { lift: [0.05, 0.065], share: 1.1 }, text: { l: [0.93, 0.96], c: [0.004, 0.012] },
    accent: { l: [0.78, 0.85], c: [0.1, 0.14] }, second: { l: [0.78, 0.87], c: [0.04, 0.07] }, spark: { l: [0.86, 0.93], c: [0.03, 0.07] },
    plans: [
      { hue: [44, 56], page: { at: [35, 65] }, second: { at: [50, 66] }, spark: { at: [75, 90] } },
      { hue: [72, 82], page: { at: [150, 180] }, second: { at: [66, 78] }, spark: { at: [90, 100] } },
      { hue: [225, 250], page: { at: [240, 270] }, second: { at: [235, 260] }, spark: { at: [195, 215] } },
      { hue: [20, 30], page: { at: [260, 290] }, second: { at: [230, 260] }, spark: { at: [50, 65] } },
      { hue: [292, 310], page: { at: [280, 310] }, second: { at: [270, 290] }, spark: { at: [50, 65] } },
      { hue: [168, 184], page: { at: [60, 85] }, second: { at: [170, 190] }, spark: { at: [50, 65] } },
    ],
    textures: [['none', 0, 0], ['grid', 2, 3], ['contours', 2, 3], ['halftone', 2, 2]],
    corners: ['soft', 'sharp'], fonts: ['grotesk', 'system', 'mono'],
    surfaces: ['raised', 'inset', 'raised'], bubbles: ['filled', 'bar', 'outlined'], motions: ['still'],
    words: [['Copper', 'Steel', 'Brushed', 'Titanium', 'Brass', 'Forged', 'Mercury', 'Iron', 'Polished', 'Cobalt', 'Tempered', 'Bronze'],
      ['Works', 'Plate', 'Anvil', 'Dial', 'Rail', 'Bridge', 'Turbine', 'Gauge', 'Hangar', 'Watch', 'Foundry', 'Rivet']],
  },
  {
    id: 'dusk', label: 'Dusk', mode: 'dark', weight: 1.2, tags: [],
    page: { l: [0.19, 0.29], c: [0.05, 0.085] }, card: { lift: [0.045, 0.06], share: 1.1 }, text: { l: [0.94, 0.97], c: [0.015, 0.03] },
    accent: { l: [0.73, 0.8], c: [0.13, 0.17] }, second: { l: [0.66, 0.74], c: [0.15, 0.2] }, spark: { l: [0.84, 0.9], c: [0.09, 0.13] },
    plans: [
      { hue: [45, 58], page: { at: [338, 356] }, second: { at: [350, 365] }, spark: { at: [78, 92] } },
      { hue: [352, 368], page: { at: [278, 298] }, second: { at: [300, 318] }, spark: { at: [62, 80] } },
      { hue: [84, 94], page: { at: [298, 314] }, second: { at: [325, 345] }, spark: { at: [20, 35] } },
      { hue: [305, 320], page: { at: [356, 372] }, second: { at: [345, 360] }, spark: { at: [55, 75] } },
      { hue: [222, 240], page: { at: [315, 335] }, second: { at: [300, 320] }, spark: { at: [62, 80] } },
      { hue: [32, 46], page: { at: [255, 272] }, second: { at: [5, 20] }, spark: { at: [85, 95] } },
    ],
    textures: [['aurora', 3, 3], ['stars', 2, 3], ['waves', 2, 3], ['contours', 2, 3], ['grain', 2, 2]],
    corners: ['soft', 'round'], fonts: ['humanist', 'rounded', 'serif', 'system'],
    surfaces: ['raised', 'flat'], bubbles: ['filled', 'filled', 'bar'], motions: ['drift', 'still'],
    words: [['Last', 'Violet', 'Desert', 'Riverside', 'Blushing', 'Rooftop', 'Firefly', 'Evening', 'Plum', 'Apricot', 'Wandering', 'August'],
      ['Light', 'Nightfall', 'Ferry', 'Veranda', 'Dunes', 'Swim', 'Tide', 'Train', 'Balcony', 'Letters', 'Glow', 'Sail']],
  },
  {
    id: 'tide', label: 'Deep water', mode: 'dark', weight: 0.9, tags: [],
    page: { l: [0.15, 0.27], c: [0.045, 0.075] }, card: { lift: [0.045, 0.06], share: 1.1 }, text: { l: [0.94, 0.97], c: [0.01, 0.025] },
    accent: { l: [0.76, 0.84], c: [0.11, 0.15] }, second: { l: [0.68, 0.76], c: [0.12, 0.16] }, spark: { l: [0.84, 0.9], c: [0.1, 0.14] },
    plans: [
      { hue: [182, 200], page: { at: [228, 250] }, second: { at: [232, 252] }, spark: { at: [160, 172] } },
      { hue: [165, 178], page: { at: [192, 212] }, second: { at: [205, 225] }, spark: { at: [95, 108] } },
      { hue: [275, 292], page: { at: [200, 222] }, second: { at: [230, 250] }, spark: { at: [180, 195] } },
      { hue: [25, 38], page: { at: [182, 200] }, second: { at: [200, 215] }, spark: { at: [75, 90] } },
      { hue: [72, 82], page: { at: [250, 268] }, second: { at: [215, 235] }, spark: { at: [180, 195] } },
    ],
    textures: [['waves', 2, 3], ['contours', 2, 3], ['aurora', 3, 3], ['stars', 2, 3]],
    corners: ['round', 'soft'], fonts: ['humanist', 'rounded', 'system'],
    surfaces: ['raised', 'inset', 'flat'], bubbles: ['filled', 'filled', 'bar'], motions: ['drift', 'still'],
    words: [['Pearl', 'Lagoon', 'Kelp', 'Abyssal', 'Sonar', 'Glacier', 'Trench', 'Saltwater', 'Moonlit', 'Atoll', 'Northern', 'Coral'],
      ['Current', 'Diver', 'Reef', 'Bell', 'Undertow', 'Cove', 'Lantern', 'Swell', 'Passage', 'Harbour', 'Song', 'Shelf']],
  },
  {
    id: 'bloom', label: 'Botanical', mode: 'light', weight: 0.8, tags: [],
    page: { l: [0.955, 0.975], c: [0.012, 0.024] }, card: { lift: [0.015, 0.028], share: 0.4 }, text: { l: [0.25, 0.3], c: [0.02, 0.04] },
    accent: { l: [0.46, 0.54], c: [0.11, 0.15] }, second: { l: [0.5, 0.58], c: [0.12, 0.16] }, spark: { l: [0.7, 0.78], c: [0.12, 0.15] },
    plans: [
      { hue: [150, 166], page: { at: [105, 140] }, second: { at: [2, 16] }, spark: { at: [75, 90] } },
      { hue: [165, 185], page: { at: [130, 175] }, second: { at: [40, 52] }, spark: { at: [80, 92] } },
      { hue: [325, 345], page: { at: [80, 110] }, second: { at: [145, 162], c: [0.08, 0.11] }, spark: { at: [75, 90] } },
      { hue: [350, 366], page: { at: [85, 110] }, second: { at: [148, 165], c: [0.08, 0.11] }, spark: { at: [80, 92] } },
    ],
    textures: [['contours', 2, 3], ['none', 0, 0], ['waves', 1, 2]],
    corners: ['soft', 'round'], fonts: ['serif', 'humanist', 'serif'],
    surfaces: ['raised', 'flat', 'outlined'], bubbles: ['filled', 'bar'], motions: ['still'],
    words: [['Wild', 'Herb', 'Olive', 'Clover', 'Sage', 'Rosewood', 'Meadow', 'Thyme', 'Fig', 'Pressed', 'Greenhouse', 'Peony'],
      ['Conservatory', 'Study', 'Branch', 'Specimen', 'Table', 'Notes', 'Bouquet', 'Shade', 'Leaf', 'Arbour', 'Journal', 'Trellis']],
  },
  {
    id: 'crisp', label: 'Crisp', mode: 'light', weight: 0.7, tags: [],
    page: { l: [0.96, 0.98], c: [0.008, 0.02] }, card: { lift: [0.02, 0.035], share: 0 }, text: { l: [0.2, 0.26], c: [0.02, 0.045] },
    accent: { l: [0.52, 0.6], c: [0.18, 0.24] }, second: { l: [0.55, 0.64], c: [0.13, 0.18] }, spark: { l: [0.74, 0.8], c: [0.14, 0.17] },
    plans: [
      { hue: [256, 268], page: { turn: [-20, 5] }, second: { at: [215, 235] }, spark: { at: [65, 85] } },
      { hue: [276, 292], page: { turn: [-20, 5] }, second: { at: [330, 350] }, spark: { at: [180, 195] } },
      { hue: [30, 42], page: { at: [230, 265] }, second: { at: [255, 270] }, spark: { at: [75, 88] } },
      { hue: [340, 356], page: { at: [255, 290] }, second: { at: [270, 290] }, spark: { at: [60, 80] } },
      { hue: [190, 215], page: { turn: [0, 30] }, second: { at: [250, 268] }, spark: { at: [30, 45] } },
    ],
    textures: [['none', 0, 0], ['none', 0, 0], ['grid', 2, 3], ['aurora', 2, 3]],
    corners: ['soft', 'round', 'sharp'], fonts: ['grotesk', 'system', 'humanist'],
    surfaces: ['raised', 'raised', 'outlined'], bubbles: ['filled'], motions: ['still', 'drift'],
    words: [['Open', 'Clear', 'First', 'Studio', 'Fresh', 'Summit', 'White', 'Alpine', 'Breeze', 'Early', 'Lucid', 'Paper'],
      ['Window', 'Air', 'Draft', 'Desk', 'Daybreak', 'Slope', 'Gallery', 'Sheet', 'Coast', 'Start', 'Plan', 'Kite']],
  },
];

/**
 * First words that promise a colour: only for themes whose accent or page has
 * a hue in this range (from may be larger than to: over red).
 */
export const WORD_HUES: Readonly<Record<string, Range>> = {
  Amber: [50, 95], Mint: [150, 200], Lilac: [285, 335], Lavender: [280, 320], Peach: [25, 75], Vanilla: [65, 105], Blossom: [330, 25], Petal: [330, 25],
  Violet: [285, 325], Coral: [5, 48], Plum: [300, 5], Apricot: [38, 75], Emerald: [145, 185], Sapphire: [240, 280], Garnet: [350, 32], Gilded: [70, 100],
  Amethyst: [290, 328], Topaz: [60, 100], Canyon: [20, 70], Moss: [100, 155], Cedar: [25, 75], Clay: [25, 75], Saffron: [50, 92], Umber: [25, 90], Ember: [15, 65],
  Fern: [105, 165], Juniper: [105, 185], Ochre: [60, 100], Mesa: [20, 80], Harvest: [35, 100], Cherry: [335, 25], Copper: [40, 72], Steel: [200, 280], Brass: [70, 100], Mercury: [190, 280],
  Cobalt: [235, 280], Bronze: [45, 92], Titanium: [190, 280], Kelp: [140, 205], Glacier: [185, 260], Herb: [105, 170], Olive: [95, 135], Clover: [130, 175], Sage: [120, 185],
  Rosewood: [335, 40], Thyme: [105, 185], Fig: [310, 5], Peony: [325, 20], Golden: [60, 98], Blacklight: [280, 325], Desert: [30, 90], Caution: [55, 115], Hazard: [55, 115], Alpine: [180, 280], Greenhouse: [120, 185],
};
