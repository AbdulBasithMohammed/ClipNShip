import type { MediaInfo } from '@shared/types'
import { emptyProject, useStore } from '../state/project'

export const mediaUrl = (path: string): string => `media://local/${encodeURIComponent(path)}`

export function previewUrl(m: MediaInfo): string | null {
  const aux = useStore.getState().aux[m.id]
  if (m.needsProxy) return aux?.previewPath ? mediaUrl(aux.previewPath) : null
  return mediaUrl(m.path)
}

/** Load preview helpers (thumbnails, waveform, proxy, keyframes) in the background. */
export function prepareMedia(m: MediaInfo): void {
  const { setAux, pushError } = useStore.getState()
  setAux(m.id, { proxy: m.needsProxy ? 'making' : 'none' })
  if (m.video) window.api.thumbnails(m).then((thumbs) => setAux(m.id, { thumbs })).catch(() => {})
  if (m.audio) window.api.waveform(m).then((waveform) => setAux(m.id, { waveform })).catch(() => {})
  if (m.video) window.api.keyframes(m.path).then((keyframes) => setAux(m.id, { keyframes })).catch(() => {})
  if (m.needsProxy)
    window.api
      .proxy(m)
      .then((previewPath) => setAux(m.id, { previewPath, proxy: 'ready' }))
      .catch((e) => {
        setAux(m.id, { proxy: 'error' })
        pushError(`Couldn't make a preview for ${m.name}: ${(e as Error).message}`)
      })
}

export async function importPaths(paths: string[]): Promise<void> {
  const store = useStore.getState()
  useStore.setState({ importing: store.importing + paths.length })
  const results = await Promise.allSettled(paths.map((p) => window.api.probe(p)))
  useStore.setState({ importing: Math.max(0, useStore.getState().importing - paths.length) })
  const autoAdd = useStore.getState().project.clips.length === 0
  for (const [i, r] of results.entries()) {
    if (r.status === 'rejected') {
      useStore.getState().pushError(`Couldn't import ${paths[i]}: ${(r.reason as Error).message}`)
      continue
    }
    const m = r.value
    if (useStore.getState().project.media.some((x) => x.path === m.path)) continue
    useStore.getState().addMedia(m)
    prepareMedia(m)
    if (autoAdd && m.video) useStore.getState().addClip(m.id)
  }
}

/**
 * Second half of a "replace original" export: let go of the original, have the main process
 * trash it and move the export into its place, then reopen the edit on the new file.
 * The old timeline was cut against the original, so it can't carry over.
 */
export async function replaceSource(target: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const { project, projectPath, dirty, aux } = useStore.getState()
  // Unloading the project makes the preview drop its <video>/<audio> elements for the file.
  useStore.getState().loadProject(emptyProject(), null)
  useStore.setState({ aux: {} })
  await new Promise((r) => setTimeout(r, 200))
  const r = await window.api.replaceSource(target)
  if (!r.ok) {
    useStore.getState().loadProject(project, projectPath)
    useStore.setState({ aux, dirty })
    return r
  }
  useStore.getState().loadProject({ ...emptyProject(), name: project.name }, null)
  await importPaths([target])
  return { ok: true }
}

export function describeMedia(m: MediaInfo): string[] {
  const tags: string[] = []
  if (m.video) {
    const v = m.video
    tags.push(`${v.width}×${v.height}`)
    tags.push(`${Math.round(v.fps * 100) / 100}fps`)
    tags.push(v.codec.toUpperCase())
    if (v.bitDepth >= 10) tags.push(`${v.bitDepth}-bit`)
    if (v.colorTransfer === 'smpte2084' || v.colorTransfer === 'arib-std-b67') tags.push('HDR')
  } else if (m.audio) {
    tags.push(m.audio.codec.toUpperCase(), `${m.audio.sampleRate / 1000}kHz`)
  }
  return tags
}
