import { Platform } from 'react-native';

import { ExpoSpeechRecognitionModule, clearSpeechListeners, emitSpeechEvent } from '@/testing/expo-speech-recognition';

import { appendTranscript, failureForCode, joinUtterances, startVoiceInput, voiceInputAvailable, voiceLanguage } from './voice-input';

const module = jest.mocked(ExpoSpeechRecognitionModule);

const mockReleaseMeter = jest.fn();
const mockStartMeter = jest.fn<(() => void) | null, [(level: number) => void]>(() => mockReleaseMeter);

jest.mock('./web-mic-level', () => ({ startWebMicLevel: (onLevel: (level: number) => void) => mockStartMeter(onLevel) }));

function handlers() {
  return { onTranscript: jest.fn(), onEnd: jest.fn(), onFailure: jest.fn() };
}

beforeEach(() => {
  clearSpeechListeners();
  module.isRecognitionAvailable.mockReturnValue(true);
  module.requestPermissionsAsync.mockResolvedValue({ granted: true });
  module.start.mockReset();
  mockStartMeter.mockClear();
  mockReleaseMeter.mockClear();
});

test('reports unavailable recognition without asking for permission', async () => {
  module.isRecognitionAvailable.mockReturnValue(false);
  const target = handlers();
  expect(voiceInputAvailable()).toBe(false);
  expect(await startVoiceInput(target)).toBeNull();
  expect(target.onFailure).toHaveBeenCalledWith('unsupported');
  expect(module.requestPermissionsAsync).not.toHaveBeenCalled();
  expect(module.start).not.toHaveBeenCalled();
});

test('treats a throwing availability probe as unavailable', () => {
  module.isRecognitionAvailable.mockImplementation(() => { throw new Error('native'); });
  expect(voiceInputAvailable()).toBe(false);
});

test('stops at a denied permission and never starts listening', async () => {
  module.requestPermissionsAsync.mockResolvedValue({ granted: false });
  const target = handlers();
  expect(await startVoiceInput(target)).toBeNull();
  expect(target.onFailure).toHaveBeenCalledWith('permission');
  expect(module.start).not.toHaveBeenCalled();
});

test('listens in Vietnamese with interim results and returns the latest transcript on end', async () => {
  const target = handlers();
  const session = await startVoiceInput(target);
  expect(session).not.toBeNull();
  expect(module.start).toHaveBeenCalledWith(expect.objectContaining({ lang: voiceLanguage, interimResults: true }));
  emitSpeechEvent('result', { isFinal: false, results: [{ transcript: 'nhà mình' }] });
  emitSpeechEvent('result', { isFinal: true, results: [{ transcript: 'nhà mình bị rò nước' }] });
  emitSpeechEvent('end', null);
  expect(target.onTranscript).toHaveBeenLastCalledWith('nhà mình bị rò nước');
  expect(target.onEnd).toHaveBeenCalledWith('nhà mình bị rò nước');
});

test('keeps every finalized utterance of a continuous session and the phrase still being spoken', async () => {
  const target = handlers();
  await startVoiceInput(target);
  emitSpeechEvent('result', { isFinal: true, results: [{ transcript: 'vòi nước bị rò' }] });
  emitSpeechEvent('result', { isFinal: false, results: [{ transcript: 'cần thợ' }] });
  expect(target.onTranscript).toHaveBeenLastCalledWith('vòi nước bị rò cần thợ');
  emitSpeechEvent('result', { isFinal: true, results: [{ transcript: 'cần thợ đến sớm' }] });
  emitSpeechEvent('end', null);
  expect(target.onEnd).toHaveBeenCalledWith('vòi nước bị rò cần thợ đến sớm');
  expect(joinUtterances([' a ', '', 'b'])).toBe('a b');
});

test('end is delivered once and stops listening for later events', async () => {
  const target = handlers();
  await startVoiceInput(target);
  emitSpeechEvent('end', null);
  emitSpeechEvent('end', null);
  emitSpeechEvent('result', { isFinal: true, results: [{ transcript: 'muộn' }] });
  expect(target.onEnd).toHaveBeenCalledTimes(1);
  expect(target.onTranscript).not.toHaveBeenCalled();
});

test('forwards stop and abort to the recogniser', async () => {
  const session = await startVoiceInput(handlers());
  session?.stop();
  session?.abort();
  expect(module.stop).toHaveBeenCalledTimes(1);
  expect(module.abort).toHaveBeenCalledTimes(1);
});

test('a start that throws is reported and leaves no listeners behind', async () => {
  module.start.mockImplementation(() => { throw new Error('busy'); });
  const target = handlers();
  expect(await startVoiceInput(target)).toBeNull();
  expect(target.onFailure).toHaveBeenCalledWith('failed');
  emitSpeechEvent('end', null);
  expect(target.onEnd).not.toHaveBeenCalled();
});

test('maps recogniser error codes and ignores the user’s own abort', async () => {
  const target = handlers();
  await startVoiceInput(target);
  emitSpeechEvent('error', { error: 'aborted', message: '' });
  expect(target.onFailure).not.toHaveBeenCalled();
  emitSpeechEvent('error', { error: 'no-speech', message: '' });
  expect(target.onFailure).toHaveBeenCalledWith('no-speech');
  expect(failureForCode('not-allowed')).toBe('permission');
  expect(failureForCode('service-not-allowed')).toBe('permission');
  expect(failureForCode('language-not-supported')).toBe('unsupported');
  expect(failureForCode('speech-timeout')).toBe('no-speech');
  expect(failureForCode('network')).toBe('network');
  expect(failureForCode('interrupted')).toBe('interrupted');
  expect(failureForCode('audio-capture')).toBe('failed');
});

describe('appendTranscript', () => {
  it.each([
    ['', 'xin chào', 'xin chào'],
    ['   ', 'xin chào', 'xin chào'],
    ['Kael ơi,', 'mình cần thợ', 'Kael ơi, mình cần thợ'],
    ['Kael ơi,  \n', ' mình cần thợ ', 'Kael ơi, mình cần thợ'],
    ['giữ nguyên', '   ', 'giữ nguyên'],
  ])('joins %j and %j into %j', (current, spoken, expected) => {
    expect(appendTranscript(current, spoken)).toBe(expected);
  });
});

test('on a phone the microphone loudness says when someone is speaking', async () => {
  const onActivity = jest.fn();
  await startVoiceInput({ ...handlers(), onActivity });
  expect(module.start).toHaveBeenCalledWith(expect.objectContaining({ volumeChangeEventOptions: { enabled: true, intervalMillis: 100 } }));
  for (const value of [-2, 0, 1]) emitSpeechEvent('volumechange', { value });
  expect(onActivity.mock.calls).toEqual([[0], [0], [0]]);
  emitSpeechEvent('volumechange', { value: 3 });
  emitSpeechEvent('volumechange', { value: 10 });
  const [soft, loud] = onActivity.mock.calls.slice(3).map(call => call[0] as number);
  expect(soft).toBeGreaterThanOrEqual(0.3);
  expect(soft).toBeLessThan(0.7);
  expect(loud).toBe(1);
});

test('on a phone a late transcript does not count as speaking', async () => {
  const onActivity = jest.fn();
  await startVoiceInput({ ...handlers(), onActivity });
  emitSpeechEvent('result', { isFinal: false, results: [{ transcript: 'nhà mình' }] });
  expect(onActivity).not.toHaveBeenCalled();
});

test('on the web the wave follows the real microphone loudness once it is measured', async () => {
  const replaced = jest.replaceProperty(Platform, 'OS', 'web');
  try {
    const onActivity = jest.fn();
    await startVoiceInput({ ...handlers(), onActivity });
    expect(mockStartMeter).toHaveBeenCalledTimes(1);
    const measure = mockStartMeter.mock.calls[0]![0];
    measure(0);
    emitSpeechEvent('speechstart', null);
    measure(0.31);
    measure(0.72);
    emitSpeechEvent('result', { isFinal: false, results: [{ transcript: 'nhà mình' }] });
    emitSpeechEvent('speechend', null);
    measure(0);
    expect(onActivity.mock.calls).toEqual([[0.8], [0.31], [0.72], [0]]);
  } finally {
    replaced.restore();
  }
});

test.each(['stop', 'abort'] as const)('on the web %s releases the loudness microphone', async action => {
  const replaced = jest.replaceProperty(Platform, 'OS', 'web');
  try {
    const session = await startVoiceInput({ ...handlers(), onActivity: jest.fn() });
    expect(mockReleaseMeter).not.toHaveBeenCalled();
    session?.[action]();
    expect(mockReleaseMeter).toHaveBeenCalledTimes(1);
    emitSpeechEvent('end', null);
    expect(mockReleaseMeter).toHaveBeenCalledTimes(1);
  } finally {
    replaced.restore();
  }
});

test('on the web the loudness microphone is released when listening ends by itself or cannot start', async () => {
  const replaced = jest.replaceProperty(Platform, 'OS', 'web');
  try {
    await startVoiceInput({ ...handlers(), onActivity: jest.fn() });
    emitSpeechEvent('end', null);
    expect(mockReleaseMeter).toHaveBeenCalledTimes(1);
    module.start.mockImplementation(() => { throw new Error('busy'); });
    await startVoiceInput({ ...handlers(), onActivity: jest.fn() });
    expect(mockStartMeter).toHaveBeenCalledTimes(1);
  } finally {
    replaced.restore();
  }
});

test('a phone measures loudness itself and opens no second microphone', async () => {
  await startVoiceInput({ ...handlers(), onActivity: jest.fn() });
  expect(mockStartMeter).not.toHaveBeenCalled();
});

test('without a measurable microphone the web follows when speech is heard', async () => {
  const replaced = jest.replaceProperty(Platform, 'OS', 'web');
  try {
    const onActivity = jest.fn();
    await startVoiceInput({ ...handlers(), onActivity });
    emitSpeechEvent('speechstart', null);
    emitSpeechEvent('result', { isFinal: false, results: [{ transcript: 'nhà mình' }] });
    emitSpeechEvent('speechend', null);
    const levels = onActivity.mock.calls.map(call => call[0] as number);
    expect(levels).toHaveLength(3);
    expect(levels[0]).toBeGreaterThan(0);
    expect(levels[1]).toBeGreaterThan(0);
    expect(levels[2]).toBe(0);
  } finally {
    replaced.restore();
  }
});
