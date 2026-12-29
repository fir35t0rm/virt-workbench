import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { AppApi } from '../shared/types.ts';

function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const wrapped = (_event: IpcRendererEvent, payload: T) => listener(payload);
  ipcRenderer.on(channel, wrapped);
  return () => {
    ipcRenderer.off(channel, wrapped);
  };
}

const api: AppApi = {
  appName: () => ipcRenderer.invoke('app:name'),
  about: () => ipcRenderer.invoke('app:about'),
  openLink: (link) => ipcRenderer.invoke('app:openLink', link),
  openNoteLink: (address) => ipcRenderer.invoke('app:openNoteLink', address),
  quit: () => ipcRenderer.invoke('app:quit'),
  preferences: () => ipcRenderer.invoke('app:preferences'),
  setPreferences: (preferences) => ipcRenderer.invoke('app:setPreferences', preferences),
  onIdleWarning: (listener) => subscribe('session:idleWarning', listener),
  setFullScreen: (on) => ipcRenderer.invoke('window:setFullScreen', on),
  onFullScreen: (listener) => subscribe('window:fullScreen', listener),
  onShortcut: (listener) => subscribe('window:shortcut', listener),
  knownHosts: () => ipcRenderer.invoke('app:knownHosts'),
  savedServers: () => ipcRenderer.invoke('app:savedServers'),
  forgetServer: (server) => ipcRenderer.invoke('app:forgetServer', server),
  checkHost: (address) => ipcRenderer.invoke('host:check', address),
  trustHost: (fingerprint) => ipcRenderer.invoke('host:trust', fingerprint),
  signIn: (request) => ipcRenderer.invoke('session:signIn', request),
  submitCode: (kind, code) => ipcRenderer.invoke('session:submitCode', kind, code),
  cancelConnect: () => ipcRenderer.invoke('host:cancel'),
  signOut: (server) => ipcRenderer.invoke('session:signOut', server),
  listGuests: (server) => ipcRenderer.invoke('guests:list', server),
  power: (server, vmid, action) => ipcRenderer.invoke('guest:power', server, vmid, action),
  guestSettings: (server, vmid) => ipcRenderer.invoke('guest:settings', server, vmid),
  editableSettings: (server, vmid) => ipcRenderer.invoke('guest:editable', server, vmid),
  editChoices: (server, vmid) => ipcRenderer.invoke('guest:editChoices', server, vmid),
  changeSettings: (server, vmid, digest, change) =>
    ipcRenderer.invoke('guest:change', server, vmid, digest, change),
  snapshots: (server, vmid) => ipcRenderer.invoke('snapshots:list', server, vmid),
  takeSnapshot: (server, vmid, snapshot) => ipcRenderer.invoke('snapshots:take', server, vmid, snapshot),
  revertSnapshot: (server, vmid, { name, taken }, start) =>
    ipcRenderer.invoke('snapshots:revert', server, vmid, { name, taken }, start),
  deleteSnapshot: (server, vmid, { name, taken }) =>
    ipcRenderer.invoke('snapshots:delete', server, vmid, { name, taken }),
  noteSnapshot: (server, vmid, { name, taken }, notes) =>
    ipcRenderer.invoke('snapshots:note', server, vmid, { name, taken }, notes),
  backups: (server, vmid) => ipcRenderer.invoke('backups:list', server, vmid),
  backUp: (server, vmid, backup) => ipcRenderer.invoke('backups:make', server, vmid, backup),
  stopBackup: (server, vmid) => ipcRenderer.invoke('backups:stop', server, vmid),
  onBackupProgress: (listener) => subscribe('backups:progress', listener),
  openConsole: (server, vmid) => ipcRenderer.invoke('console:open', server, vmid),
  connectConsole: (id) => ipcRenderer.send('console:connect', id),
  sendConsole: (id, data) => ipcRenderer.send('console:send', id, data),
  resizeConsole: (id, columns, rows) => ipcRenderer.send('console:resize', id, columns, rows),
  closeConsole: (id) => ipcRenderer.send('console:close', id),
  shareClipboard: (id, on) => ipcRenderer.invoke('clipboard:share', id, on),
  readClipboard: (id) => ipcRenderer.invoke('clipboard:read', id),
  writeClipboard: (id, text) => ipcRenderer.invoke('clipboard:write', id, text),
  pasteText: (id) => ipcRenderer.invoke('clipboard:paste', id),
  onConsoleEvent: (listener) => subscribe('console:event', listener),
  onSessionEnded: (listener) => subscribe('session:ended', listener),
};

contextBridge.exposeInMainWorld('api', api);
