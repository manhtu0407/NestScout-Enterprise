import { fireEvent, render, screen } from '@testing-library/react-native';
import { BottomNavBar } from './bottom-nav-bar';

describe('BottomNavBar', () => {
  it('renders three iOS-style tabs with the active tab selected', async () => {
    const onSelectTab = jest.fn();
    await render(<BottomNavBar activeTab="home" onSelectTab={onSelectTab} />);

    expect(screen.getByTestId('bottom-nav-bar')).toBeTruthy();
    expect(screen.getByTestId('bottom-nav-tab-home').props.accessibilityState).toEqual({ selected: true });
    expect(screen.getByTestId('bottom-nav-tab-activity').props.accessibilityState).toEqual({ selected: false });
    expect(screen.getByTestId('bottom-nav-tab-services').props.accessibilityState).toEqual({ selected: false });
  });

  it('calls onSelectTab when switching tabs', async () => {
    const onSelectTab = jest.fn();
    await render(<BottomNavBar activeTab="home" onSelectTab={onSelectTab} />);

    await fireEvent.press(screen.getByTestId('bottom-nav-tab-activity'));
    expect(onSelectTab).toHaveBeenCalledWith('activity');

    await fireEvent.press(screen.getByTestId('bottom-nav-tab-services'));
    expect(onSelectTab).toHaveBeenCalledWith('services');
  });
});
