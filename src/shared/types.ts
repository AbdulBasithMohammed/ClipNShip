// Shared data model used by the renderer (editor) and the main process (export).
// All times are in seconds.

export interface VideoStreamInfo {
  codec: string
  profile?: string
  width: number // display width (after rotation metadata)
  height: number // display height
  fps: number
  pixFmt: string
  bitDepth: number
  colorPrimaries?: string
  colorTransfer?: string
  colorSpace?: string
  colorRange?: string
  bitrate?: number
  rotation: number // display-matrix rotation, degrees
}

export interface AudioStreamInfo {
  codec: string
  sampleRate: number
  channels: number
  channelLayout?: string
  bitrate?: number
}

export interface MediaInfo {
  id: string
  path: string
  name: string
  container: string
  duration: number
  size: number
  video?: VideoStreamInfo
  audio?: AudioStreamInfo
  /** True when Chromium can't play the file directly and a preview proxy is needed. */
  needsProxy: boolean
}

export interface CropRect {
  // Normalized 0..1, relative to the source frame as displayed.
  x: number
  y: number
  w: number
  h: number
}

export type FitMode = 'contain' | 'cover' | 'stretch'
export type Rotation = 0 | 90 | 180 | 270

export const TRANSITION_TYPES = [
  'fade',
  'fadeblack',
  'fadewhite',
  'dissolve',
  'wipeleft',
  'wiperight',
  'slideleft',
  'slideright',
  'circleopen',
  'circleclose',
  'radial',
  'pixelize'
] as const
export type TransitionType = (typeof TRANSITION_TYPES)[number]

export interface Transition {
  type: TransitionType
  duration: number
}

/** A clip on the main (magnetic) video track. Clips play back to back. */
export interface VideoClip {
  id: string
  mediaId: string
  in: number
  out: number
  speed: number
  volume: number // 0..2 (1 = original)
  muted: boolean
  fadeIn: number // video + audio fade, seconds
  fadeOut: number
  crop: CropRect | null
  rotate: Rotation
  flipH: boolean
  flipV: boolean
  fit: FitMode
  /** Transition from the previous clip into this one. Ignored on the first clip. */
  transitionIn: Transition | null
}

/** A clip on an audio track (music, voice-over). Positioned freely. */
export interface AudioClip {
  id: string
  mediaId: string
  track: number
  start: number
  in: number
  out: number
  volume: number
  fadeIn: number
  fadeOut: number
}

export interface TextOverlay {
  id: string
  text: string
  start: number
  end: number
  x: number // center, 0..1 of canvas width
  y: number // center, 0..1 of canvas height
  size: number // font size as a fraction of canvas height
  color: string // #rrggbb
  font: string // key into FONTS
  bold: boolean
  outline: boolean
  box: boolean
  boxColor: string // #rrggbb
  boxOpacity: number
  fade: number
}

export interface ProjectSettings {
  width: number
  height: number
  fps: number
  background: string // #rrggbb
}

export interface Project {
  version: 1
  name: string
  settings: ProjectSettings
  media: MediaInfo[]
  clips: VideoClip[]
  audioClips: AudioClip[]
  texts: TextOverlay[]
}

// ---------- export ----------

export type ExportMode = 'auto' | 'lossless' | 'reencode'
export type ResolutionChoice = 'source' | '720' | '1080' | '1440' | '2160' | '4320'
export type QualityPreset = 'max' | 'visually-lossless' | 'gpu' | 'custom'
export type VideoCodecChoice = 'auto' | 'h264' | 'hevc' | 'av1'
export type EncoderBackend = 'cpu' | 'nvenc' | 'qsv' | 'amf'
export type Container = 'mp4' | 'mkv' | 'mov'
export type AudioCodecChoice = 'aac' | 'flac' | 'pcm' | 'opus'

export interface ExportSettings {
  outputPath: string
  mode: ExportMode
  resolution: ResolutionChoice
  fps: 'source' | number
  preset: QualityPreset
  videoCodec: VideoCodecChoice
  encoder: EncoderBackend
  crf: number // used by 'custom'
  speedPreset: string // x264/x265 preset, used by 'custom'
  container: Container
  audioCodec: AudioCodecChoice
  audioBitrate: number // kbps
  keep10bit: boolean
}

export interface ExportPlan {
  mode: 'lossless' | 'reencode'
  losslessPossible: boolean
  /** Why lossless isn't possible (empty when it is). */
  reasons: string[]
  warnings: string[]
  /** How far (s) lossless copy would move the worst cut back to a keyframe. */
  losslessShift: number
  width: number
  height: number
  fps: number
  duration: number
}

export interface ExportProgress {
  jobId: string
  stage: string
  percent: number // 0..100
  speed?: number // x realtime
  etaSeconds?: number
}

export interface EncoderSupport {
  h264: EncoderBackend[]
  hevc: EncoderBackend[]
  av1: EncoderBackend[]
}

export const FONTS: Record<string, { label: string; regular: string; bold: string }> = {
  segoe: { label: 'Segoe UI', regular: 'segoeui.ttf', bold: 'segoeuib.ttf' },
  arial: { label: 'Arial', regular: 'arial.ttf', bold: 'arialbd.ttf' },
  impact: { label: 'Impact', regular: 'impact.ttf', bold: 'impact.ttf' },
  georgia: { label: 'Georgia', regular: 'georgia.ttf', bold: 'georgiab.ttf' },
  consolas: { label: 'Consolas', regular: 'consola.ttf', bold: 'consolab.ttf' },
  comic: { label: 'Comic Sans', regular: 'comic.ttf', bold: 'comicbd.ttf' },
  verdana: { label: 'Verdana', regular: 'verdana.ttf', bold: 'verdanab.ttf' }
}

// ---------- shipping: YouTube upload + Discord ----------

export type YouTubePrivacy = 'unlisted' | 'public' | 'private'

export interface YouTubeChannel {
  id: string
  title: string
  thumbnail?: string
}

export interface YouTubeStatus {
  /** A Google OAuth client is available (built in or entered in settings). */
  hasClient: boolean
  /** The client came from the build, so there's nothing to set up. */
  clientBuiltIn: boolean
  /** Client ID entered in settings (empty when built in). */
  clientId: string
  connected: boolean
  channel: YouTubeChannel | null
}

/** A saved Discord webhook. The webhook URL itself never leaves the main process. */
export interface DiscordChannel {
  id: string
  label: string
}

export interface UploadRequest {
  title: string
  description: string
  privacy: YouTubePrivacy
  categoryId: string
  /** Post the link to these Discord channels when the upload finishes. */
  discordChannelIds: string[]
  discordMessage: string
}

export interface UploadProgress {
  jobId: string
  stage: 'export' | 'upload' | 'discord'
  percent: number // 0..100
}

export interface UploadedVideo {
  id: string
  url: string
  privacy: YouTubePrivacy
  requestedPrivacy: YouTubePrivacy
}

export type UploadResult =
  | { ok: true; video: UploadedVideo; discord: { channelId: string; error?: string }[] }
  | { ok: false; cancelled: boolean; error: string }
