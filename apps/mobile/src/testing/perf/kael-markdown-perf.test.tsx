import { act, render } from '@testing-library/react-native';
import { Profiler, useEffect, useState } from 'react';
import type { ProfilerOnRenderCallback } from 'react';
import { KaelStreamingText, kaelMarkdown } from '@/features/horizon/kael-streaming-text';
import { writePerfResult } from './perf-report';

jest.setTimeout(240_000);

const section = (index: number) => [
  `## Mục ${index}`,
  '',
  `Kael đã kiểm tra **yêu cầu ${index}** và gợi ý các lựa chọn với *giá tham khảo* \`350.000đ\` kèm [liên kết](https://nestscout.example/${index}).`,
  '',
  '- Thợ điện: có mặt trong 60 phút',
  '- Thợ nước: có mặt trong 90 phút',
  '- Thợ điều hòa: lịch trống sáng mai',
  '',
].join('\n');

const reply = (sections: number) => Array.from({ length: sections }, (_, index) => section(index)).join('\n');

let push: (chunk: string) => void = () => undefined;
let commitMs = 0;
let commits = 0;
const onRender: ProfilerOnRenderCallback = (_id, _phase, actual) => { commits += 1; commitMs += actual; };

function Stream() {
  const [text, setText] = useState('');
  useEffect(() => { push = chunk => setText(current => current + chunk); }, []);
  return <Profiler id="md" onRender={onRender}><KaelStreamingText text={text} streaming/></Profiler>;
}

describe('Markdown streaming cost (jest environment, relative only)', () => {
  test.each([2, 10, 40])('parse-only cost for a %i-section reply', sections => {
    const source = reply(sections);
    const runs = 20;
    const started = performance.now();
    for (let index = 0; index < runs; index += 1) kaelMarkdown(source, true);
    const parseMs = (performance.now() - started) / runs;
    writePerfResult(`markdown-parse-${sections}`, { characters: source.length, parseMsPerCall: parseMs });
    expect(parseMs).toBeGreaterThanOrEqual(0);
  });

  test.each([2, 10, 40])('streaming render cost for a %i-section reply', async sections => {
    const source = reply(sections);
    const chunk = 24;
    commitMs = 0;
    commits = 0;
    const view = await render(<Stream/>);
    const ticks = Math.ceil(source.length / chunk);
    const lateStart = Math.floor(ticks * 0.8);
    let lateMs = 0;
    for (let tick = 0; tick < ticks; tick += 1) {
      const before = commitMs;
      await act(async () => { push(source.slice(tick * chunk, (tick + 1) * chunk)); await new Promise(resolve => setTimeout(resolve, 90)); });
      if (tick >= lateStart) lateMs += commitMs - before;
    }
    writePerfResult(`markdown-stream-${sections}`, { characters: source.length, ticks, commits, totalCommitMs: commitMs, lateTickAverageMs: lateMs / (ticks - lateStart) });
    view.unmount();
    expect(commits).toBeGreaterThan(0);
  });
});
