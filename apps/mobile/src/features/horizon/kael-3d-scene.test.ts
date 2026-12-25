import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ExpoWebGLRenderingContext } from 'expo-gl';
import { Platform } from 'react-native';

import { kaelActs } from './kael-3d-acts';
import type { KaelStateName } from './kael-3d-acts';
import { openKaelScene } from './kael-3d-scene';

let mockDrain: () => Promise<void> = () => Promise.resolve();
const mockModel = () => new Uint8Array(readFileSync(join(__dirname, '../../../assets/horizon/kael-model.glb'))).buffer;

jest.mock('../../../assets/horizon/kael-model.glb', () => 1);
jest.mock('expo-asset', () => ({ Asset: { fromModule: () => ({ uri: 'kael', downloadAsync: async () => ({ uri: 'kael', localUri: 'kael' }) }) } }));
jest.mock('expo-file-system', () => ({
  File: class {
    async arrayBuffer() { return mockModel(); }
  },
}));
jest.mock('expo-gl', () => ({ GLView: { takeSnapshotAsync: () => mockDrain() } }));

type Call = 'link' | 'wait' | 'draw' | 'shown';

function fakeContext() {
  const calls: Call[] = [];
  const names: Record<string, number> = {};
  const nameOf = (value: unknown) => Object.keys(names).find(name => names[name] === value) ?? '';
  let made = 1;
  const answers: Record<string, (...values: unknown[]) => unknown> = {
    getExtension: () => null,
    getSupportedExtensions: () => [],
    getContextAttributes: () => ({ alpha: true }),
    getShaderPrecisionFormat: () => ({ precision: 23, rangeMin: 127, rangeMax: 127 }),
    getProgramInfoLog: () => '',
    getShaderInfoLog: () => '',
    getProgramParameter: (_, name) => nameOf(name).startsWith('ACTIVE') ? 3 : true,
    getActiveUniform: (_, index) => ({ name: `uniform${String(index)}`, type: 5126, size: 1 }),
    getActiveAttrib: (_, index) => ({ name: ['position', 'normal', 'uv'][Number(index)], type: 35665, size: 1 }),
    getAttribLocation: () => 1,
    getUniformLocation: () => ({ id: made++ }),
    getParameter: name => nameOf(name) === 'VERSION' ? 'WebGL 2.0' : /BOX|VIEWPORT/.test(nameOf(name)) ? [0, 0, 600, 600] : 16,
  };
  const gl = new Proxy({ drawingBufferWidth: 600, drawingBufferHeight: 600 } as Record<string, unknown>, {
    get(own, key) {
      if (typeof key !== 'string' || key === 'then') return undefined;
      if (key in own) return own[key];
      if (/^[A-Z][A-Z0-9_]*$/.test(key)) return names[key] ??= 100000 + made++;
      return (...values: unknown[]) => {
        if (key === 'linkProgram') calls.push('link');
        if (key.startsWith('draw')) calls.push('draw');
        if (key === 'endFrameEXP') calls.push('shown');
        const answer = answers[key];
        if (answer && key !== 'getContextAttributes') calls.push('wait');
        return answer ? answer(...values) : key.startsWith('create') ? { id: made++ } : undefined;
      };
    },
  });
  return { gl: gl as unknown as ExpoWebGLRenderingContext, calls };
}

const count = (calls: readonly Call[], call: Call) => calls.filter(made => made === call).length;
const options = { reduceMotion: false, onFail: () => undefined, isCurrent: () => true };

let frames: FrameRequestCallback[] = [];
let now = 0;
const passFrames = async (many: number) => {
  for (let index = 0; index < many; index += 1) {
    now += 40;
    for (const frame of frames.splice(0)) frame(now);
    await Promise.resolve();
    await Promise.resolve();
  }
};

beforeEach(() => {
  Platform.OS = 'ios';
  mockDrain = () => Promise.resolve();
  frames = [];
  now = 1000;
  jest.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(frame => frames.push(frame));
  jest.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(() => { frames = []; });
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => { jest.restoreAllMocks(); });

test('no expression makes the app wait for the graphics once Kael is on screen', async () => {
  const { gl, calls } = fakeContext();
  const scene = await openKaelScene(gl, options);
  calls.length = 0;
  scene.setActive(true);
  for (const state of Object.keys(kaelActs) as KaelStateName[]) {
    scene.hold(state);
    await passFrames(40);
  }
  expect(count(calls, 'shown')).toBeGreaterThan(100);
  expect(count(calls, 'wait')).toBe(0);
});

test('the app asks about the shaders of the body only after the graphics have built them', async () => {
  const { gl, calls } = fakeContext();
  const drained: number[] = [];
  mockDrain = async () => { drained.push(calls.length); };
  await openKaelScene(gl, options);
  const body = calls.findIndex((_, index) => calls.slice(index, index + 10).every(call => call === 'link') && index + 10 <= calls.length);
  const asked = calls.indexOf('wait', body);
  expect(body).toBeGreaterThan(-1);
  expect(drained.some(at => at > body && at <= asked)).toBe(true);
});

test('a slow graphics queue skips frames instead of piling them up', async () => {
  const { gl, calls } = fakeContext();
  const scene = await openKaelScene(gl, options);
  let catchUp = () => {};
  mockDrain = () => new Promise(resolve => { catchUp = resolve; });
  scene.setActive(true);
  calls.length = 0;
  await passFrames(30);
  expect(count(calls, 'shown')).toBe(1);
  catchUp();
  await passFrames(30);
  expect(count(calls, 'shown')).toBe(2);
});

test('a view that leaves while Kael is loading is never asked again, because its graphics would not answer', async () => {
  const { gl, calls } = fakeContext();
  await expect(openKaelScene(gl, { ...options, isCurrent: () => false })).rejects.toThrow();
  expect(calls).toEqual([]);

  const late = fakeContext();
  let here = true;
  let left = 0;
  mockDrain = async () => {
    here = false;
    left = count(late.calls, 'wait');
  };
  await expect(openKaelScene(late.gl, { ...options, isCurrent: () => here })).rejects.toThrow();
  expect(count(late.calls, 'wait')).toBe(left);
});
