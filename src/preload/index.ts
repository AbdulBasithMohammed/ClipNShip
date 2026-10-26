import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { CloudSettings, EncoderSupport, ExportPlan, ExportProgress, ExportSettings, MediaInfo, Project, SharedClip, ShareOptions, ShareProgress } from '../shared/types'

export type ShareResult = { ok: true; clip: SharedClip } | { ok: false; cancelled: boolean; error: string }

export type ExportResult =
  | { ok: true; plan: ExportPlan; seconds: number }
  | { ok: false; cancelled: boolean; error: string }

const api = {
  status: (): Promise<{ ffmpeg: boolean; version: string }> => ipcRenderer.invoke('app:status'),
  openMediaDialog: (): Promise<string[]> => ipcRenderer.invoke('dialog:openMedia'),
  pathForFile: (f: File): string => webUtils.getPathForFile(f),
  probe: (path: string): Promise<MediaInfo> => ipcRenderer.invoke('media:probe', path),
  proxy: (m: MediaInfo): Promise<string> => ipcRenderer.invoke('media:proxy', m),
  thumbnails: (m: MediaInfo): Promise<string[]> => ipcRenderer.invoke('media:thumbnails', m),
  waveform: (m: MediaInfo): Promise<number[]> => ipcRenderer.invoke('media:waveform', m),
  keyframes: (path: string): Promise<number[]> => ipcRenderer.invoke('media:keyframes', path),
  detectEncoders: (): Promise<EncoderSupport> => ipcRenderer.invoke('encoders:detect'),
  planExport: (p: Project, s: ExportSettings): Promise<ExportPlan> => ipcRenderer.invoke('export:plan', p, s),
  saveExportDialog: (name: string, container: string): Promise<string | null> =>
    ipcRenderer.invoke('dialog:saveExport', name, container),
  startExport: (jobId: string, p: Project, s: ExportSettings): Promise<ExportResult> =>
    ipcRenderer.invoke('export:start', jobId, p, s),
  cancelExport: (jobId: string): Promise<void> => ipcRenderer.invoke('export:cancel', jobId),
  onExportProgress: (cb: (p: ExportProgress) => void): (() => void) => {
    const fn = (_: unknown, p: ExportProgress) => cb(p)
    ipcRenderer.on('export:progress', fn)
    return () => ipcRenderer.removeListener('export:progress', fn)
  },
  showItem: (p: string): Promise<void> => ipcRenderer.invoke('shell:showItem', p),
  saveProject: (p: Project, path: string | null): Promise<string | null> => ipcRenderer.invoke('project:save', p, path),
  openProject: (): Promise<{ path: string; project: Project } | null> => ipcRenderer.invoke('project:open'),
  openProjectPath: (path: string): Promise<{ path: string; project: Project }> => ipcRenderer.invoke('project:openPath', path),
  /** Project file the app was launched with (double-click in Explorer), if any. */
  takePendingProject: (): Promise<string | null> => ipcRenderer.invoke('project:takePending'),
  /** Project files opened while the app is already running. */
  onOpenProjectFile: (cb: (path: string) => void): (() => void) => {
    const fn = (_: unknown, p: string) => cb(p)
    ipcRenderer.on('project:openFile', fn)
    return () => ipcRenderer.removeListener('project:openFile', fn)
  },

  // cloud sharing
  cloudSettings: (): Promise<CloudSettings> => ipcRenderer.invoke('cloud:getSettings'),
  saveCloudSettings: (patch: { keyId?: string; appKey?: string; defaultExpiryDays?: number }): Promise<CloudSettings> =>
    ipcRenderer.invoke('cloud:saveSettings', patch),
  listClips: (): Promise<SharedClip[]> => ipcRenderer.invoke('cloud:list'),
  renewClip: (id: string, days: number): Promise<SharedClip> => ipcRenderer.invoke('cloud:renew', id, days),
  deleteClip: (id: string): Promise<void> => ipcRenderer.invoke('cloud:delete', id),
  pickShareFile: (): Promise<string | null> => ipcRenderer.invoke('dialog:pickShareFile'),
  startShare: (jobId: string, source: { project: Project } | { filePath: string }, o: ShareOptions): Promise<ShareResult> =>
    ipcRenderer.invoke('share:start', jobId, source, o),
  cancelShare: (jobId: string): Promise<void> => ipcRenderer.invoke('share:cancel', jobId),
  onShareProgress: (cb: (p: ShareProgress) => void): (() => void) => {
    const fn = (_: unknown, p: ShareProgress) => cb(p)
    ipcRenderer.on('share:progress', fn)
    return () => ipcRenderer.removeListener('share:progress', fn)
  },
  copyText: (text: string): Promise<void> => ipcRenderer.invoke('clipboard:write', text),
  openUrl: (url: string): Promise<void> => ipcRenderer.invoke('shell:openUrl', url)
}

export type Api = typeof api
contextBridge.exposeInMainWorld('api', api)
