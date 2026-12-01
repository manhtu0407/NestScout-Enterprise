import { Platform } from 'react-native';

import { hiddenScrollbarRules, hideWebScrollbars } from './web-scrollbars';

const originalOs = Platform.OS;
const originalDocument = Reflect.get(globalThis, 'document');

function fakeDocument() {
  const styles: { id: string; textContent: string }[] = [];
  Reflect.set(globalThis, 'document', {
    getElementById: (id: string) => styles.find(style => style.id === id) ?? null,
    createElement: () => ({ id: '', textContent: '' }),
    head: { appendChild: (style: { id: string; textContent: string }) => styles.push(style) },
  });
  return styles;
}

afterEach(() => {
  Platform.OS = originalOs;
  Reflect.set(globalThis, 'document', originalDocument);
});

test('adds one rule on web that hides scrollbars without disabling scrolling', () => {
  Platform.OS = 'web';
  const styles = fakeDocument();
  hideWebScrollbars();
  hideWebScrollbars();
  expect(styles.map(style => style.textContent)).toEqual([hiddenScrollbarRules]);
  expect(hiddenScrollbarRules).not.toMatch(/overflow/);
});

test('leaves native platforms alone', () => {
  Platform.OS = 'ios';
  const styles = fakeDocument();
  hideWebScrollbars();
  expect(styles).toEqual([]);
});
