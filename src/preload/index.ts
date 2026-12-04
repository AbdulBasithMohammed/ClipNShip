import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { DiscordChannel, EncoderSupport, ExportPlan, ExportProgress, ExportSettings, MediaInfo, Project, UploadProgress, UploadRequest, UploadResult, YouTubeStatus } from '../shared/types'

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
  // shipping: YouTube + Discord
  youtubeStatus: (): Promise<YouTubeStatus> => ipcRenderer.invoke('yt:status'),
  setGoogleClient: (clientId: string, clientSecret: string): Promise<YouTubeStatus> => ipcRenderer.invoke('yt:setClient', clientId, clientSecret),
  connectYouTube: (): Promise<YouTubeStatus> => ipcRenderer.invoke('yt:connect'),
  cancelConnectYouTube: (): Promise<void> => ipcRenderer.invoke('yt:cancelConnect'),
  disconnectYouTube: (): Promise<YouTubeStatus> => ipcRenderer.invoke('yt:disconnect'),
  discordChannels: (): Promise<DiscordChannel[]> => ipcRenderer.invoke('discord:list'),
  addDiscordChannel: (url: string, label: string): Promise<DiscordChannel[]> => ipcRenderer.invoke('discord:add', url, label),
  removeDiscordChannel: (id: string): Promise<DiscordChannel[]> => ipcRenderer.invoke('discord:remove', id),
  postToDiscord: (id: string, content: string): Promise<void> => ipcRenderer.invoke('discord:post', id, content),
  pickVideo: (): Promise<string | null> => ipcRenderer.invoke('dialog:pickVideo'),
  startUpload: (jobId: string, source: { project: Project } | { filePath: string }, req: UploadRequest): Promise<UploadResult> =>
    ipcRenderer.invoke('upload:start', jobId, source, req),
  cancelUpload: (jobId: string): Promise<void> => ipcRenderer.invoke('upload:cancel', jobId),
  onUploadProgress: (cb: (p: UploadProgress) => void): (() => void) => {
    const fn = (_: unknown, p: UploadProgress) => cb(p)
    ipcRenderer.on('upload:progress', fn)
    return () => ipcRenderer.removeListener('upload:progress', fn)
  },
  copyText: (text: string): Promise<void> => ipcRenderer.invoke('clipboard:write', text),
  openUrl: (url: string): Promise<void> => ipcRenderer.invoke('shell:openUrl', url)
}

export type Api = typeof api
contextBridge.exposeInMainWorld('api', api)
