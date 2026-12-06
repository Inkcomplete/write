// The parts of the File System Access API that Chromium has and TypeScript's DOM types do not
// (they are a WICG draft): permission calls on every handle, and the folder picker.
interface FileSystemHandle {
  queryPermission(descriptor?: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
  requestPermission(descriptor?: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
}

interface Window {
  showDirectoryPicker?(options?: { mode?: 'read' | 'readwrite' }): Promise<FileSystemDirectoryHandle>;
}
