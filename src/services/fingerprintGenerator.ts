import type { Fingerprint, OsType, ProfileCountry } from '../types';

/**
 * Deterministic, realistic fingerprint generation.
 *
 * The same (os, seed) pair always produces the same fingerprint, so a
 * profile keeps one stable identity across launches and devices. A fresh
 * random seed is only chosen when the user presses "Randomize".
 */

function hashSeedString(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** mulberry32 PRNG — small, fast, fully deterministic for a given seed. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function next(): number {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomSeed(): number {
  const arr = new Uint32Array(1);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(arr);
    return arr[0] >>> 0;
  }
  return Math.floor(Math.random() * 0xffffffff) >>> 0;
}

interface DeviceTemplate {
  platform: string;
  screens: Array<{ width: number; height: number; dpr: number }>;
  hardwareConcurrency: number[];
  deviceMemory: number[];
  webgl: Array<{ vendor: string; renderer: string }>;
  maxTouchPoints: number;
  uaBuilder: (chromeVersion: number, androidVersion: string, model: string) => string;
}

const ANDROID_MODELS: Array<{ model: string; android: string; dpr: number; width: number; height: number; hw: number[]; mem: number[]; webgl: DeviceTemplate['webgl'] }> = [
  {
    model: 'Pixel 8',
    android: '14',
    dpr: 2.625,
    width: 412,
    height: 915,
    hw: [8],
    mem: [8],
    webgl: [{ vendor: 'Google Inc. (Google)', renderer: 'ANGLE (Google, Vulkan 1.3.0 (Mali-G715 MC10), StrictlyIncreasing' }],
  },
  {
    model: 'Pixel 7',
    android: '13',
    dpr: 2.625,
    width: 412,
    height: 915,
    hw: [8],
    mem: [8],
    webgl: [{ vendor: 'Google Inc. (Google)', renderer: 'ANGLE (Google, Vulkan 1.3.0 (Mali-G710 MC10), StrictlyIncreasing' }],
  },
  {
    model: 'SM-S928B',
    android: '14',
    dpr: 3.25,
    width: 360,
    height: 780,
    hw: [8],
    mem: [8, 12],
    webgl: [{ vendor: 'Google Inc. (Google)', renderer: 'ANGLE (Google, Vulkan 1.3.0 (Adreno (TM) 750), StrictlyIncreasing' }],
  },
  {
    model: 'SM-A546B',
    android: '13',
    dpr: 2.75,
    width: 360,
    height: 800,
    hw: [8],
    mem: [8],
    webgl: [{ vendor: 'Google Inc. (Google)', renderer: 'ANGLE (Google, Vulkan 1.3.0 (Mali-G68), StrictlyIncreasing' }],
  },
  {
    model: '2211133G',
    android: '13',
    dpr: 3,
    width: 393,
    height: 851,
    hw: [8],
    mem: [8, 12],
    webgl: [{ vendor: 'Google Inc. (Google)', renderer: 'ANGLE (Google, Vulkan 1.3.0 (Adreno (TM) 730), StrictlyIncreasing' }],
  },
];

const TIMEZONES = [
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'America/Sao_Paulo',
  'Europe/London',
  'Europe/Berlin',
  'Asia/Manila',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Asia/Kolkata',
  'Australia/Sydney',
  'Africa/Cairo',
];

const LANGUAGE_SETS: string[][] = [
  ['en-US', 'en'],
  ['en-GB', 'en'],
  ['en-PH', 'en', 'fil'],
  ['fil-PH', 'fil', 'en'],
  ['es-ES', 'es', 'en'],
  ['de-DE', 'de', 'en'],
  ['ja-JP', 'ja', 'en'],
];

function pick<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length) % items.length];
}

function androidFingerprint(rng: () => number, seed: number): Fingerprint {
  const device = pick(rng, ANDROID_MODELS);
  const chromeMajor = 124 + Math.floor(rng() * 8); // 124..131
  const chromeBuild = 6000 + Math.floor(rng() * 900);
  const chromePatch = Math.floor(rng() * 180);
  const userAgent =
    `Mozilla/5.0 (Linux; Android ${device.android}; ${device.model}) ` +
    `AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeMajor}.0.${chromeBuild}.${chromePatch} Mobile Safari/537.36`;
  const width = device.width;
  const height = device.height;
  const gl = pick(rng, device.webgl);
  return {
    os: 'android-mobile',
    userAgent,
    platform: 'Linux armv8l',
    hardwareConcurrency: pick(rng, device.hw),
    deviceMemory: pick(rng, device.mem),
    languages: pick(rng, LANGUAGE_SETS).slice(),
    screenWidth: width,
    screenHeight: height,
    availWidth: width,
    // Android Chrome reports a slightly shorter available height (browser chrome).
    availHeight: height - Math.round(56 + rng() * 80),
    colorDepth: 24,
    devicePixelRatio: device.dpr,
    webglVendor: gl.vendor,
    webglRenderer: gl.renderer,
    timezone: pick(rng, TIMEZONES),
    seed,
    maxTouchPoints: 5,
  };
}

function windowsFingerprint(rng: () => number, seed: number): Fingerprint {
  const chromeMajor = 124 + Math.floor(rng() * 8);
  const chromeBuild = 6000 + Math.floor(rng() * 900);
  const chromePatch = Math.floor(rng() * 180);
  const edge = rng() > 0.7;
  const uaCore =
    `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ` +
    `(KHTML, like Gecko) Chrome/${chromeMajor}.0.${chromeBuild}.${chromePatch} Safari/537.36`;
  const userAgent = edge ? `${uaCore} Edg/${chromeMajor}.0.${chromeBuild}.${chromePatch}` : uaCore;
  const screens = [
    { width: 1920, height: 1080, dpr: 1 },
    { width: 1536, height: 864, dpr: 1.25 },
    { width: 2560, height: 1440, dpr: 1 },
    { width: 1366, height: 768, dpr: 1 },
    { width: 1440, height: 900, dpr: 1 },
  ];
  const s = pick(rng, screens);
  const webglOptions = [
    { vendor: 'Google Inc. (NVIDIA)', renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 (0x00002882) Direct3D11 vs_5_0 ps_5_0, D3D11)' },
    { vendor: 'Google Inc. (NVIDIA)', renderer: 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1660 SUPER (0x000021C4) Direct3D11 vs_5_0 ps_5_0, D3D11)' },
    { vendor: 'Google Inc. (Intel)', renderer: 'ANGLE (Intel, Intel(R) UHD Graphics 770 (0x0000A780) Direct3D11 vs_5_0 ps_5_0, D3D11)' },
    { vendor: 'Google Inc. (AMD)', renderer: 'ANGLE (AMD, AMD Radeon RX 6600 (0x000073FF) Direct3D11 vs_5_0 ps_5_0, D3D11)' },
  ];
  const gl = pick(rng, webglOptions);
  return {
    os: 'windows',
    userAgent,
    platform: 'Win32',
    hardwareConcurrency: pick(rng, [4, 8, 8, 12, 16]),
    deviceMemory: pick(rng, [8, 8, 16]),
    languages: pick(rng, LANGUAGE_SETS).slice(),
    screenWidth: s.width,
    screenHeight: s.height,
    availWidth: s.width,
    availHeight: s.height - 48,
    colorDepth: 24,
    devicePixelRatio: s.dpr,
    webglVendor: gl.vendor,
    webglRenderer: gl.renderer,
    timezone: pick(rng, TIMEZONES),
    seed,
    maxTouchPoints: 0,
  };
}

function macosFingerprint(rng: () => number, seed: number): Fingerprint {
  const chromeMajor = 124 + Math.floor(rng() * 8);
  const chromeBuild = 6000 + Math.floor(rng() * 900);
  const chromePatch = Math.floor(rng() * 180);
  const macVersions = ['10_15_7', '13_5', '14_2_1', '14_4', '15_1'];
  const userAgent =
    `Mozilla/5.0 (Macintosh; Intel Mac OS X ${pick(rng, macVersions)}) ` +
    `AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeMajor}.0.${chromeBuild}.${chromePatch} Safari/537.36`;
  const screens = [
    { width: 1440, height: 900, dpr: 2 },
    { width: 1512, height: 982, dpr: 2 },
    { width: 1680, height: 1050, dpr: 2 },
    { width: 1920, height: 1080, dpr: 1 },
    { width: 1728, height: 1117, dpr: 2 },
  ];
  const s = pick(rng, screens);
  const webglOptions = [
    { vendor: 'Google Inc. (Apple)', renderer: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)' },
    { vendor: 'Google Inc. (Apple)', renderer: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)' },
    { vendor: 'Google Inc. (Apple)', renderer: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M3, Unspecified Version)' },
    { vendor: 'Google Inc. (Intel)', renderer: 'ANGLE (Intel, Intel Iris Plus Graphics 655, Unspecified Version)' },
  ];
  const gl = pick(rng, webglOptions);
  return {
    os: 'macos',
    userAgent,
    platform: 'MacIntel',
    hardwareConcurrency: pick(rng, [8, 8, 10, 12]),
    deviceMemory: pick(rng, [8, 8, 16]),
    languages: pick(rng, LANGUAGE_SETS).slice(),
    screenWidth: s.width,
    screenHeight: s.height,
    availWidth: s.width,
    availHeight: s.height - 25,
    colorDepth: 24,
    devicePixelRatio: s.dpr,
    webglVendor: gl.vendor,
    webglRenderer: gl.renderer,
    timezone: pick(rng, TIMEZONES),
    seed,
    maxTouchPoints: 0,
  };
}

/**
 * Generate a fingerprint for `os`. With an explicit seed the result is
 * fully deterministic; without one a fresh random seed is drawn.
 */
export function generateFingerprint(os: OsType, seed?: number): Fingerprint {
  const effectiveSeed = (seed ?? randomSeed()) >>> 0;
  const rng = mulberry32(effectiveSeed ^ hashSeedString(`fp:${os}`));
  switch (os) {
    case 'android-mobile':
      return androidFingerprint(rng, effectiveSeed);
    case 'windows':
      return windowsFingerprint(rng, effectiveSeed);
    case 'macos':
      return macosFingerprint(rng, effectiveSeed);
    default:
      return androidFingerprint(rng, effectiveSeed);
  }
}

export function randomizeFingerprint(os: OsType): Fingerprint {
  return generateFingerprint(os);
}

/**
 * Align a fingerprint to a country identity: timezone and browser
 * languages follow the country (GoLogin-style), while the UA/platform/
 * hardware/WebGL identity stays coherent with the chosen OS. The seed
 * is preserved so canvas/audio noise remains stable for the profile.
 */
export function alignFingerprintToCountry(fp: Fingerprint, country: ProfileCountry): Fingerprint {
  return {
    ...fp,
    timezone: country.timezone,
    languages: [...country.languages],
  };
}
