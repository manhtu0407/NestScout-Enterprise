const mic = { quietDecibels: -48, fullDecibels: -12, floor: 0.12, windowSize: 1024, intervalMillis: 60 } as const;

const phoneBrowser = /Android|iPhone|iPad|iPod/;

type MicStream = { getTracks: () => readonly { stop: () => void }[] };

type MicAnalyser = { fftSize: number; getFloatTimeDomainData: (target: Float32Array<ArrayBuffer>) => void };

type MicContext = {
  createAnalyser: () => MicAnalyser;
  createMediaStreamSource: (stream: MicStream) => { connect: (target: MicAnalyser) => unknown };
  resume: () => Promise<unknown>;
  close: () => Promise<unknown>;
};

type MicHost = {
  navigator?: { userAgent?: string; maxTouchPoints?: number; mediaDevices?: { getUserMedia?: (constraints: { audio: true }) => Promise<MicStream> } };
  AudioContext?: new () => MicContext;
};

export function micLevel(rms: number): number {
  if (rms <= 0) return 0;
  const decibels = 20 * Math.log10(rms);
  if (decibels <= mic.quietDecibels) return 0;
  return Math.min(1, mic.floor + (1 - mic.floor) * (decibels - mic.quietDecibels) / (mic.fullDecibels - mic.quietDecibels));
}

function isPhoneBrowser(userAgent: string, touchPoints: number): boolean {
  return phoneBrowser.test(userAgent) || (userAgent.includes('Macintosh') && touchPoints > 1);
}

function browserMicHost(): MicHost {
  return { navigator: globalThis.navigator, AudioContext: globalThis.AudioContext } as unknown as MicHost;
}

export function startWebMicLevel(onLevel: (level: number) => void, host: MicHost = browserMicHost()): (() => void) | null {
  const devices = host.navigator?.mediaDevices;
  const Context = host.AudioContext;
  if (!Context || !devices?.getUserMedia || isPhoneBrowser(host.navigator?.userAgent ?? '', host.navigator?.maxTouchPoints ?? 0)) return null;
  let context: MicContext;
  try {
    context = new Context();
  } catch {
    return null;
  }
  let released = false;
  let stream: MicStream | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  const closeTracks = (target: MicStream) => { for (const track of target.getTracks()) track.stop(); };
  const release = () => {
    if (released) return;
    released = true;
    if (timer !== null) clearInterval(timer);
    if (stream !== null) closeTracks(stream);
    void context.close().catch(() => undefined);
  };
  const measure = (opened: MicStream) => {
    if (released) {
      closeTracks(opened);
      return;
    }
    stream = opened;
    const analyser = context.createAnalyser();
    analyser.fftSize = mic.windowSize;
    context.createMediaStreamSource(opened).connect(analyser);
    const samples = new Float32Array(mic.windowSize);
    timer = setInterval(() => {
      analyser.getFloatTimeDomainData(samples);
      onLevel(micLevel(Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length)));
    }, mic.intervalMillis);
  };
  void context.resume().catch(() => undefined);
  devices.getUserMedia({ audio: true }).then(measure).catch(release);
  return release;
}
