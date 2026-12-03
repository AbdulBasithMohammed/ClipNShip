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
import { Icon, LogoMark } from './components/Icons'
import { ask, ConfirmHost, Corners, TitleBar } from './components/ui'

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
  if (
    useStore.getState().dirty &&
    useStore.getState().project.clips.length &&
    !(await ask({ title: 'Discard unsaved changes?', message: `Opening another project will lose your changes to "${useStore.getState().project.name}".`, confirmLabel: 'Discard & open', danger: true }))
  )
    return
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
  if (
    project.clips.length &&
    dirty &&
    !(await ask({ title: 'Start a new clip?', message: `Unsaved changes to "${project.name}" will be lost.`, confirmLabel: 'Discard & start new', danger: true }))
  )
    return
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
      // a dialog is open: leave the keyboard to it
      if (document.querySelector('[role="dialog"]')) return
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
      className="flex h-screen flex-col bg-base-950 text-fg-200"
      onDragOver={(e) => {
        if (isFileDrag(e)) {
          e.preventDefault()
          setDropping(true)
        }
      }}
      onDragLeave={(e) => e.relatedTarget === null && setDropping(false)}
      onDrop={onDrop}
    >
      {view === 'home' ? (
        <Home
          refreshKey={clipsRefresh}
          onNewClip={() => newClip()}
          onUploadFile={(filePath) => setCloud((c) => ({ ...c, share: { filePath } }))}
          onOpenProject={() => openProject()}
          openSettings={() => setCloud((c) => ({ ...c, settings: true }))}
          banner={!ffmpeg && <FfmpegBanner />}
        />
      ) : (
        <>
          <TitleBar>
            <button className="flex items-center rounded-md p-1 hover:bg-base-800" onClick={goHome} title="Back to your clips">
              <LogoMark size={20} />
            </button>
            <nav className="flex min-w-0 items-center gap-1 text-sm">
              <button className="rounded-md px-1.5 py-1 text-fg-500 hover:bg-base-800 hover:text-fg-100" onClick={goHome} title="Back to your clips">
                Clips
              </button>
              <span className="text-fg-600">/</span>
              {/* auto-width name field: an invisible copy of the text sizes the grid cell */}
              <div className="inline-grid min-w-0 max-w-[360px] items-center">
                <span className="invisible col-start-1 row-start-1 truncate whitespace-pre px-2 text-sm font-medium">{name || ' '}</span>
                <input
                  className="col-start-1 row-start-1 w-full min-w-[60px] rounded-md border border-transparent bg-transparent px-1.5 py-1 text-sm font-medium text-fg-100 hover:border-base-700 focus:border-acid/60 focus:bg-base-950 focus:outline-none"
                  value={name}
                  onChange={(e) => useStore.getState().edit((p) => void (p.name = e.target.value), 'rename')}
                  spellCheck={false}
                  title="Rename project"
                  size={1}
                />
              </div>
              {dirty && <span className="h-1.5 w-1.5 flex-none rounded-full bg-fg-500" title="Unsaved changes" />}
            </nav>
            <div className="flex-1" />
            <button className="btn-icon" onClick={() => openProject()} title="Open project (Ctrl+O)">
              <Icon name="folder" />
            </button>
            <button className="btn-icon" onClick={() => saveProject()} title="Save project (Ctrl+S)">
              <Icon name="save" />
            </button>
            <div className="hairline mx-1.5" />
            <button className="btn-secondary h-7" disabled={!hasClips} onClick={openExport} title="Render a video file to your PC (Ctrl+E)">
              <Icon name="export" className="h-3.5 w-3.5" /> Export
            </button>
            <button className="btn-primary h-7 px-3.5" disabled={!hasClips} onClick={() => setCloud((c) => ({ ...c, share: {} }))} title="Render, upload and get a link (works in Discord)">
              <Icon name="link" className="h-3.5 w-3.5" strokeWidth={2.2} /> Share
            </button>
          </TitleBar>
          {!ffmpeg && <FfmpegBanner />}

          <div className="flex min-h-0 flex-1 border-t border-base-line">
            <aside className="w-[248px] flex-none border-r border-base-line bg-base-900">
              <MediaBin />
            </aside>
            <main className="min-w-0 flex-1 bg-base-950">
              <Preview />
            </main>
            <aside className="w-[300px] flex-none overflow-y-auto border-l border-base-line bg-base-900">
              <Inspector />
            </aside>
          </div>

          <section className="h-[296px] flex-none border-t border-base-line bg-base-900">
            <Timeline />
          </section>
        </>
      )}

      <ConfirmHost />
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
        <div className="pointer-events-none fixed inset-0 z-40 animate-fade-in bg-base-975/80">
          <Corners inset={20} len={36} weight={2} />
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2">
            <Icon name="import" className="h-6 w-6 text-acid" />
            <div className="text-[15px] font-medium text-fg-100">{view === 'home' ? 'Drop to start a new clip' : 'Drop to import'}</div>
            <div className="meta">Video · audio · .clipnship projects</div>
          </div>
        </div>
      )}

      <div className="fixed bottom-4 right-4 z-50 w-[380px] space-y-2">
        {errors.map((err, i) => (
          <div key={i} className="flex animate-pop-in gap-2.5 rounded-lg border border-base-700 bg-base-850 p-3 text-xs text-fg-200 shadow-pop">
            <span className="mt-0.5 h-3.5 w-0.5 flex-none rounded-full bg-danger" />
            <span className="flex-1 whitespace-pre-wrap break-words leading-[18px]">{err}</span>
            <button className="btn-icon btn-sm -my-1 -mr-1 h-6 w-6" onClick={() => useStore.getState().dismissError(i)} title="Dismiss">
              <Icon name="close" className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}

function FfmpegBanner() {
  return (
    <div className="flex items-center gap-2 border-t border-warn/20 bg-warn/[0.07] px-4 py-2 text-xs text-fg-200">
      <Icon name="warn" className="h-3.5 w-3.5 text-warn" />
      FFmpeg isn't installed yet. Close the app, run <code className="rounded-[4px] bg-base-800 px-1 font-mono text-2xs">npm run setup</code> in the project folder, then start it again.
    </div>
  )
}
