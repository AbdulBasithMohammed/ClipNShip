import { useEffect, useState } from 'react'
import { useStore, emptyProject } from './state/project'
import { importPaths, prepareMedia } from './lib/media'
import { MediaBin } from './components/MediaBin'
import { Preview } from './components/Preview'
import { Timeline } from './components/Timeline'
import { Inspector } from './components/Inspector'
import { ExportDialog } from './components/ExportDialog'
import { CloudSettingsDialog, ShareDialog } from './components/CloudDialogs'
import { Home } from './components/Home'
import { Icon } from './components/Icons'

async function saveProject(saveAs = false) {
  const { project, projectPath, markSaved, pushError } = useStore.getState()
  try {
    const path = await window.api.saveProject(project, saveAs ? null : projectPath)
    if (path) markSaved(path)
  } catch (e) {
    pushError(`Couldn't save: ${(e as Error).message}`)
  }
}

async function openProject(path?: string) {
  if (useStore.getState().dirty && !confirm('Discard unsaved changes?')) return
  try {
    const r = path ? await window.api.openProjectPath(path) : await window.api.openProject()
    if (!r) return
    useStore.getState().loadProject(r.project, r.path)
    useStore.setState({ aux: {} })
    for (const m of r.project.media) prepareMedia(m)
    useStore.getState().setView('editor')
  } catch (e) {
    useStore.getState().pushError(`Couldn't open project: ${(e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}`)
  }
}

/** Start a fresh edit: open the editor and import the given files (or ask for them). */
async function newClip(paths?: string[]) {
  const { project, dirty } = useStore.getState()
  if (project.clips.length && dirty && !confirm(`Start a new clip? Unsaved changes to "${project.name}" will be lost.`)) return
  useStore.getState().loadProject(emptyProject(), null)
  useStore.setState({ aux: {} })
  useStore.getState().setView('editor')
  const files = paths ?? (await window.api.openMediaDialog())
  if (files.length) await importPaths(files)
}

function useShortcuts(openExport: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target instanceof HTMLElement ? e.target : null
      if (el?.closest('input, textarea, select, [contenteditable]')) {
        if (e.key === 'Escape') el.blur()
        return
      }
      const s = useStore.getState()
      if (s.view !== 'editor') {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') e.preventDefault(), openProject()
        return
      }
      const frame = 1 / (s.project.settings.fps || 30)
      const ctrl = e.ctrlKey || e.metaKey
      const k = e.key.toLowerCase()
      if (ctrl && k === 'z' && !e.shiftKey) return e.preventDefault(), s.undo()
      if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) return e.preventDefault(), s.redo()
      if (ctrl && k === 's') return e.preventDefault(), saveProject(e.shiftKey)
      if (ctrl && k === 'o') return e.preventDefault(), openProject()
      if (ctrl && k === 'e') return e.preventDefault(), openExport()
      if (ctrl) return
      switch (e.key) {
        case ' ':
          e.preventDefault()
          s.setPlaying(!s.playing)
          break
        case 's':
        case 'S':
          s.splitAtPlayhead()
          break
        case 'Delete':
        case 'Backspace':
          s.deleteSelection()
          break
        case 'i':
        case 'I':
          s.trimSelectedTo('in')
          break
        case 'o':
        case 'O':
          s.trimSelectedTo('out')
          break
        case 'j':
        case 'J':
          s.setPlayhead(s.playhead - 5)
          break
        case 'k':
        case 'K':
          s.setPlaying(false)
          break
        case 'l':
        case 'L':
          s.setPlayhead(s.playhead + 5)
          break
        case 't':
        case 'T':
          s.addText()
          break
        case 'ArrowLeft':
          e.preventDefault()
          s.setPlaying(false)
          s.setPlayhead(s.playhead - (e.shiftKey ? 1 : frame))
          break
        case 'ArrowRight':
          e.preventDefault()
          s.setPlaying(false)
          s.setPlayhead(s.playhead + (e.shiftKey ? 1 : frame))
          break
        case 'Home':
          s.setPlayhead(0)
          break
        case 'End':
          s.setPlayhead(Infinity)
          break
        case 'Escape':
          if (s.cropMode) s.setCropMode(false)
          else s.select(null)
          break
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openExport])
}

export default function App() {
  const [exporting, setExporting] = useState(false)
  const [cloud, setCloud] = useState<{ share?: { filePath?: string }; settings?: boolean }>({})
  const [clipsRefresh, setClipsRefresh] = useState(0)
  const [ffmpeg, setFfmpeg] = useState(true)
  const [dropping, setDropping] = useState(false)
  const view = useStore((s) => s.view)
  const name = useStore((s) => s.project.name)
  const dirty = useStore((s) => s.dirty)
  const hasClips = useStore((s) => s.project.clips.length > 0)
  const errors = useStore((s) => s.errors)
  const openExport = () => hasClips && setExporting(true)
  useShortcuts(openExport)

  useEffect(() => {
    window.api.status().then((st) => setFfmpeg(st.ffmpeg))
    window.api.takePendingProject().then((p) => {
      if (p) openProject(p)
    })
    return window.api.onOpenProjectFile((p) => openProject(p))
  }, [])
  useEffect(() => {
    document.title = view === 'home' ? 'ClipNShip' : `${dirty ? '• ' : ''}${name} — ClipNShip`
  }, [name, dirty, view])
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (useStore.getState().dirty && useStore.getState().project.clips.length) e.returnValue = false
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [])

  // Drop files from Explorer: on the dashboard they start a new clip, in the editor they're imported.
  const isFileDrag = (e: React.DragEvent) => e.dataTransfer.types.includes('Files')
  const onDrop = (e: React.DragEvent) => {
    setDropping(false)
    if (!isFileDrag(e)) return
    e.preventDefault()
    const paths = [...e.dataTransfer.files].map((f) => window.api.pathForFile(f)).filter(Boolean)
    const proj = paths.find((p) => p.toLowerCase().endsWith('.clipnship'))
    if (proj) return void openProject(proj)
    if (!paths.length) return
    if (useStore.getState().view === 'home') newClip(paths)
    else importPaths(paths)
  }
  const goHome = () => {
    useStore.getState().setView('home')
    setClipsRefresh((n) => n + 1)
  }

  return (
    <div
      className="flex h-screen flex-col bg-ink-950 text-ink-200"
      onDragOver={(e) => {
        if (isFileDrag(e)) {
          e.preventDefault()
          setDropping(true)
        }
      }}
      onDragLeave={(e) => e.relatedTarget === null && setDropping(false)}
      onDrop={onDrop}
    >
      {!ffmpeg && (
        <div className="flex items-center gap-2 bg-amber-500/15 px-4 py-2 text-xs text-amber-200">
          <Icon name="warn" className="h-4 w-4" />
          FFmpeg isn't installed yet. Close the app, run <code className="rounded bg-black/30 px-1">npm run setup</code> in the project folder, then start it again.
        </div>
      )}

      {view === 'home' ? (
        <div className="min-h-0 flex-1">
          <Home
            refreshKey={clipsRefresh}
            onNewClip={() => newClip()}
            onUploadFile={(filePath) => setCloud((c) => ({ ...c, share: { filePath } }))}
            onOpenProject={() => openProject()}
            openSettings={() => setCloud((c) => ({ ...c, settings: true }))}
          />
        </div>
      ) : (
        <>
          <header className="flex h-12 flex-none items-center gap-2 border-b border-ink-700 bg-ink-900 px-3">
            <button className="btn-tool" onClick={goHome} title="Back to your shared clips">
              <Icon name="back" /> Clips
            </button>
            <div className="mx-1 h-5 w-px bg-ink-700" />
            <button className="btn-icon" onClick={() => openProject()} title="Open project (Ctrl+O)">
              <Icon name="folder" />
            </button>
            <button className="btn-icon" onClick={() => saveProject()} title="Save project (Ctrl+S)">
              <Icon name="save" />
            </button>
            <div className="flex flex-1 justify-center">
              <input
                className="w-72 rounded-md bg-transparent px-2 py-1 text-center text-sm text-white hover:bg-ink-800 focus:bg-ink-800 focus:outline-none"
                value={name}
                onChange={(e) => useStore.getState().edit((p) => void (p.name = e.target.value), 'rename')}
                spellCheck={false}
              />
            </div>
            <button className="btn-tool bg-ink-800" disabled={!hasClips} onClick={openExport} title="Render a video file to your PC (Ctrl+E)">
              <Icon name="save" /> Save to PC
            </button>
            <button
              className="btn-primary px-4"
              disabled={!hasClips}
              onClick={() => setCloud((c) => ({ ...c, share: {} }))}
              title="Render, upload and get a link (works in Discord)"
            >
              <Icon name="link" className="h-4 w-4" /> Share
            </button>
          </header>

          <div className="flex min-h-0 flex-1">
            <aside className="w-64 flex-none border-r border-ink-700 bg-ink-900">
              <MediaBin />
            </aside>
            <main className="min-w-0 flex-1 bg-ink-950 p-3">
              <Preview />
            </main>
            <aside className="w-80 flex-none overflow-y-auto border-l border-ink-700 bg-ink-900">
              <Inspector />
            </aside>
          </div>

          <section className="h-[300px] flex-none border-t border-ink-700 bg-ink-900">
            <Timeline />
          </section>
        </>
      )}

      {exporting && <ExportDialog onClose={() => setExporting(false)} />}
      {cloud.share && (
        <ShareDialog
          key={cloud.share.filePath ?? 'timeline'}
          filePath={cloud.share.filePath}
          onClose={() => setCloud((c) => ({ ...c, share: undefined }))}
          openSettings={() => setCloud((c) => ({ ...c, settings: true, share: undefined }))}
          onShared={() => setClipsRefresh((n) => n + 1)}
          onBackToClips={() => {
            setCloud((c) => ({ ...c, share: undefined }))
            goHome()
          }}
        />
      )}
      {cloud.settings && (
        <CloudSettingsDialog onClose={() => setCloud((c) => ({ ...c, settings: false }))} onSaved={() => setClipsRefresh((n) => n + 1)} />
      )}

      {dropping && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center border-4 border-dashed border-accent bg-accent/10">
          <div className="rounded-xl bg-ink-900 px-6 py-4 text-sm text-white shadow-xl">{view === 'home' ? 'Drop to start a new clip' : 'Drop to import'}</div>
        </div>
      )}

      <div className="fixed bottom-4 right-4 z-50 w-96 space-y-2">
        {errors.map((err, i) => (
          <div key={i} className="flex gap-2 rounded-lg border border-red-500/40 bg-ink-900 p-3 text-xs text-red-200 shadow-xl">
            <Icon name="warn" className="h-4 w-4 flex-none text-red-400" />
            <span className="flex-1 whitespace-pre-wrap break-words">{err}</span>
            <button className="text-ink-400 hover:text-white" onClick={() => useStore.getState().dismissError(i)}>
              <Icon name="close" className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}
