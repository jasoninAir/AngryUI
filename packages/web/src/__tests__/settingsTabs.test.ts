import { describe, expect, it } from 'vitest';
import { useAppStore } from '../stores/appStore';

describe('settings branches', () => {
  it('starts on the general branch', () => {
    expect(useAppStore.getState().settingsTab).toBe('general');
  });

  it('switches branches', () => {
    useAppStore.getState().setSettingsTab('shortcuts');
    expect(useAppStore.getState().settingsTab).toBe('shortcuts');
    useAppStore.getState().setSettingsTab('general');
    expect(useAppStore.getState().settingsTab).toBe('general');
  });

  it('keeps a fresh nonce for every config picker request', () => {
    useAppStore.getState().requestConfigPicker('model');
    const request = useAppStore.getState().configPickerRequest;
    expect(request?.optionId).toBe('model');
    expect(request?.nonce).toBeGreaterThan(0);
    useAppStore.getState().clearConfigPickerRequest();
    expect(useAppStore.getState().configPickerRequest).toBeNull();
  });

  it('counts quota panel requests', () => {
    const before = useAppStore.getState().quotaPanelRequest;
    useAppStore.getState().requestQuotaPanel();
    expect(useAppStore.getState().quotaPanelRequest).toBe(before + 1);
  });
});
