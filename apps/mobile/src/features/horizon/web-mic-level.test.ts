import { micLevel, startWebMicLevel } from './web-mic-level';

type Track = { stop: jest.Mock };

function fakeAudio({ amplitude = 0.2, permission = true }: { amplitude?: number; permission?: boolean } = {}) {
  const track: Track = { stop: jest.fn() };
  const close = jest.fn(async () => undefined);
  const resume = jest.fn(async () => undefined);
  const heard = { amplitude };
  const getUserMedia = jest.fn(async () => {
    if (!permission) throw new Error('NotAllowedError');
    return { getTracks: () => [track] };
  });
  class FakeContext {
    createAnalyser() {
      return {
        fftSize: 2048,
        getFloatTimeDomainData: (target: Float32Array) => { target.forEach((_, index) => { target[index] = index % 2 === 0 ? heard.amplitude : -heard.amplitude; }); },
      };
    }
    createMediaStreamSource() { return { connect: jest.fn() }; }
    resume = resume;
    close = close;
  }
  const host = { navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', mediaDevices: { getUserMedia } }, AudioContext: FakeContext };
  return { host, track, close, resume, getUserMedia, heard };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

const settle = async () => { for (let turn = 0; turn < 5; turn += 1) await Promise.resolve(); };

test('silence and room noise read as zero, louder voices read higher, up to one', () => {
  expect(micLevel(0)).toBe(0);
  expect(micLevel(0.002)).toBe(0);
  const soft = micLevel(0.02);
  const clear = micLevel(0.08);
  expect(soft).toBeGreaterThan(0);
  expect(clear).toBeGreaterThan(soft);
  expect(clear).toBeLessThan(1);
  expect(micLevel(0.5)).toBe(1);
});

test('reports the loudness the microphone really picks up as it changes', async () => {
  const audio = fakeAudio({ amplitude: 0.02 });
  const onLevel = jest.fn();
  const stop = startWebMicLevel(onLevel, audio.host);
  await settle();
  expect(audio.getUserMedia).toHaveBeenCalledWith({ audio: true });
  expect(audio.resume).toHaveBeenCalled();
  jest.advanceTimersByTime(60);
  audio.heard.amplitude = 0.3;
  jest.advanceTimersByTime(60);
  audio.heard.amplitude = 0;
  jest.advanceTimersByTime(60);
  const levels = onLevel.mock.calls.map(call => call[0] as number);
  expect(levels).toHaveLength(3);
  expect(levels[0]).toBeGreaterThan(0);
  expect(levels[1]).toBeGreaterThan(levels[0]!);
  expect(levels[2]).toBe(0);
  stop?.();
});

test('stopping releases the microphone and sends nothing more', async () => {
  const audio = fakeAudio();
  const onLevel = jest.fn();
  const stop = startWebMicLevel(onLevel, audio.host);
  await settle();
  jest.advanceTimersByTime(60);
  stop?.();
  stop?.();
  jest.advanceTimersByTime(600);
  expect(onLevel).toHaveBeenCalledTimes(1);
  expect(audio.track.stop).toHaveBeenCalledTimes(1);
  expect(audio.close).toHaveBeenCalledTimes(1);
});

test('stopping before the microphone opens still releases it', async () => {
  const audio = fakeAudio();
  const onLevel = jest.fn();
  const stop = startWebMicLevel(onLevel, audio.host);
  stop?.();
  await settle();
  jest.advanceTimersByTime(600);
  expect(onLevel).not.toHaveBeenCalled();
  expect(audio.track.stop).toHaveBeenCalledTimes(1);
  expect(audio.close).toHaveBeenCalledTimes(1);
});

test('a refused microphone closes the audio context and reports nothing', async () => {
  const audio = fakeAudio({ permission: false });
  const onLevel = jest.fn();
  startWebMicLevel(onLevel, audio.host);
  await settle();
  jest.advanceTimersByTime(600);
  expect(onLevel).not.toHaveBeenCalled();
  expect(audio.close).toHaveBeenCalledTimes(1);
});

test.each([
  'Mozilla/5.0 (Linux; Android 15; Pixel 9) Mobile',
  'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)',
])('leaves the microphone to speech recognition on a phone browser: %s', userAgent => {
  const audio = fakeAudio();
  expect(startWebMicLevel(jest.fn(), { ...audio.host, navigator: { ...audio.host.navigator, userAgent } })).toBeNull();
  expect(audio.getUserMedia).not.toHaveBeenCalled();
});

test('treats an iPad that presents itself as a Mac as a phone browser', () => {
  const audio = fakeAudio();
  expect(startWebMicLevel(jest.fn(), { ...audio.host, navigator: { ...audio.host.navigator, userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 5 } })).toBeNull();
  expect(audio.getUserMedia).not.toHaveBeenCalled();
});

test('does nothing where the browser cannot measure sound', () => {
  const audio = fakeAudio();
  expect(startWebMicLevel(jest.fn(), { navigator: audio.host.navigator })).toBeNull();
  expect(startWebMicLevel(jest.fn(), { AudioContext: audio.host.AudioContext })).toBeNull();
  expect(audio.getUserMedia).not.toHaveBeenCalled();
});
