import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { EncoderSupport, ExportPlan, ExportProgress, ExportSettings, MediaInfo, Project } from '../shared/types'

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
  /** `replace` is true when the user chose to replace one of the project's own source files. */
  saveExportDialog: (name: string, container: string, project: Project): Promise<{ path: string; replace: boolean } | null> =>
    ipcRenderer.invoke('dialog:saveExport', name, container, project),
  startExport: (jobId: string, p: Project, s: ExportSettings, replace = false): Promise<ExportResult> =>
    ipcRenderer.invoke('export:start', jobId, p, s, replace),
  /** After a replace export: trash the original and move the export into its place. */
  replaceSource: (target: string): Promise<{ ok: true } | { ok: false; error: string; savedAs?: string }> =>
    ipcRenderer.invoke('export:replace', target),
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
}

export type Api = typeof api
contextBridge.exposeInMainWorld('api', api)
