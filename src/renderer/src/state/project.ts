import { create } from 'zustand'
import type { AudioClip, MediaInfo, Project, ProjectSettings, TextOverlay, VideoClip } from '@shared/types'
import { MIN_CLIP, clipAt, clipDuration, newVideoClip, splitClip, timelineExtent, uid } from '@shared/timeline'

export interface MediaAux {
  thumbs?: string[]
  waveform?: number[]
  previewPath?: string
  proxy: 'none' | 'making' | 'ready' | 'error'
  keyframes?: number[]
}

export type Selection = { kind: 'clip' | 'audio' | 'text'; id: string } | null

const HISTORY_LIMIT = 200

export function emptyProject(): Project {
  return {
    version: 1,
    name: 'Untitled project',
    settings: { width: 1920, height: 1080, fps: 30, background: '#000000' },
    media: [],
    clips: [],
    audioClips: [],
    texts: []
  }
}

export type View = 'home' | 'editor'

interface State {
  /** Home dashboard of shared clips, or the editor. */
  view: View
  setView: (v: View) => void
  project: Project
  projectPath: string | null
  dirty: boolean
  aux: Record<string, MediaAux>
  selection: Selection
  playhead: number
  playing: boolean
  pxPerSec: number
  snap: boolean
  cropMode: boolean
  importing: number
  errors: string[]
  past: Project[]
  future: Project[]
  lastMerge: string | null

  /** Apply an edit. Edits sharing a mergeKey in a row (e.g. a slider drag) form one undo step. */
  edit: (fn: (draft: Project) => void, mergeKey?: string) => void
  undo: () => void
  redo: () => void
  select: (s: Selection) => void
  setPlayhead: (t: number) => void
  setPlaying: (p: boolean) => void
  setZoom: (pxPerSec: number) => void
  toggleSnap: () => void
  setCropMode: (on: boolean) => void
  setAux: (mediaId: string, patch: Partial<MediaAux>) => void
  pushError: (msg: string) => void
  dismissError: (i: number) => void

  addMedia: (m: MediaInfo) => void
  removeMedia: (id: string) => void
  addClip: (mediaId: string, index?: number) => void
  addAudioClip: (mediaId: string, start: number, track?: number) => void
  addText: (preset?: Partial<TextOverlay>) => void
  updateClip: (id: string, patch: Partial<VideoClip>, mergeKey?: string) => void
  updateAudio: (id: string, patch: Partial<AudioClip>, mergeKey?: string) => void
  updateText: (id: string, patch: Partial<TextOverlay>, mergeKey?: string) => void
  updateSettings: (patch: Partial<ProjectSettings>, mergeKey?: string) => void
  moveClip: (from: number, to: number) => void
  splitAtPlayhead: () => void
  deleteSelection: () => void
  trimSelectedTo: (edge: 'in' | 'out') => void
  loadProject: (p: Project, path: string | null) => void
  markSaved: (path: string) => void
}

export const useStore = create<State>((set, get) => ({
  view: 'home',
  setView: (view) => set({ view, playing: false }),
  project: emptyProject(),
  projectPath: null,
  dirty: false,
  aux: {},
  selection: null,
  playhead: 0,
  playing: false,
  pxPerSec: 60,
  snap: true,
  cropMode: false,
  importing: 0,
  errors: [],
  past: [],
  future: [],
  lastMerge: null,

  edit: (fn, mergeKey) => {
    const { project, past, lastMerge } = get()
    const draft = structuredClone(project)
    fn(draft)
    const merge = mergeKey && mergeKey === lastMerge
    set({
      project: draft,
      dirty: true,
      past: merge ? past : [...past.slice(-HISTORY_LIMIT + 1), project],
      future: [],
      lastMerge: mergeKey ?? null
    })
  },
  undo: () => {
    const { past, project, future } = get()
    if (!past.length) return
    set({ project: past[past.length - 1], past: past.slice(0, -1), future: [project, ...future], lastMerge: null, dirty: true })
    fixSelection()
  },
  redo: () => {
    const { past, project, future } = get()
    if (!future.length) return
    set({ project: future[0], future: future.slice(1), past: [...past, project], lastMerge: null, dirty: true })
    fixSelection()
  },
  select: (selection) => set({ selection, cropMode: selection?.kind === 'clip' ? get().cropMode : false, lastMerge: null }),
  setPlayhead: (t) => set({ playhead: Math.max(0, Math.min(t, Math.max(timelineExtent(get().project), 0))) }),
  setPlaying: (playing) => {
    const end = timelineExtent(get().project)
    if (playing && get().playhead >= end - 0.02) set({ playhead: 0 })
    set({ playing: playing && end > 0 })
  },
  setZoom: (pxPerSec) => set({ pxPerSec: Math.max(2, Math.min(600, pxPerSec)) }),
  toggleSnap: () => set({ snap: !get().snap }),
  setCropMode: (cropMode) => set({ cropMode }),
  setAux: (mediaId, patch) =>
    set({ aux: { ...get().aux, [mediaId]: { ...(get().aux[mediaId] ?? { proxy: 'none' }), ...patch } } }),
  pushError: (msg) => set({ errors: [...get().errors, msg] }),
  dismissError: (i) => set({ errors: get().errors.filter((_, j) => j !== i) }),

  addMedia: (m) =>
    get().edit((p) => {
      const isFirstVideo = !!m.video && !p.media.some((x) => x.video) && !p.clips.length
      p.media.push(m)
      if (isFirstVideo) {
        // The canvas starts at the footage's own size and frame rate: never downscaled behind your back.
        p.settings.width = m.video!.width
        p.settings.height = m.video!.height
        p.settings.fps = Math.round(m.video!.fps * 1000) / 1000 || 30
      }
    }),
  removeMedia: (id) =>
    get().edit((p) => {
      p.media = p.media.filter((m) => m.id !== id)
      p.clips = p.clips.filter((c) => c.mediaId !== id)
      p.audioClips = p.audioClips.filter((c) => c.mediaId !== id)
    }),
  addClip: (mediaId, index) => {
    const m = get().project.media.find((x) => x.id === mediaId)
    if (!m) return
    if (!m.video) return get().addAudioClip(mediaId, get().playhead)
    const clip = newVideoClip(mediaId, m.duration)
    get().edit((p) => {
      p.clips.splice(index ?? p.clips.length, 0, clip)
    })
    set({ selection: { kind: 'clip', id: clip.id } })
  },
  addAudioClip: (mediaId, start, track) => {
    const m = get().project.media.find((x) => x.id === mediaId)
    if (!m?.audio) return
    const clip: AudioClip = { id: uid('aud'), mediaId, track: track ?? 0, start: Math.max(0, start), in: 0, out: m.duration, volume: 1, fadeIn: 0, fadeOut: 0 }
    if (track === undefined) {
      // first track where it doesn't overlap anything
      const end = clip.start + m.duration
      let t = 0
      const clips = get().project.audioClips
      while (clips.some((c) => c.track === t && c.start < end && c.start + clipDuration(c) > clip.start)) t++
      clip.track = t
    }
    get().edit((p) => {
      p.audioClips.push(clip)
    })
    set({ selection: { kind: 'audio', id: clip.id } })
  },
  addText: (preset) => {
    const t: TextOverlay = {
      id: uid('txt'),
      text: 'Your text',
      start: get().playhead,
      end: get().playhead + 3,
      x: 0.5,
      y: 0.5,
      size: 0.08,
      color: '#ffffff',
      font: 'segoe',
      bold: true,
      outline: true,
      box: false,
      boxColor: '#000000',
      boxOpacity: 0.55,
      fade: 0.25,
      ...preset
    }
    get().edit((p) => {
      p.texts.push(t)
    })
    set({ selection: { kind: 'text', id: t.id } })
  },
  updateClip: (id, patch, mergeKey) =>
    get().edit((p) => {
      const c = p.clips.find((x) => x.id === id)
      if (c) Object.assign(c, patch)
    }, mergeKey),
  updateAudio: (id, patch, mergeKey) =>
    get().edit((p) => {
      const c = p.audioClips.find((x) => x.id === id)
      if (c) Object.assign(c, patch)
    }, mergeKey),
  updateText: (id, patch, mergeKey) =>
    get().edit((p) => {
      const c = p.texts.find((x) => x.id === id)
      if (c) Object.assign(c, patch)
    }, mergeKey),
  updateSettings: (patch, mergeKey) =>
    get().edit((p) => {
      Object.assign(p.settings, patch)
    }, mergeKey),
  moveClip: (from, to) =>
    get().edit((p) => {
      const [c] = p.clips.splice(from, 1)
      p.clips.splice(to > from ? to - 1 : to, 0, c)
      if (p.clips[0]) p.clips[0].transitionIn = null
    }),
  splitAtPlayhead: () => {
    const { project, playhead, selection } = get()
    // Split a selected audio/text item if the playhead is over it, otherwise the video clip.
    if (selection?.kind === 'audio') {
      const a = project.audioClips.find((x) => x.id === selection.id)
      if (a && playhead > a.start + MIN_CLIP && playhead < a.start + clipDuration(a) - MIN_CLIP) {
        const cut = a.in + (playhead - a.start)
        const right: AudioClip = { ...a, id: uid('aud'), start: playhead, in: cut, fadeIn: 0 }
        get().edit((p) => {
          const x = p.audioClips.find((c) => c.id === a.id)!
          x.out = cut
          x.fadeOut = 0
          p.audioClips.push(right)
        })
        return
      }
    }
    if (selection?.kind === 'text') {
      const t = project.texts.find((x) => x.id === selection.id)
      if (t && playhead > t.start + MIN_CLIP && playhead < t.end - MIN_CLIP) {
        const right: TextOverlay = { ...t, id: uid('txt'), start: playhead }
        get().edit((p) => {
          p.texts.find((x) => x.id === t.id)!.end = playhead
          p.texts.push(right)
        })
        return
      }
    }
    const r = splitClip(project.clips, playhead)
    if (!r) return
    get().edit((p) => {
      p.clips = r.clips
    })
    set({ selection: { kind: 'clip', id: r.rightId } })
  },
  deleteSelection: () => {
    const s = get().selection
    if (!s) return
    get().edit((p) => {
      if (s.kind === 'clip') {
        p.clips = p.clips.filter((c) => c.id !== s.id)
        if (p.clips[0]) p.clips[0].transitionIn = null
      }
      if (s.kind === 'audio') p.audioClips = p.audioClips.filter((c) => c.id !== s.id)
      if (s.kind === 'text') p.texts = p.texts.filter((c) => c.id !== s.id)
    })
    set({ selection: null, cropMode: false })
  },
  trimSelectedTo: (edge) => {
    const { project, playhead } = get()
    const at = clipAt(project.clips, playhead)
    if (!at) return
    const src = at.clip.in + (playhead - at.start) * at.clip.speed
    if (edge === 'in' && at.clip.out - src >= MIN_CLIP) get().updateClip(at.clip.id, { in: src })
    if (edge === 'out' && src - at.clip.in >= MIN_CLIP) get().updateClip(at.clip.id, { out: src })
  },
  loadProject: (project, path) =>
    set({ project, projectPath: path, dirty: false, past: [], future: [], selection: null, playhead: 0, playing: false, lastMerge: null }),
  markSaved: (path) => set({ projectPath: path, dirty: false })
}))

function fixSelection() {
  const { selection, project } = useStore.getState()
  if (!selection) return
  const list = selection.kind === 'clip' ? project.clips : selection.kind === 'audio' ? project.audioClips : project.texts
  if (!list.some((x) => x.id === selection.id)) useStore.setState({ selection: null })
}

export const mediaById = (p: Project, id: string): MediaInfo | undefined => p.media.find((m) => m.id === id)
