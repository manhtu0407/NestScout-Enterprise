import { act, render } from '@testing-library/react-native';
import { Profiler, useEffect, useState } from 'react';
import type { ProfilerOnRenderCallback } from 'react';
import { KaelStreamingText, kaelMarkdown } from '@/features/horizon/kael-streaming-text';
import { horizonLayout } from '@/theme/layout';
import { perfReportingEnabled, writePerfResult } from './perf-report';

if (perfReportingEnabled) jest.setTimeout(240_000);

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
const onRender: ProfilerOnRenderCallback = (_id, _phase, actual) => {
  commits += 1;
  if (perfReportingEnabled) commitMs += actual;
};

function Stream() {
  const [text, setText] = useState('');
  useEffect(() => { push = chunk => setText(current => current + chunk); }, []);
  return <Profiler id="md" onRender={onRender}><KaelStreamingText text={text} streaming/></Profiler>;
}

describe('Markdown streaming at increasing reply lengths', () => {
  test.each([2, 10, 40])('parses all headings in a %i-section reply', sections => {
    const source = reply(sections);
    expect(kaelMarkdown(source, true).filter(token => token.type === 'heading_open')).toHaveLength(sections);
    if (!perfReportingEnabled) return;
    const runs = 20;
    const started = performance.now();
    for (let index = 0; index < runs; index += 1) kaelMarkdown(source, true);
    const parseMs = (performance.now() - started) / runs;
    writePerfResult(`markdown-parse-${sections}`, { characters: source.length, parseMsPerCall: parseMs });
    expect(parseMs).toBeGreaterThanOrEqual(0);
  });

  test.each([2, 10, 40])('streams from first to last heading in a %i-section reply', async sections => {
    const source = reply(sections);
    const chunk = 24;
    commitMs = 0;
    commits = 0;
    if (!perfReportingEnabled) jest.useFakeTimers();
    const ticks = Math.ceil(source.length / chunk);
    const lateStart = Math.floor(ticks * 0.8);
    let lateMs = 0;
    try {
      const view = await render(<Stream/>);
      try {
        for (let tick = 0; tick < ticks; tick += 1) {
          const before = commitMs;
          await act(async () => { push(source.slice(tick * chunk, (tick + 1) * chunk)); });
          await act(async () => {
            if (perfReportingEnabled) await new Promise(resolve => setTimeout(resolve, 90));
            else await jest.advanceTimersByTimeAsync(horizonLayout.kaelRichReply.refreshMs);
          });
          if (perfReportingEnabled && tick >= lateStart) lateMs += commitMs - before;
        }
        expect(commits).toBeGreaterThan(0);
        expect(view.getByText('Mục 0')).toBeTruthy();
        expect(view.getByText(`Mục ${sections - 1}`)).toBeTruthy();
        if (perfReportingEnabled) {
          writePerfResult(`markdown-stream-${sections}`, { characters: source.length, ticks, commits, totalCommitMs: commitMs, lateTickAverageMs: lateMs / (ticks - lateStart) });
        }
      } finally {
        await view.unmount();
      }
    } finally {
      if (!perfReportingEnabled) jest.useRealTimers();
    }
  });
});
