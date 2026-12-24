import { readFileSync } from 'node:fs';
import path from 'node:path';
import { render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { horizonColors } from '@/theme/palette';

import { KaelHazardReply, kaelHazardReply } from './kael-hazard-reply';

const kernel = path.resolve(__dirname, '../../../../../services/kael-core/durable/src');
const written = (file: string, opening: string) => {
  const source = readFileSync(path.join(kernel, file), 'utf8');
  const literal = source.slice(source.indexOf(`"${opening}`)).match(/^"(?:[^"\\]|\\.)*"/)?.[0] ?? '""';
  return JSON.parse(literal) as string;
};
const danger = written('domain_contract.rs', 'Hãy giữ khoảng cách');

test.each([
  ['an outlet', written('domain_contract.rs', 'Hãy tránh xa ổ cắm')],
  ['any other danger', danger],
  ['a danger seen in a photo', written('photo_step.rs', '{} Ảnh của bạn đã được giữ lại.').replace('{}', danger)],
])('the warning the backend writes for %s leads in red and keeps every instruction in order', async (_, text) => {
  const reply = kaelHazardReply(text);
  expect(reply).not.toBeNull();
  await render(<KaelHazardReply reply={reply!} style={undefined}/>);
  const warning = screen.getByRole('header');
  expect(StyleSheet.flatten(warning.props.style).color).toBe(horizonColors.kaelReply.danger);
  const shown = [warning.props.children, ...reply!.actions, reply!.afterwards.join(' ')];
  for (const sentence of shown) expect(screen.getByText(sentence)).toBeTruthy();
  expect(shown.join(' ')).toBe(text);
});

test('a reply that only resembles a warning is not shown as one', () => {
  expect(kaelHazardReply(danger.slice(0, -20))).toBeNull();
  expect(kaelHazardReply(`Kael trích lại: ${danger}`)).toBeNull();
});
