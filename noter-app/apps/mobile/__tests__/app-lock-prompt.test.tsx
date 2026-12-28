import React from 'react';
import { AppState } from 'react-native';
import renderer, { act } from 'react-test-renderer';

const mockAuthenticate = jest.fn();
const mockEnrolled = jest.fn();
const mockTiming = { value: 'immediate' };
const mockStore = { setSecurityLocked: jest.fn().mockResolvedValue(undefined), relockProtectedFolders: jest.fn() };

jest.mock('expo-local-authentication', () => ({
  AuthenticationType: { FINGERPRINT: 1, FACIAL_RECOGNITION: 2 },
  hasHardwareAsync: jest.fn(async () => true),
  isEnrolledAsync: () => mockEnrolled(),
  supportedAuthenticationTypesAsync: jest.fn(async () => [1]),
  authenticateAsync: (...args: unknown[]) => mockAuthenticate(...args),
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async (key: string) => (key === 'lockTiming' ? mockTiming.value : null)),
}));
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: { getItem: jest.fn(async () => null), setItem: jest.fn(async () => undefined) },
}));
jest.mock('@/stores/useStore', () => ({ useStore: (selector: any) => selector(mockStore) }));
jest.mock('react-native-paper', () => {
  const React = require('react');
  const host = (name: string) => (props: any) => React.createElement(name, props, props.children);
  return { Button: host('Button'), Text: host('Text'), Surface: host('Surface'), useTheme: () => ({ colors: {} }) };
});

import { AppLock } from '../components/AppLock';

let tree: renderer.ReactTestRenderer;
let emit: (state: string) => void;
const originalState = AppState.currentState;

const advance = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
const go = async (state: string) => {
  await act(async () => {
    (AppState as any).currentState = state;
    emit(state);
    await jest.advanceTimersByTimeAsync(0);
  });
};
const mount = async () => {
  await act(async () => { tree = renderer.create(<AppLock>{React.createElement('Secret')}</AppLock>); });
  await advance(600);
};
const unlocked = () => tree.root.findAllByType('Secret' as any).length === 1;

beforeEach(() => {
  jest.useFakeTimers();
  mockAuthenticate.mockReset().mockResolvedValue({ success: false, error: 'user_cancel' });
  mockEnrolled.mockReset().mockResolvedValue(true);
  mockTiming.value = 'immediate';
  (AppState as any).currentState = 'active';
  const listeners = new Set<(state: any) => void>();
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_type: string, fn: any) => {
    listeners.add(fn);
    return { remove: () => listeners.delete(fn) };
  }) as any);
  emit = (state) => [...listeners].forEach((fn) => fn(state));
});
afterEach(() => {
  act(() => tree.unmount());
  jest.restoreAllMocks();
  jest.useRealTimers();
  (AppState as any).currentState = originalState;
});

it('opens the system prompt on cold start without a button press', async () => {
  mockAuthenticate.mockResolvedValue({ success: true });
  await mount();
  expect(mockAuthenticate).toHaveBeenCalledTimes(1);
  expect(unlocked()).toBe(true);
});

it('opens the prompt again when the user returns to an app that is still locked', async () => {
  await mount();
  await go('background');
  await advance(5000);
  await go('active');
  expect(mockAuthenticate).toHaveBeenCalledTimes(2);
  expect(unlocked()).toBe(false);
});

it('opens the prompt when returning locks an unlocked app', async () => {
  mockAuthenticate.mockResolvedValueOnce({ success: true });
  await mount();
  expect(unlocked()).toBe(true);
  await go('background');
  await advance(5000);
  await go('active');
  expect(mockAuthenticate).toHaveBeenCalledTimes(2);
  expect(unlocked()).toBe(false);
});

it('waits for the foreground when the app starts in the background', async () => {
  (AppState as any).currentState = 'background';
  await mount();
  expect(mockAuthenticate).not.toHaveBeenCalled();
  await go('active');
  expect(mockAuthenticate).toHaveBeenCalledTimes(1);
});

it.each([true, false])('does not reopen or relock when the prompt itself caused the transition (success: %s)', async (success) => {
  let settle!: (value: any) => void;
  mockAuthenticate.mockReturnValue(new Promise((resolve) => { settle = resolve; }));
  await mount();
  await go('inactive');
  await act(async () => { settle(success ? { success } : { success, error: 'user_cancel' }); });
  await go('active');
  await advance(2000);
  expect(mockAuthenticate).toHaveBeenCalledTimes(1);
  expect(unlocked()).toBe(success);
});

it('still locks when the user really leaves after unlocking during an inactive transition', async () => {
  let settle!: (value: any) => void;
  mockAuthenticate.mockReturnValueOnce(new Promise((resolve) => { settle = resolve; }));
  await mount();
  await go('inactive');
  await act(async () => { settle({ success: true }); });
  await go('background');
  await advance(5000);
  await go('active');
  expect(unlocked()).toBe(false);
  expect(mockAuthenticate).toHaveBeenCalledTimes(2);
});
