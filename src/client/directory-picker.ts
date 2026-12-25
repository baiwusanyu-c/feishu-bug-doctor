/**
 * Native directory chooser adapter for the "关联项目" dialog.
 *
 * DSH ships two native paths and our page uses whichever is present:
 *  - the desktop preload bridge (`globalThis.__DSH_DIRECTORY_PICKER__.pick`) in the local
 *    Electron app, matching DSH's own workspace picker;
 *  - `ctx.uiWorkspace.pickDirectory()` in the ordinary Web GUI, which calls the Host's native
 *    `IFileOpenDialog`/NSOpenPanel/Zenity backend through DSH's authenticated directoryPicker
 *    Remote (the same chooser the sidebar "Add workspace" flow opens).
 *
 * Keeping the sources injectable makes the choice unit-testable without opening an OS dialog.
 */

export interface NativePickerBridge {
  pick(): Promise<string | null>;
}

export interface WorkspaceDirectoryPicker {
  pickDirectory(): Promise<string | null>;
}

export interface DirectoryPickerSources {
  desktop?: NativePickerBridge | null;
  uiWorkspace?: WorkspaceDirectoryPicker | null;
}

export type PickDirectory = () => Promise<string | null>;

const UNAVAILABLE_ZH = '当前环境没有可用的系统文件夹选择器，请直接输入项目文件夹的绝对路径。';

/**
 * Build the picker call used by the UI. Cancellation is `null`; a missing integration throws
 * an actionable error instead of silently opening a file input that cannot give an absolute path.
 */
export function createDirectoryPicker(
  sources: DirectoryPickerSources,
  unavailableMessage: string = UNAVAILABLE_ZH,
): PickDirectory {
  return async () => {
    if (sources.desktop && typeof sources.desktop.pick === 'function') {
      return sources.desktop.pick();
    }
    if (sources.uiWorkspace && typeof sources.uiWorkspace.pickDirectory === 'function') {
      return sources.uiWorkspace.pickDirectory();
    }
    throw new Error(unavailableMessage);
  };
}

/** Read the desktop preload bridge (if the optional Electron surface exists). */
export function desktopDirectoryPicker(): NativePickerBridge | null {
  const holder = globalThis as typeof globalThis & { __DSH_DIRECTORY_PICKER__?: Partial<NativePickerBridge> };
  const bridge = holder.__DSH_DIRECTORY_PICKER__;
  return bridge && typeof bridge.pick === 'function' ? (bridge as NativePickerBridge) : null;
}
