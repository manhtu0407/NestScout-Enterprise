import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ScrollView, View } from 'react-native';

import { GuidedScrollView, OnboardingTargetsProvider, useOnboardingTarget, useOnboardingTargets, type OnboardingTargetId, type OnboardingTargets } from './onboarding-targets';

const measure = jest.fn();

beforeAll(() => {
  Object.assign(View.prototype, { measureInWindow: measure });
});

beforeEach(() => {
  measure.mockReset();
  measure.mockImplementation((callback: (x: number, y: number, width: number, height: number) => void) => callback(10, 20, 100, 50));
});

function Target({ id, testID }: { id: OnboardingTargetId; testID: string }) {
  return <View {...useOnboardingTarget(id)} testID={testID}/>;
}

function Probe({ onTargets }: { onTargets: (targets: OnboardingTargets | null) => void }) {
  onTargets(useOnboardingTargets());
  return null;
}

test('targets report what is on screen and where', async () => {
  let targets: OnboardingTargets | null = null;
  await render(<OnboardingTargetsProvider><Probe onTargets={value => { targets = value; }}/><Target id="composer" testID="a"/><Target id="menu" testID="b"/></OnboardingTargetsProvider>);
  const current = targets as OnboardingTargets | null;
  expect(current?.has('composer')).toBe(true);
  expect(current?.has('attach')).toBe(false);
  expect(current?.has('menu')).toBe(true);
  expect(await current?.measure('menu')).toEqual({ x: 10, y: 20, width: 100, height: 50 });
  expect(await current?.measure('attach')).toBeNull();
});

test('a control that leaves the screen stops being a target', async () => {
  let targets: OnboardingTargets | null = null;
  const tree = (withMenu: boolean) => <OnboardingTargetsProvider><Probe onTargets={value => { targets = value; }}/><Target id="composer" testID="a"/>{withMenu && <Target id="menu" testID="b"/>}</OnboardingTargetsProvider>;
  const view = await render(tree(true));
  expect((targets as OnboardingTargets | null)?.has('menu')).toBe(true);
  await act(async () => { view.rerender(tree(false)); });
  expect((targets as OnboardingTargets | null)?.has('menu')).toBe(false);
});

test('a guided list scrolls on from where the person left it, and a screen without one says it cannot', async () => {
  const scrollTo = jest.spyOn(ScrollView.prototype as unknown as { scrollTo: (to: unknown) => void }, 'scrollTo').mockImplementation(() => undefined);
  let targets: OnboardingTargets | null = null;
  const onScroll = jest.fn();
  const tree = (withList: boolean) => <OnboardingTargetsProvider><Probe onTargets={value => { targets = value; }}/>{withList && <GuidedScrollView testID="list" onScroll={onScroll}><View/></GuidedScrollView>}</OnboardingTargetsProvider>;
  const view = await render(tree(true));
  await fireEvent.scroll(screen.getByTestId('list'), { nativeEvent: { contentOffset: { x: 0, y: 120 } } });
  expect(onScroll).toHaveBeenCalledTimes(1);
  expect((targets as OnboardingTargets | null)?.scrollBy(200)).toBe(true);
  expect(scrollTo).toHaveBeenLastCalledWith({ y: 320, animated: true });
  await view.rerender(tree(false));
  expect((targets as OnboardingTargets | null)?.scrollBy(200)).toBe(false);
});
