import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDirectoryPicker, desktopDirectoryPicker } from '../../src/client/directory-picker';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('directory picker adapter', () => {
  it('prefers the local DSH desktop preload bridge, exactly like DSH’s own workspace picker', async () => {
    const desktop = { pick: vi.fn(async () => 'D:\\picked\\from-desktop') };
    const uiWorkspace = { pickDirectory: vi.fn(async () => 'D:\\picked\\from-remote') };
    const pick = createDirectoryPicker({ desktop, uiWorkspace });
    await expect(pick()).resolves.toBe('D:\\picked\\from-desktop');
    expect(desktop.pick).toHaveBeenCalledTimes(1);
    expect(uiWorkspace.pickDirectory).not.toHaveBeenCalled();
  });

  it('falls back to uiWorkspace.pickDirectory (Host-native chooser) when no preload bridge exists', async () => {
    const uiWorkspace = { pickDirectory: vi.fn(async () => 'D:\\picked\\from-host') };
    const pick = createDirectoryPicker({ desktop: null, uiWorkspace });
    await expect(pick()).resolves.toBe('D:\\picked\\from-host');
    expect(uiWorkspace.pickDirectory).toHaveBeenCalledTimes(1);
  });

  it('propagates cancellation as null instead of treating it as an error', async () => {
    const pick = createDirectoryPicker({ uiWorkspace: { pickDirectory: async () => null } });
    await expect(pick()).resolves.toBeNull();
  });

  it('propagates picker failures so the dialog can show the reason', async () => {
    const pick = createDirectoryPicker({
      uiWorkspace: {
        pickDirectory: async () => {
          throw new Error('directory picker failed: no chooser on host');
        },
      },
    });
    await expect(pick()).rejects.toThrow('directory picker failed: no chooser on host');
  });

  it('gives an actionable error when neither native path is available', async () => {
    const pick = createDirectoryPicker({});
    await expect(pick()).rejects.toThrow('系统文件夹选择器');
  });

  it('reads the optional desktop preload bridge defensively', () => {
    vi.stubGlobal('__DSH_DIRECTORY_PICKER__', undefined);
    expect(desktopDirectoryPicker()).toBeNull();
    vi.stubGlobal('__DSH_DIRECTORY_PICKER__', { pick: 'not-a-function' });
    expect(desktopDirectoryPicker()).toBeNull();
    const bridge = { pick: async () => null };
    vi.stubGlobal('__DSH_DIRECTORY_PICKER__', bridge);
    expect(desktopDirectoryPicker()).toBe(bridge);
  });
});
