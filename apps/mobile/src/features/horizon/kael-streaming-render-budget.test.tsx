import { act, render } from '@testing-library/react-native';
import { KaelStreamingText } from './kael-streaming-text';

jest.mock('react-native', () => {
  const actual = jest.requireActual<typeof import('react-native')>('react-native');
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const counter = { renders: 0 };
  const CountedText = (props: Record<string, unknown>) => {
    counter.renders += 1;
    return createElement(actual.Text, props);
  };
  return Object.create(actual, { Text: { value: CountedText, enumerable: true }, counter: { value: counter } });
});

jest.setTimeout(60000);

const paragraph = (index: number) => `Đoạn số ${index} có **chữ đậm**, *chữ nghiêng* và [liên kết](https://nestscout.example/${index}).`;

const textRenders = () => {
  const counter = jest.requireMock<{ counter: { renders: number } }>('react-native').counter;
  counter.renders = 0;
  return { count: () => counter.renders, reset: () => { counter.renders = 0; } };
};

test('while one paragraph grows only the growing paragraph renders, plus the previous one once when it stops being the trimmed tail', async () => {
  const meter = textRenders();
  const finished = Array.from({ length: 40 }, (_, index) => paragraph(index)).join('\n\n');
  const view = await render(<KaelStreamingText text={finished} incomplete/>);
  meter.reset();
  const growing = 'Đoạn đang được gõ dần từng chữ một cho đến khi hết';
  const budgets: number[] = [];
  for (let end = 4; end <= growing.length; end += 4) {
    await view.rerender(<KaelStreamingText text={`${finished}\n\n${growing.slice(0, end)}`} incomplete/>);
    budgets.push(meter.count());
    meter.reset();
  }
  expect(budgets.length).toBeGreaterThan(10);
  expect(Math.max(...budgets.slice(1))).toBeLessThanOrEqual(1);
  expect(budgets[0]).toBeLessThanOrEqual(6);
});

test('re-rendering with identical text and style renders no paragraph', async () => {
  const meter = textRenders();
  const style = { color: 'black' };
  const text = Array.from({ length: 30 }, (_, index) => paragraph(index)).join('\n\n');
  const view = await render(<KaelStreamingText text={text} style={style} incomplete/>);
  meter.reset();
  await view.rerender(<KaelStreamingText text={text} style={style} incomplete/>);
  expect(meter.count()).toBe(0);
});

test('a style change re-renders every paragraph so memoization never pins stale styling', async () => {
  const meter = textRenders();
  const text = Array.from({ length: 12 }, (_, index) => paragraph(index)).join('\n\n');
  const view = await render(<KaelStreamingText text={text} style={{ color: 'black' }} incomplete/>);
  meter.reset();
  await view.rerender(<KaelStreamingText text={text} style={{ color: 'red' }} incomplete/>);
  expect(meter.count()).toBeGreaterThanOrEqual(12);
  expect(JSON.stringify(view.toJSON())).toContain('red');
});

test('completing a reply re-renders only the block whose trimming changed', async () => {
  const meter = textRenders();
  const finished = Array.from({ length: 30 }, (_, index) => paragraph(index)).join('\n\n');
  const text = `${finished}\n\nCuối cùng có [liên kết dang dở`;
  const view = await render(<KaelStreamingText text={text} incomplete/>);
  meter.reset();
  await view.rerender(<KaelStreamingText text={text}/>);
  expect(meter.count()).toBeLessThanOrEqual(1);
});

test('while a reply is revealed only the paragraph being written renders', async () => {
  const text = Array.from({ length: 12 }, (_, index) => paragraph(index)).join('\n\n');
  jest.useFakeTimers({ now: 0 });
  try {
    const meter = textRenders();
    await render(<KaelStreamingText text={text} pace={{ startsAt: 0, onDone: jest.fn() }}/>);
    const budgets: number[] = [];
    for (let step = 0; step < 20; step += 1) {
      meter.reset();
      await act(async () => { await jest.advanceTimersByTimeAsync(84); });
      budgets.push(meter.count());
    }
    expect(Math.max(...budgets)).toBeGreaterThan(0);
    expect(Math.max(...budgets)).toBeLessThanOrEqual(12);
  } finally {
    jest.useRealTimers();
  }
});
