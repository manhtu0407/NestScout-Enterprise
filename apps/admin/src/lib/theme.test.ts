import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { initialThemeScript, themeStorageKey } from './theme.ts';

test('Admin applies only explicit saved preferences before hydration', () => {
  for (const value of ['light', 'dark', 'system', 'invalid', null]) {
    const classes: string[] = [];
    runInNewContext(initialThemeScript, {
      localStorage: { getItem: (key: string) => key === themeStorageKey ? value : null },
      document: { documentElement: { classList: { add: (name: string) => classes.push(name) } } },
    });
    assert.deepEqual(classes, value === 'light' || value === 'dark' ? [value] : []);
  }
});
