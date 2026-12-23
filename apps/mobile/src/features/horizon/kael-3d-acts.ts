export type KaelStateName =
  | 'idle' | 'happy' | 'excited' | 'calm' | 'surprised' | 'shy' | 'love' | 'sleepy' | 'confused'
  | 'hello' | 'listening' | 'asking' | 'answering'
  | 'thinking' | 'searching' | 'working' | 'listing' | 'viewing' | 'uploading' | 'connecting' | 'waiting' | 'paused' | 'resuming'
  | 'done' | 'celebrate' | 'warning' | 'failed';

export const kaelChannels = {
  headX: [75, 0.62], headY: [60, 0.68], headZ: [62, 0.56], headUp: [95, 0.5],
  chestX: [60, 0.66], chestY: [52, 0.7], chestZ: [52, 0.62], hipsUp: [130, 0.42],
  lookX: [190, 0.9], lookY: [190, 0.9],
  handLX: [80, 0.6], handLY: [80, 0.6], handLZ: [80, 0.6], chinL: [62, 0.7],
  handRX: [80, 0.6], handRY: [150, 0.6], handRZ: [80, 0.6], chinR: [62, 0.7],
  legL: [170, 0.55], legR: [170, 0.55],
  calm: [260, 1], open: [260, 1], flat: [260, 1], heart: [260, 1], squeeze: [320, 1], wink: [420, 1],
  sun: [40, 1], rise: [70, 0.6], bubble: [230, 0.52], hop: [420, 0.8], gripL: [900, 0.8], gripR: [900, 0.8],
  lensX: [60, 0.8], lensY: [60, 0.8], zoom: [120, 0.8], pencilX: [260, 0.8], pencilY: [260, 0.8], pencilTilt: [260, 0.8],
  boardY: [70, 0.8], photoY: [200, 0.7], checkY: [160, 0.6], alertY: [160, 0.6], playY: [200, 0.55], clockY: [160, 0.7],
} as const satisfies Record<string, readonly [stiffness: number, damping: number]>;

export type KaelChannel = keyof typeof kaelChannels;
export type KaelPose = Record<KaelChannel, number>;

export type KaelHoldableName =
  | 'pause' | 'play' | 'cross' | 'alert' | 'clock' | 'check' | 'photo' | 'scan' | 'laptop' | 'board' | 'pencil' | 'lens'
  | 'cloud' | 'flying' | 'wifi' | 'query' | 'muddle' | 'sleep' | 'hearts' | 'sparkR' | 'sparkL';

export type Vec3 = readonly [x: number, y: number, z: number];
export type KaelSide = 'L' | 'R';
export type KaelSpot = Readonly<{ at: Vec3; turn: Vec3; size?: number; every?: number; grips?: Readonly<Partial<Record<KaelSide, Vec3>>> }>;

export type KaelAct = Readonly<{
  pose: Readonly<Partial<KaelPose>>;
  loop: (seconds: number, pose: KaelPose) => void;
  lasts?: number;
  blend?: boolean;
  enter?: Readonly<Partial<KaelPose>>;
  delay?: Readonly<Partial<KaelPose>>;
  props?: Readonly<Partial<Record<KaelHoldableName, Partial<KaelSpot> & Readonly<{ delay?: number }>>>>;
}>;

export const turnAround = Math.PI * 2;
export const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
export const smooth = (value: number) => {
  const eased = clamp(value, 0, 1);
  return eased * eased * (3 - 2 * eased);
};

const TAU = turnAround;
const hold = (t: number, from: number, to: number, ease: number) => smooth((t - from) / ease) * (1 - smooth((t - to) / ease));
const osc = (t: number, period: number, shift = 0) => Math.sin((t - shift) * TAU / period);
const bump = (t: number, period: number, shift = 0) => Math.max(0, osc(t, period, shift));
const leap = (t: number, period: number, air: number) => {
  const part = (t % period) / air;
  return part < 1 ? 4 * part * (1 - part) : 0;
};

const handSpark = { at: [1.60, 2.10, 0.9], turn: [0, 0, -62] } as const;
const happySparks = { sparkR: { at: [1.62, 3.55, 0.2], turn: [0, 0, -62] }, sparkL: { at: [-1.98, 3.30, 0.2], turn: [0, 0, 58] } } as const;

export const kaelActs: Readonly<Record<KaelStateName, KaelAct>> = {
  idle: {
    pose: {},
    loop: (t, p) => {
      const sway = Math.sin(t * TAU / 5.2);
      p.headZ += sway * 1.6;
      p.headY += Math.sin(t * TAU / 9.1) * 2.4;
      p.chestZ += sway * -0.9;
      p.legR += 7 * hold(t % 7.6, 4.6, 5.9, 0.25) * Math.sin(t * TAU / 0.62);
    },
  },
  happy: {
    lasts: 3.4,
    pose: { handRX: 0.30, handRY: 0.88, handRZ: 0.10, handLX: 0.22, handLY: 0.34, handLZ: 0.22, headZ: 2, sun: 0.25 },
    props: { sparkR: { ...handSpark, delay: 0.25 } },
    enter: { hipsUp: 8, headUp: 3 },
    loop: (t, p) => {
      const s = osc(t, 1.5);
      p.headZ += 4.5 * s; p.chestZ -= 3.2 * s; p.headY += 3 * osc(t, 3);
      p.hipsUp += 0.55 * bump(t, 0.75); p.headUp += 0.4 * bump(t, 0.75, 0.08);
      p.handRY += 0.10 * osc(t, 0.75); p.handLY += 0.08 * osc(t, 0.75, 0.2);
      p.legL += 7 * bump(t, 1.5); p.legR += 7 * bump(t, 1.5, 0.75);
    },
  },
  excited: {
    lasts: 3.2,
    pose: { handRX: 0.34, handRY: 1.0, handRZ: 0.06, handLX: 0.44, handLY: 0.74, handLZ: 0.50, sun: 0.4, rise: 0.4 },
    props: happySparks,
    enter: { hipsUp: -10 },
    loop: (t, p) => {
      const up = leap(t, 1.06, 0.60), land = hold(t % 1.06, 0.60, 0.72, 0.08);
      p.hop += 0.46 * up; p.hipsUp += 0.9 * up - 1.5 * land; p.headUp += 0.7 * up - 0.9 * land;
      p.headX += -5 * up + 4 * land; p.headZ += 3.5 * osc(t, 2.12); p.chestX -= 4 * up;
      p.handRY += 0.14 * up - 0.28 * land; p.handLY += 0.14 * up - 0.28 * land;
      p.legL += 15 * up; p.legR += 15 * up;
    },
  },
  calm: {
    pose: { calm: 1, headX: 2, sun: -0.05, handRX: -0.05, handLX: -0.05 },
    loop: (t, p) => {
      const s = osc(t, 4.8);
      p.headZ += 2.2 * s; p.headX += 1.6 * osc(t, 4.8, 1.2); p.chestZ -= 1.2 * s; p.hipsUp += 0.32 * osc(t, 4.8, 0.4);
      p.sun += 0.10 * osc(t, 4.8);
    },
  },
  surprised: {
    lasts: 2.6,
    pose: { open: 1, handRX: 0.34, handRY: 0.60, handRZ: 0.10, handLX: 0.40, handLY: 0.52, handLZ: 0.36, headUp: 1.1, headX: -6, chestX: -5, sun: 0.35, rise: 0.5 },
    props: { sparkR: { at: [1.62, 3.62, 0.2], turn: [0, 0, -52] } },
    enter: { hipsUp: 16, headUp: 12, hop: 2.6 },
    loop: (t, p) => {
      const look = hold(t % 4, 1.1, 1.9, 0.12) - hold(t % 4, 2.4, 3.2, 0.12);
      p.lookX += 0.8 * look; p.headY += 5 * look; p.headZ += 1.5 * osc(t, 2.2);
      const shake = 0.05 * osc(t, 0.34) * hold(t % 4, 0.15, 0.9, 0.1);
      p.handRY += shake; p.handLY -= shake;
    },
  },
  shy: {
    pose: { chinR: 1, chinL: 1, handLX: -0.20, handRX: -0.30, handLY: 0.02, handRY: 0.0, handLZ: 0.20, handRZ: 0.24, flat: 1, headX: 8, headZ: 6, headY: -5, lookX: -0.4, lookY: -0.4, chestZ: -3, chestX: 3, sun: 0.1 },
    delay: { chinL: 0.08 },
    loop: (t, p) => {
      const giggle = hold(t % 3.4, 0.5, 1.7, 0.2);
      p.headUp += 0.45 * giggle * osc(t, 0.24); p.hipsUp += 0.35 * giggle * osc(t, 0.24, 0.05);
      p.headZ += 2.5 * osc(t, 3.4); p.chestZ += 2 * osc(t, 3.4, 0.2);
      const peek = hold(t % 6.8, 4.1, 5.4, 0.2);
      p.flat -= peek; p.open += peek; p.lookX += 0.7 * peek; p.lookY += 0.7 * peek; p.headY += 6 * peek; p.headX -= 4 * peek;
      p.legL += 8 * bump(t, 1.7); p.legR += 8 * bump(t, 1.7, 0.4);
    },
  },
  love: {
    lasts: 4.2,
    pose: { heart: 1, handRX: -0.68, handRY: 0.50, handRZ: 0.50, handLX: -0.68, handLY: 0.50, handLZ: 0.50, headZ: 3, headX: -2, lookY: -0.35, sun: 0.4 },
    props: { hearts: { delay: 0.25 } },
    enter: { hipsUp: 8, headUp: 5 },
    loop: (t, p) => {
      const beat = bump(t, 0.86) ** 3;
      p.headZ += 5 * osc(t, 3.2); p.chestZ -= 3 * osc(t, 3.2); p.headX += 2 * osc(t, 1.6);
      p.hipsUp += 0.6 * beat; p.headUp += 0.5 * beat; p.handRZ += 0.03 * beat; p.handLZ += 0.03 * beat;
      p.sun += 0.25 * beat; p.legL += 6 * bump(t, 1.6); p.legR += 6 * bump(t, 1.6, 0.8);
    },
  },
  sleepy: {
    pose: { calm: 1, headX: 13, headZ: -9, headY: 3, headUp: -0.8, chestX: 6, chestZ: 3, lookY: -0.5, sun: -0.38, handLX: -0.10, handRX: -0.10 },
    props: { sleep: { delay: 0.7 } },
    loop: (t, p) => {
      const drift = t % 6.4, nod = smooth(drift / 4.6) * (1 - smooth((drift - 4.7) / 0.25));
      p.headX += 7 * nod; p.headZ -= 3 * nod; p.headUp -= 0.9 * nod; p.chestX += 2 * nod;
      p.hipsUp += 0.5 * osc(t, 3.8); p.headUp += 0.3 * osc(t, 3.8, 0.3);
      p.flat += 2 * hold(drift, 4.75, 5.4, 0.12);
    },
  },
  confused: {
    pose: { calm: 1, headX: 10, headZ: 6, headUp: -1.2, chestX: 7, handLX: -0.06, handRX: -0.06, handRY: -0.05, handLY: -0.05, lookY: -0.4, sun: -0.32 },
    props: { muddle: { delay: 0.25 } },
    loop: (t, p) => {
      const sigh = hold(t % 4.6, 2.6, 3.3, 0.35);
      p.headZ += 3 * osc(t, 4.6); p.headY += 5 * osc(t, 2.3) * hold(t % 4.6, 0.4, 2.0, 0.3);
      p.hipsUp += 0.9 * hold(t % 4.6, 2.0, 2.5, 0.25) - 1.1 * sigh; p.headUp -= 0.9 * sigh; p.headX += 4 * sigh;
    },
  },
  hello: {
    lasts: 3.4,
    pose: { handRX: 0.36, handRY: 1.02, handRZ: 0.04, handLX: 0.04, headZ: -6, headY: 3, chestZ: 3, sun: 0.2 },
    props: { sparkR: { at: [1.66, 2.42, 0.6], turn: [0, 0, -70], delay: 0.3 } },
    enter: { hipsUp: 7, headUp: 3 },
    loop: (t, p) => {
      const wave = osc(t, 0.56);
      p.handRX += 0.15 * wave; p.handRY += 0.05 * osc(t, 0.28);
      p.headZ += 3 * osc(t, 1.7); p.chestZ += 1.8 * osc(t, 1.7, 0.1); p.hipsUp += 0.35 * bump(t, 0.85);
      p.wink += hold(t % 3.4, 1.7, 2.1, 0.09); p.legL += 6 * bump(t, 1.7);
    },
  },
  listening: {
    pose: { open: 1, headZ: -9, headY: -7, headX: -2, chestZ: -4, chestY: -3, handRX: 0.14, handRY: 0.98, handRZ: 0.34, lookX: 0.55, lookY: 0.1, sun: 0.1 },
    props: { sparkR: { at: [1.62, 3.10, 0.4], turn: [0, 0, -78], delay: 0.2 } },
    loop: (t, p) => {
      const nod = hold(t % 3.6, 1.9, 2.9, 0.15) * osc(t, 0.5);
      p.headX += 4 * nod; p.headUp += 0.4 * nod; p.headZ += 1.8 * osc(t, 3.6); p.chestZ += 1.2 * osc(t, 3.6, 0.3);
      p.handRX += 0.03 * osc(t, 1.2);
    },
  },
  asking: {
    pose: { open: 1, chinR: 1, handRX: -0.08, handRY: -0.10, handRZ: 0.04, headZ: 5, headY: 6, headX: 0, chestZ: 2, lookX: 0.35, lookY: 0.55, sun: 0.1 },
    props: { query: { delay: 0.2 } },
    enter: { headUp: 4 },
    loop: (t, p) => {
      const flip = smooth((t % 5 - 2.4) / 0.35) * (1 - smooth((t % 5 - 4.6) / 0.35));
      p.headZ -= 11 * flip; p.headY -= 5 * flip; p.lookX -= 0.6 * flip;
      p.headUp += 0.35 * bump(t, 1.7); p.handLX += 0.18 * flip; p.handLY += 0.30 * flip; p.handLZ += 0.10 * flip;
      p.handRY += 0.05 * hold(t % 5, 0.8, 1.8, 0.1) * bump(t, 0.4);
    },
  },
  answering: {
    pose: { handRX: 0.16, handRY: 0.42, handRZ: 0.46, handLX: 0.08, handLY: 0.10, handLZ: 0.10, headZ: 3, headY: 2, sun: 0.12 },
    props: { sparkR: { at: [1.58, 1.72, 1.0], turn: [0, 0, -74], delay: 0.35 } },
    loop: (t, p) => {
      const word = osc(t, 0.46) * (0.55 + 0.45 * osc(t, 1.9)), phrase = osc(t, 2.7);
      p.headX += 2.6 * word; p.headUp += 0.32 * word; p.headY += 5 * phrase; p.headZ += 2.6 * osc(t, 2.7, 0.5);
      p.handRX += 0.08 * osc(t, 1.35); p.handRY += 0.13 * osc(t, 1.35, 0.3); p.handRZ += 0.06 * osc(t, 0.9);
      p.handLY += 0.16 * hold(t % 5.4, 2.9, 4.4, 0.25); p.handLX += 0.12 * hold(t % 5.4, 2.9, 4.4, 0.25);
      p.chestY += 2.5 * phrase; p.chestZ -= 1.4 * phrase; p.open += 0.8 * hold(t % 5.4, 3.0, 4.2, 0.12);
    },
  },
  thinking: {
    blend: true,
    pose: { headX: 7, headZ: -5, headY: 4, lookY: -0.6, chestX: 3, chestZ: -2.5, calm: 1, sun: 0.2, bubble: 1, chinR: 1 },
    delay: { bubble: 0.42, chinR: 0.12, calm: 0.05 },
    enter: { headUp: -2.2, hipsUp: -2.6, headX: 70, handLY: 1.4 },
    loop: (t, p) => {
      const beat = t % 7.2;
      const left = hold(beat, 0.4, 2.3, 0.5), right = hold(beat, 2.5, 4.3, 0.5), idea = hold(beat, 4.7, 6.3, 0.2);
      const tap = hold(beat, 1.0, 2.2, 0.15) * Math.max(0, Math.sin((beat - 1.0) * TAU / 0.4));
      const sway = Math.sin(t * TAU / 3.6);
      p.lookX += -0.9 * left + 0.8 * right + 0.8 * idea;
      p.lookY += 0.1 * right + 1.3 * idea;
      p.headY += -7 * left + 7 * right + 5 * idea;
      p.headZ += -3 * left + 9 * right + 3.5 * idea + sway * 0.8;
      p.headX += 1.5 * left - 11 * idea;
      p.headUp += 0.9 * idea;
      p.chestZ += 1.5 * right + 2.5 * idea + sway * 1.3;
      p.chestX += -5 * idea;
      p.chestY += 3 * right - 2 * left;
      p.hipsUp += 0.8 * hold(beat, 4.72, 4.9, 0.12) + 0.45 * hold(beat, 5.25, 5.4, 0.12);
      p.handRY += 0.075 * tap;
      p.handRZ += 0.05 * tap;
      p.chinR -= 0.30 * idea;
      p.handRX += 0.10 * idea;
      p.handLX -= 0.16 * idea;
      p.handLY += 0.22 * idea;
      p.open += idea;
      p.calm -= idea;
      p.sun += 0.16 * Math.sin(t * TAU / 1.8) + 0.4 * idea;
      p.rise += idea;
      p.legR += 9 * hold(beat, 2.6, 4.2, 0.2) * Math.max(0, Math.sin((beat - 2.6) * TAU / 0.48));
      p.legL += 7 * hold(beat, 4.9, 6.0, 0.15) * Math.sin((beat - 4.9) * TAU / 0.55);
    },
  },
  searching: {
    pose: { open: 1, headX: 3, headY: 7, headZ: -4, headUp: 0.5, lookX: 0.1, lookY: -0.1, chestX: 2, chestY: 2, sun: 0.1 },
    delay: { zoom: 0.35 },
    props: { lens: {}, board: { at: [-0.44, 0.98, 0.99], turn: [-18, -6, 6], size: 0.84, grips: { L: [-0.58, -0.18, -0.06] }, delay: 0.1 } },
    loop: (t, p) => {
      const beat = t % 6.8, check = hold(beat, 4.2, 6.0, 0.35), sweep = osc(beat, 2.4) * (1 - check);
      p.zoom += 1 - check; p.lookX += 0.75 * sweep - 1.1 * check; p.lookY += 0.35 * osc(beat, 1.2) * (1 - check) - 0.8 * check;
      p.headY += 5 * sweep - 8 * check; p.headX += 5 * check; p.headZ += 1.5 * sweep - 3 * check; p.chestY += 4 * sweep;
      p.lensX += 0.03 * sweep + 0.30 * check; p.lensY += 0.02 * osc(t, 1.2) - 0.74 * check; p.headUp += 0.3 * bump(t, 1.2);
    },
  },
  working: {
    pose: { flat: 1, headX: 7, headY: 8, headZ: -2, headUp: 0.7, lookX: 0.45, lookY: -0.8, chestX: 5, chestY: 5, sun: 0.1 },
    props: { laptop: {} },
    loop: (t, p) => {
      const type = hold(t % 5.6, 0.3, 4.0, 0.2), read = (t % 1.9) / 1.9, think = hold(t % 5.6, 4.2, 5.3, 0.2);
      p.gripL += 0.075 * type * bump(t, 0.27); p.gripR += 0.075 * type * bump(t, 0.27, 0.135);
      p.lookX += (0.45 - 0.9 * read) * type - 0.5 * think; p.lookY += 1.1 * think;
      p.headY += 2.5 * (0.5 - read) * type - 4 * think; p.headX += 0.8 * type * osc(t, 0.54) - 6 * think; p.headZ += 1.4 * osc(t, 3.8) + 4 * think;
      p.hipsUp += 0.12 * type * bump(t, 0.54); p.open += 2 * think;
    },
  },
  listing: {
    pose: { open: 1, headX: 7, headY: 8, headZ: 3, headUp: 0.7, lookX: 0.6, lookY: -0.75, chestX: 3, chestY: 6, sun: 0.1 },
    props: { board: { every: 5.4 }, pencil: { delay: 0.12 } },
    loop: (t, p) => {
      const beat = t % 5.4, row = clamp((beat - 0.35) / 0.95, 0, 3.6), tick = beat < 4.2 ? Math.max(0, Math.sin(((beat - 0.55) % 0.95) / 0.95 * TAU)) : 0, proud = hold(beat, 4.35, 5.1, 0.15);
      const at = Math.min(3, Math.floor(row)); p.pencilY += 0.10 - 0.095 * at; p.pencilTilt -= 4.5 * at; p.boardY += 0.045 * at; p.pencilX += 0.05 * tick; p.pencilY += 0.05 * tick;
      p.headX += 1.2 * Math.floor(row) + 2 * tick - 9 * proud; p.headZ += 1.2 * osc(t, 2.7) - 4 * proud; p.headUp += 0.7 * proud;
      p.lookX -= 0.5 * proud; p.lookY += 0.8 * proud; p.open -= proud; p.hipsUp += 0.6 * proud * bump(t, 0.37);
    },
  },
  viewing: {
    pose: { open: 1, headX: 7, headY: 2, headUp: 0.6, lookY: -0.7, chestX: 2, sun: 0.1 },
    props: { photo: {}, scan: { delay: 0.3 } },
    loop: (t, p) => {
      const line = Math.cos(t * TAU / 2.6), aha = hold(t % 7.8, 6.0, 7.2, 0.15);
      p.lookY += 0.28 * line + 0.9 * aha; p.lookX += 0.3 * osc(t, 5.2); p.headX += -1.8 * line - 7 * aha;
      p.headZ += 3 * osc(t, 5.2) + 3 * aha; p.headY += 3 * osc(t, 5.2, 0.4); p.open -= aha; p.hipsUp += 0.7 * aha * bump(t, 0.4); p.sun += 0.4 * aha;
    },
  },
  uploading: {
    pose: { open: 1, headX: -4, headY: 8, headZ: 2, headUp: 0.4, lookX: 0.6, lookY: 0.7, chestY: 2, handRX: 0.16, handRY: 0.52, handRZ: 0.34, sun: 0.1 },
    props: { photo: { at: [-0.26, 1.08, 0.90], turn: [-12, 2, 6], size: 1.06, grips: { L: [-0.62, -0.14, -0.05] } }, flying: { delay: 0.45 }, cloud: { delay: 0.2 } },
    loop: (t, p) => {
      const p1 = (t / 1.2) % 1;
      p.lookX += 0.25 * osc(t, 1.2); p.lookY += 0.5 * smooth(p1) - 0.25; p.headX -= 3 * smooth(p1) - 1.5;
      p.headZ += 1.6 * osc(t, 2.4); p.hipsUp += 0.45 * (1 - smooth(p1 / 0.3)); p.photoY += 0.02 * (1 - smooth(p1 / 0.35));
      const toss = hold(((t - 0.45) / 1.2 + 1.24) % 1, 0.02, 0.40, 0.16); p.handRY += 0.42 * toss; p.handRX += 0.10 * toss; p.handRZ -= 0.08 * toss; p.chestZ += 1.5 * toss;
    },
  },
  connecting: {
    pose: { open: 1, headX: -7, headY: 9, headZ: -5, headUp: 0.6, lookX: 0.8, lookY: 0.9, chestZ: -2, chestY: 3, handRX: 0.32, handRY: 0.92, handRZ: 0.08, sun: 0.05 },
    props: { wifi: {} },
    loop: (t, p) => {
      const p1 = t % 1.8, reachUp = hold(p1, 0.5, 1.3, 0.25);
      p.headUp += 0.5 * reachUp; p.headZ += 1.8 * osc(t, 3.6); p.handRY += 0.08 * reachUp; p.lookY += 0.15 * reachUp; p.sun += 0.25 * reachUp;
      p.legR += 7 * bump(t, 0.9);
    },
  },
  waiting: {
    pose: { flat: 1, headZ: 3, headY: 2, headX: 8, headUp: 0.7, lookX: 0.1, lookY: -0.8, chestX: 2, sun: 0 },
    props: { clock: {} },
    loop: (t, p) => {
      const beat = t % 6.2, up = hold(beat, 3.0, 5.2, 0.35);
      p.headX -= 10 * up; p.headY -= 5 * up; p.headZ -= 9 * up; p.lookX -= 0.2 * up; p.lookY += 1.0 * up; p.flat -= up; p.open += up; p.clockY += 0.03 * up;
      p.headZ += 1.2 * osc(t, 1.25); p.chestZ -= 1.4 * osc(t, 1.25, 0.1);
      p.legL += 11 * bump(t, 0.62) * (1 - up); p.legR += 5 * bump(t, 1.24);
    },
  },
  paused: {
    pose: { calm: 1, headX: 3, headZ: -4, headY: 2, chestZ: -3, handLX: -0.04, sun: -0.18 },
    props: { pause: {} },
    loop: (t, p) => {
      p.headZ += 1.6 * osc(t, 5); p.hipsUp += 0.3 * osc(t, 5, 0.4);
      const look = hold(t % 6, 3.4, 4.8, 0.3);
      p.calm -= look; p.lookX += 0.6 * look; p.headY += 5 * look; p.lookY -= 0.3 * look;
    },
  },
  resuming: {
    lasts: 2.4,
    pose: { headZ: -2, headY: 4, headX: -3, headUp: 0.9, chestX: -2, sun: 0.3, rise: 0.3 },
    props: { play: {}, sparkR: { at: [1.62, 3.50, 0.2], turn: [0, 0, -60], delay: 0.2 } },
    enter: { hipsUp: 9, headUp: 5 },
    loop: (t, p) => {
      const b = bump(t, 0.55);
      p.hipsUp += 0.6 * b; p.headUp += 0.45 * bump(t, 0.55, 0.07); p.headZ += 3 * osc(t, 1.1); p.chestZ -= 3 * osc(t, 1.1); p.playY += 0.08 * b; p.legL += 9 * bump(t, 1.1); p.legR += 9 * bump(t, 1.1, 0.55);
    },
  },
  done: {
    lasts: 3.6,
    pose: { headZ: 3, headUp: 0.7, headX: -2, sun: 0.4, rise: 0.5 },
    props: { check: {}, sparkR: { at: [1.62, 3.55, 0.2], turn: [0, 0, -60], delay: 0.5 }, sparkL: { at: [-1.98, 3.20, 0.2], turn: [0, 0, 62], delay: 0.58 } },
    enter: { hipsUp: 10, headUp: 5 },
    loop: (t, p) => {
      const s = osc(t, 1.8), pop = hold(t % 3.6, 0.3, 0.5, 0.1);
      p.headZ += 3.5 * s; p.chestZ -= 2.2 * s; p.checkY += 0.05 * bump(t, 0.9) + 0.06 * pop; p.hipsUp += 0.5 * bump(t, 0.9); p.headUp += 0.3 * bump(t, 0.9, 0.08);
      p.wink += hold(t % 3.6, 2.2, 2.6, 0.09); p.legL += 6 * bump(t, 1.8); p.legR += 6 * bump(t, 1.8, 0.9);
    },
  },
  celebrate: {
    lasts: 4.2,
    pose: { handRX: 0.34, handRY: 0.98, handRZ: 0.06, handLX: 0.44, handLY: 0.70, handLZ: 0.52, headX: -4, sun: 0.5, rise: 1 },
    props: happySparks,
    enter: { hipsUp: 12, hop: 2.4 },
    loop: (t, p) => {
      const s = osc(t, 1.0), up = leap(t, 2.0, 0.55);
      p.chestZ += 7 * s; p.headZ -= 5 * s; p.chestY += 5 * osc(t, 2.0); p.headY -= 4 * osc(t, 2.0);
      p.handRY += 0.16 * s; p.handLY -= 0.16 * s; p.handRX += 0.06 * osc(t, 0.5); p.handLX += 0.06 * osc(t, 0.5);
      p.hop += 0.30 * up; p.hipsUp += 0.7 * bump(t, 0.5) + 0.5 * up; p.headUp += 0.5 * bump(t, 0.5, 0.06);
      p.legL += 13 * bump(t, 1.0); p.legR += 13 * bump(t, 1.0, 0.5); p.sun += 0.2 * osc(t, 0.5);
    },
  },
  warning: {
    pose: { open: 1, headX: 2, headY: 4, headZ: -4, headUp: 0.4, handLX: 0.02, handLY: 0.62, handLZ: 0.48, chestX: -2, chestZ: -3, lookX: 0.15, sun: -0.05 },
    props: { alert: {} },
    enter: { headUp: 6, hipsUp: 5 },
    loop: (t, p) => {
      const beat = t % 5, point = hold(beat, 1.6, 2.8, 0.2);
      p.lookX += 0.7 * point; p.lookY -= 0.5 * point; p.headY += 7 * point; p.headX += 3 * point; p.headZ += 1.4 * osc(t, 2.6);
      p.alertY += 0.05 * bump(t, 1.3); p.handLX += 0.07 * osc(t, 0.6) * hold(beat, 3.4, 4.6, 0.2);
    },
  },
  failed: {
    pose: { squeeze: 1, headX: 8, headZ: -6, headUp: -0.9, chestX: 6, chestZ: -4, handLX: -0.74, handLY: 0.30, handLZ: 0.42, sun: -0.35 },
    props: { cross: {} },
    enter: { headUp: -8, hipsUp: -8, headY: 90 },
    loop: (t, p) => {
      const beat = t % 5.2, no = hold(beat, 0.2, 1.3, 0.12), sorry = hold(beat, 2.8, 4.7, 0.25);
      p.headY += 9 * no * osc(t, 0.46); p.headX -= 3 * sorry; p.headZ += 1.5 * osc(t, 2.6) + 9 * sorry;
      p.squeeze -= sorry; p.open += 0.9 * sorry; p.lookX += 0.4 * sorry; p.lookY += 0.35 * sorry; p.headUp -= 0.4 * no;
    },
  },
};
