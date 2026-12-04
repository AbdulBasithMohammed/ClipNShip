import { useStore } from '../state/project'
import { Icon, LogoMark, YouTubeMark } from './Icons'
import { Corners, TitleBar, Wordmark } from './ui'

/** Start screen: new clip, open a project, or resume the draft in progress. */
export function Home(props: {
  onNewClip: () => void
  onOpenProject: () => void
  onUploadFile: (path: string) => void
  onOpenConnections: () => void
  /** Shown under the title bar (e.g. the missing-FFmpeg warning). */
  banner?: React.ReactNode
}) {
  const project = useStore((s) => s.project)
  const aux = useStore((s) => s.aux)
  const draftThumb = project.clips[0] && aux[project.clips[0].mediaId]?.thumbs?.[0]

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TitleBar>
        <div className="px-1.5">
          <Wordmark size={20} />
        </div>
        <div className="flex-1" />
        <button className="btn-icon" title="Connections (YouTube, Discord)" onClick={props.onOpenConnections}>
          <Icon name="gear" />
        </button>
      </TitleBar>
      {props.banner}

      <div className="min-h-0 flex-1 overflow-y-auto border-t border-base-line">
        <div className="mx-auto max-w-[960px] px-8 pb-12 pt-10">
          {project.clips.length > 0 && (
            <button
              className="group mb-6 flex w-full items-center gap-4 rounded-lg border border-base-700 bg-base-900 p-2 pr-3 text-left transition-colors hover:border-base-600 hover:bg-base-850"
              onClick={() => useStore.getState().setView('editor')}
            >
              {draftThumb ? <img src={draftThumb} className="h-12 w-[86px] rounded-[5px] object-cover" /> : <div className="h-12 w-[86px] rounded-[5px] bg-base-800" />}
              <div className="min-w-0 flex-1">
                <div className="meta flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-acid" /> Draft in progress
                </div>
                <div className="mt-0.5 truncate text-[13.5px] font-medium text-fg-100">{project.name}</div>
              </div>
              <span className="flex items-center gap-1 text-sm text-fg-300 group-hover:text-fg-100">
                Resume editing <Icon name="arrowLeft" className="h-3.5 w-3.5 rotate-180" />
              </span>
            </button>
          )}

          <div className="relative flex h-[420px] flex-col items-center justify-center rounded-xl border border-base-line bg-base-900 px-6 text-center">
            <Corners inset={18} len={28} className="text-base-600" />
            <LogoMark size={36} />
            <h2 className="mt-5 text-[19px] font-semibold tracking-[-0.02em] text-fg-100">Make a clip</h2>
            <p className="mt-1.5 max-w-sm text-sm text-fg-500">Trim a video, add text or music, then upload it to YouTube and post it to Discord, or export it to your PC.</p>
            <div className="mt-6 flex flex-wrap justify-center gap-2">
              <button className="btn-primary px-3.5" onClick={props.onNewClip}>
                <Icon name="plus" strokeWidth={2.2} /> New clip
              </button>
              <button className="btn-secondary" onClick={props.onOpenProject} title="Open a saved project (Ctrl+O)">
                <Icon name="folder" /> Open project
              </button>
              <button
                className="btn-secondary"
                onClick={async () => {
                  const p = await window.api.pickVideo()
                  if (p) props.onUploadFile(p)
                }}
                title="Upload a finished video (like a VOD) to YouTube as it is"
              >
                <YouTubeMark size={14} /> Upload a video
              </button>
            </div>
            <div className="meta mt-6">or drop a file anywhere in this window</div>
          </div>
        </div>
      </div>
    </div>
  )
}
