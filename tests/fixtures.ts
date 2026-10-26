import type { ExportSettings, MediaInfo, Project, TextOverlay } from '../src/shared/types'
import { newVideoClip } from '../src/shared/timeline'

export function media(id: string, over: Partial<MediaInfo> = {}, video: Partial<NonNullable<MediaInfo['video']>> = {}): MediaInfo {
  return {
    id,
    path: `C:/videos/${id}.mp4`,
    name: `${id}.mp4`,
    container: 'mp4',
    duration: 20,
    size: 1,
    needsProxy: false,
    video: { codec: 'h264', width: 1920, height: 1080, fps: 30, pixFmt: 'yuv420p', bitDepth: 8, rotation: 0, ...video },
    audio: { codec: 'aac', sampleRate: 48000, channels: 2 },
    ...over
  }
}

export function project(over: Partial<Project> = {}): Project {
  const m = media('a')
  return {
    version: 1,
    name: 'Test',
    settings: { width: 1920, height: 1080, fps: 30, background: '#000000' },
    media: [m],
    clips: [{ ...newVideoClip('a', 20), in: 2, out: 8 }],
    audioClips: [],
    texts: [],
    ...over
  }
}

export function settings(over: Partial<ExportSettings> = {}): ExportSettings {
  return {
    outputPath: 'C:/out/test.mp4',
    mode: 'auto',
    resolution: 'source',
    fps: 'source',
    preset: 'max',
    videoCodec: 'auto',
    encoder: 'cpu',
    crf: 18,
    speedPreset: 'slow',
    container: 'mp4',
    audioCodec: 'aac',
    audioBitrate: 320,
    keep10bit: true,
    ...over
  }
}

export function text(over: Partial<TextOverlay> = {}): TextOverlay {
  return {
    id: 't1',
    text: 'Hello: it\'s "me", 100%',
    start: 1,
    end: 3,
    x: 0.5,
    y: 0.8,
    size: 0.08,
    color: '#ffffff',
    font: 'segoe',
    bold: true,
    outline: true,
    box: false,
    boxColor: '#000000',
    boxOpacity: 0.5,
    fade: 0.3,
    ...over
  }
}
