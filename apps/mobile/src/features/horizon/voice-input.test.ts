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

test('reports unavailable recognition without asking for permission, and a throwing availability probe is unavailable', async () => {
  module.isRecognitionAvailable.mockReturnValue(false);
  const target = handlers();
  expect(voiceInputAvailable()).toBe(false);
  expect(await startVoiceInput(target)).toBeNull();
  expect(target.onFailure).toHaveBeenCalledWith('unsupported');
  expect(module.requestPermissionsAsync).not.toHaveBeenCalled();
  expect(module.start).not.toHaveBeenCalled();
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

test('appendTranscript trims both sides into one space and keeps the field when nothing was heard', () => {
  expect(appendTranscript('   ', 'xin chào')).toBe('xin chào');
  expect(appendTranscript('Kael ơi,  \n', ' mình cần thợ ')).toBe('Kael ơi, mình cần thợ');
  expect(appendTranscript('giữ nguyên', '   ')).toBe('giữ nguyên');
});

test('on a phone the recogniser loudness alone says when someone is speaking, with no second microphone', async () => {
  const onActivity = jest.fn();
  await startVoiceInput({ ...handlers(), onActivity });
  expect(mockStartMeter).not.toHaveBeenCalled();
  emitSpeechEvent('result', { isFinal: false, results: [{ transcript: 'nhà mình' }] });
  expect(onActivity).not.toHaveBeenCalled();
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

test('on the web stop and abort each release the loudness microphone once', async () => {
  const replaced = jest.replaceProperty(Platform, 'OS', 'web');
  try {
    const stopped = await startVoiceInput({ ...handlers(), onActivity: jest.fn() });
    expect(mockReleaseMeter).not.toHaveBeenCalled();
    stopped?.stop();
    expect(mockReleaseMeter).toHaveBeenCalledTimes(1);
    emitSpeechEvent('end', null);
    expect(mockReleaseMeter).toHaveBeenCalledTimes(1);
    clearSpeechListeners();
    const aborted = await startVoiceInput({ ...handlers(), onActivity: jest.fn() });
    expect(mockReleaseMeter).toHaveBeenCalledTimes(1);
    aborted?.abort();
    expect(mockReleaseMeter).toHaveBeenCalledTimes(2);
    emitSpeechEvent('end', null);
    expect(mockReleaseMeter).toHaveBeenCalledTimes(2);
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
