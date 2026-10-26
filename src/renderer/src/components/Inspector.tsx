import type { ReactNode } from 'react'
import { FONTS, TRANSITION_TYPES, type AudioClip, type CropRect, type TextOverlay, type VideoClip } from '@shared/types'
import { clipDuration, formatTime } from '@shared/timeline'
import { mediaById, useStore } from '../state/project'
import { Icon } from './Icons'

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="border-b border-ink-700 px-4 py-3">
      <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-400">{title}</h3>
      <div className="space-y-2.5">{children}</div>
    </div>
  )
}

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex items-center gap-3 text-xs text-ink-200">
      <span className="w-20 flex-none text-ink-400">{label}</span>
      <div className="flex min-w-0 flex-1 items-center gap-2">{children}</div>
    </label>
  )
}

export function Slider(props: { value: number; min: number; max: number; step: number; onChange: (v: number) => void; format?: (v: number) => string }) {
  return (
    <>
      <input type="range" className="min-w-0 flex-1" min={props.min} max={props.max} step={props.step} value={props.value} onChange={(e) => props.onChange(Number(e.target.value))} />
      <span className="w-12 text-right font-mono text-[11px] tabular-nums text-ink-400">{props.format ? props.format(props.value) : props.value}</span>
    </>
  )
}

function NumberField(props: { value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number; suffix?: string }) {
  return (
    <div className="flex items-center gap-1">
      <input
        type="number"
        className="input w-24"
        step={props.step ?? 0.01}
        min={props.min}
        max={props.max}
        value={Math.round(props.value * 1000) / 1000}
        onChange={(e) => {
          const v = Number(e.target.value)
          if (isFinite(v)) props.onChange(v)
        }}
      />
      {props.suffix && <span className="text-ink-400">{props.suffix}</span>}
    </div>
  )
}

export function Segmented<T extends string | number>(props: { value: T; options: { value: T; label: ReactNode; title?: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="flex rounded-md bg-ink-800 p-0.5">
      {props.options.map((o) => (
        <button
          key={String(o.value)}
          title={o.title}
          className={`flex-1 rounded px-2 py-1 text-[11px] ${o.value === props.value ? 'bg-ink-600 text-white' : 'text-ink-400 hover:text-ink-200'}`}
          onClick={() => props.onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]
const pct = (v: number) => `${Math.round(v * 100)}%`
const secs = (v: number) => `${v.toFixed(1)}s`

export function Inspector() {
  const selection = useStore((s) => s.selection)
  const project = useStore((s) => s.project)
  if (selection?.kind === 'clip') {
    const c = project.clips.find((x) => x.id === selection.id)
    if (c) return <ClipInspector clip={c} index={project.clips.indexOf(c)} />
  }
  if (selection?.kind === 'audio') {
    const a = project.audioClips.find((x) => x.id === selection.id)
    if (a) return <AudioInspector clip={a} />
  }
  if (selection?.kind === 'text') {
    const t = project.texts.find((x) => x.id === selection.id)
    if (t) return <TextInspector t={t} />
  }
  return <ProjectInspector />
}

function Header({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <div className="border-b border-ink-700 px-4 py-3">
      <div className="truncate text-sm font-semibold text-white">{title}</div>
      {subtitle && <div className="truncate text-[11px] text-ink-400">{subtitle}</div>}
    </div>
  )
}

const ASPECTS: { label: string; r: number | null }[] = [
  { label: 'Free', r: null },
  { label: '16:9', r: 16 / 9 },
  { label: '9:16', r: 9 / 16 },
  { label: '1:1', r: 1 },
  { label: '4:5', r: 4 / 5 },
  { label: '4:3', r: 4 / 3 }
]

function ClipInspector({ clip, index }: { clip: VideoClip; index: number }) {
  const project = useStore((s) => s.project)
  const cropMode = useStore((s) => s.cropMode)
  const m = mediaById(project, clip.mediaId)
  const u = (patch: Partial<VideoClip>, key?: string) => useStore.getState().updateClip(clip.id, patch, key ? `${key}-${clip.id}` : undefined)

  const applyAspect = (r: number | null) => {
    if (!m?.video) return
    if (r === null) return u({ crop: clip.crop ?? { x: 0, y: 0, w: 1, h: 1 } })
    const srcR = m.video.width / m.video.height
    // largest centered box with the requested aspect
    let w = 1
    let h = 1
    if (r < srcR) w = r / srcR
    else h = srcR / r
    u({ crop: { x: (1 - w) / 2, y: (1 - h) / 2, w, h } })
  }
  const crop = clip.crop

  return (
    <div>
      <Header title={m?.name ?? 'Clip'} subtitle={m?.video ? `${m.video.width}×${m.video.height} · ${formatTime(clipDuration(clip))} on timeline` : undefined} />
      <Section title="Timing">
        <Row label="Start in clip">
          <NumberField value={clip.in} min={0} max={clip.out - 0.1} suffix="s" onChange={(v) => u({ in: Math.max(0, Math.min(clip.out - 0.1, v)) })} />
        </Row>
        <Row label="End in clip">
          <NumberField value={clip.out} min={clip.in + 0.1} max={m?.duration} suffix="s" onChange={(v) => u({ out: Math.min(m?.duration ?? v, Math.max(clip.in + 0.1, v)) })} />
        </Row>
        <Row label="Speed">
          <select className="input" value={clip.speed} onChange={(e) => u({ speed: Number(e.target.value) })}>
            {SPEEDS.map((s) => (
              <option key={s} value={s}>
                {s}x
              </option>
            ))}
          </select>
        </Row>
      </Section>
      <Section title="Frame">
        <Row label="Fit">
          <Segmented
            value={clip.fit}
            onChange={(fit) => u({ fit })}
            options={[
              { value: 'contain', label: 'Fit', title: 'Show the whole frame (letterbox if needed)' },
              { value: 'cover', label: 'Fill', title: 'Fill the canvas (crops edges)' },
              { value: 'stretch', label: 'Stretch' }
            ]}
          />
        </Row>
        <Row label="Rotate / flip">
          <button className="btn-icon" title="Rotate left" onClick={() => u({ rotate: (((clip.rotate + 270) % 360) as VideoClip['rotate']) })}>
            <Icon name="rotl" />
          </button>
          <button className="btn-icon" title="Rotate right" onClick={() => u({ rotate: (((clip.rotate + 90) % 360) as VideoClip['rotate']) })}>
            <Icon name="rotr" />
          </button>
          <button className={`btn-icon ${clip.flipH ? 'text-accent-soft' : ''}`} title="Flip horizontally" onClick={() => u({ flipH: !clip.flipH })}>
            <Icon name="fliph" />
          </button>
          <button className={`btn-icon ${clip.flipV ? 'text-accent-soft' : ''}`} title="Flip vertically" onClick={() => u({ flipV: !clip.flipV })}>
            <Icon name="flipv" />
          </button>
          <span className="text-[11px] text-ink-400">{clip.rotate}°</span>
        </Row>
        <Row label="Crop">
          <button className={`btn-tool ${cropMode ? 'bg-accent text-white' : ''}`} onClick={() => useStore.getState().setCropMode(!cropMode)}>
            <Icon name="crop" /> {cropMode ? 'Done' : 'Crop'}
          </button>
          {crop && (
            <button className="btn-tool" onClick={() => u({ crop: null })}>
              Reset
            </button>
          )}
        </Row>
        {(cropMode || crop) && (
          <>
            <div className="flex flex-wrap gap-1 pl-[92px]">
              {ASPECTS.map((a) => (
                <button key={a.label} className="chip" onClick={() => (useStore.getState().setCropMode(true), applyAspect(a.r))}>
                  {a.label}
                </button>
              ))}
            </div>
            {crop && m?.video && <CropFields crop={crop} w={m.video.width} h={m.video.height} onChange={(c) => u({ crop: c }, 'cropfield')} />}
          </>
        )}
      </Section>
      <Section title="Audio">
        <Row label="Volume">
          <button className="btn-icon" title={clip.muted ? 'Unmute' : 'Mute'} onClick={() => u({ muted: !clip.muted })}>
            <Icon name={clip.muted ? 'mute' : 'volume'} />
          </button>
          <Slider value={clip.volume} min={0} max={2} step={0.01} format={pct} onChange={(v) => u({ volume: v }, 'vol')} />
        </Row>
        {!m?.audio && <p className="text-[11px] text-ink-400">This clip has no sound.</p>}
      </Section>
      <Section title="Fades">
        <Row label="Fade in">
          <Slider value={clip.fadeIn} min={0} max={Math.min(5, clipDuration(clip) / 2)} step={0.05} format={secs} onChange={(v) => u({ fadeIn: v }, 'fi')} />
        </Row>
        <Row label="Fade out">
          <Slider value={clip.fadeOut} min={0} max={Math.min(5, clipDuration(clip) / 2)} step={0.05} format={secs} onChange={(v) => u({ fadeOut: v }, 'fo')} />
        </Row>
      </Section>
      {index > 0 && (
        <Section title="Transition from previous clip">
          <Row label="Type">
            <select
              className="input"
              value={clip.transitionIn?.type ?? ''}
              onChange={(e) => u({ transitionIn: e.target.value ? { type: e.target.value as never, duration: clip.transitionIn?.duration ?? 0.75 } : null })}
            >
              <option value="">None (cut)</option>
              {TRANSITION_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t[0].toUpperCase() + t.slice(1).replace(/(left|right|open|close|black|white)$/, ' $1')}
                </option>
              ))}
            </select>
          </Row>
          {clip.transitionIn && (
            <Row label="Duration">
              <Slider value={clip.transitionIn.duration} min={0.1} max={3} step={0.05} format={secs} onChange={(v) => u({ transitionIn: { ...clip.transitionIn!, duration: v } }, 'trd')} />
            </Row>
          )}
        </Section>
      )}
    </div>
  )
}

function CropFields({ crop, w, h, onChange }: { crop: CropRect; w: number; h: number; onChange: (c: CropRect) => void }) {
  const px = (v: number, total: number) => Math.round(v * total)
  const set = (k: keyof CropRect, v: number, total: number) => {
    const n = { ...crop, [k]: Math.max(0, Math.min(1, v / total)) }
    n.w = Math.min(n.w, 1 - n.x)
    n.h = Math.min(n.h, 1 - n.y)
    onChange(n)
  }
  return (
    <div className="grid grid-cols-2 gap-2 pl-[92px] text-[11px] text-ink-400">
      {([['x', w], ['y', h], ['w', w], ['h', h]] as const).map(([k, total]) => (
        <label key={k} className="flex items-center gap-1">
          {k.toUpperCase()}
          <input type="number" className="input w-full" value={px(crop[k], total)} onChange={(e) => set(k, Number(e.target.value), total)} />
        </label>
      ))}
    </div>
  )
}

function AudioInspector({ clip }: { clip: AudioClip }) {
  const project = useStore((s) => s.project)
  const m = mediaById(project, clip.mediaId)
  const u = (patch: Partial<AudioClip>, key?: string) => useStore.getState().updateAudio(clip.id, patch, key ? `${key}-${clip.id}` : undefined)
  const D = clipDuration(clip)
  return (
    <div>
      <Header title={m?.name ?? 'Audio'} subtitle={`Audio track ${clip.track + 1} · ${formatTime(D)}`} />
      <Section title="Timing">
        <Row label="Starts at">
          <NumberField value={clip.start} min={0} suffix="s" onChange={(v) => u({ start: Math.max(0, v) })} />
        </Row>
        <Row label="Start in file">
          <NumberField value={clip.in} min={0} suffix="s" onChange={(v) => u({ in: Math.max(0, Math.min(clip.out - 0.1, v)) })} />
        </Row>
        <Row label="End in file">
          <NumberField value={clip.out} suffix="s" onChange={(v) => u({ out: Math.min(m?.duration ?? v, Math.max(clip.in + 0.1, v)) })} />
        </Row>
      </Section>
      <Section title="Sound">
        <Row label="Volume">
          <Slider value={clip.volume} min={0} max={2} step={0.01} format={pct} onChange={(v) => u({ volume: v }, 'vol')} />
        </Row>
        <Row label="Fade in">
          <Slider value={clip.fadeIn} min={0} max={Math.min(10, D / 2)} step={0.05} format={secs} onChange={(v) => u({ fadeIn: v }, 'fi')} />
        </Row>
        <Row label="Fade out">
          <Slider value={clip.fadeOut} min={0} max={Math.min(10, D / 2)} step={0.05} format={secs} onChange={(v) => u({ fadeOut: v }, 'fo')} />
        </Row>
        <p className="text-[11px] text-ink-400">Preview plays at most 100% volume; exports use the exact level.</p>
      </Section>
    </div>
  )
}

const TEXT_PRESETS: { label: string; patch: Partial<TextOverlay> }[] = [
  { label: 'Title', patch: { x: 0.5, y: 0.45, size: 0.12, bold: true, outline: true, box: false } },
  { label: 'Lower third', patch: { x: 0.3, y: 0.82, size: 0.06, bold: true, outline: false, box: true, boxOpacity: 0.6 } },
  { label: 'Caption', patch: { x: 0.5, y: 0.9, size: 0.05, bold: false, outline: true, box: true, boxOpacity: 0.45 } }
]

function TextInspector({ t }: { t: TextOverlay }) {
  const u = (patch: Partial<TextOverlay>, key?: string) => useStore.getState().updateText(t.id, patch, key ? `${key}-${t.id}` : undefined)
  return (
    <div>
      <Header title="Text" subtitle={`${formatTime(t.start)} – ${formatTime(t.end)}`} />
      <Section title="Content">
        <textarea className="input h-20 w-full resize-none" value={t.text} onChange={(e) => u({ text: e.target.value }, 'txt')} />
        <div className="flex flex-wrap gap-1">
          {TEXT_PRESETS.map((p) => (
            <button key={p.label} className="chip" onClick={() => u(p.patch)}>
              {p.label}
            </button>
          ))}
        </div>
      </Section>
      <Section title="Style">
        <Row label="Font">
          <select className="input" value={t.font} onChange={(e) => u({ font: e.target.value })}>
            {Object.entries(FONTS).map(([k, f]) => (
              <option key={k} value={k}>
                {f.label}
              </option>
            ))}
          </select>
          <button className={`btn-icon font-bold ${t.bold ? 'text-accent-soft' : ''}`} title="Bold" onClick={() => u({ bold: !t.bold })}>
            B
          </button>
        </Row>
        <Row label="Size">
          <Slider value={t.size} min={0.02} max={0.3} step={0.005} format={(v) => `${Math.round(v * 1000) / 10}%`} onChange={(v) => u({ size: v }, 'size')} />
        </Row>
        <Row label="Color">
          <input type="color" className="h-7 w-10 cursor-pointer rounded bg-transparent" value={t.color} onChange={(e) => u({ color: e.target.value }, 'color')} />
          <label className="flex items-center gap-1 text-ink-400">
            <input type="checkbox" checked={t.outline} onChange={(e) => u({ outline: e.target.checked })} /> Outline
          </label>
        </Row>
        <Row label="Background">
          <label className="flex items-center gap-1 text-ink-400">
            <input type="checkbox" checked={t.box} onChange={(e) => u({ box: e.target.checked })} /> Box
          </label>
          {t.box && (
            <>
              <input type="color" className="h-7 w-10 cursor-pointer rounded bg-transparent" value={t.boxColor} onChange={(e) => u({ boxColor: e.target.value }, 'bcolor')} />
              <Slider value={t.boxOpacity} min={0} max={1} step={0.01} format={pct} onChange={(v) => u({ boxOpacity: v }, 'bop')} />
            </>
          )}
        </Row>
      </Section>
      <Section title="Position & timing">
        <Row label="Horizontal">
          <Slider value={t.x} min={0} max={1} step={0.005} format={pct} onChange={(v) => u({ x: v }, 'x')} />
        </Row>
        <Row label="Vertical">
          <Slider value={t.y} min={0} max={1} step={0.005} format={pct} onChange={(v) => u({ y: v }, 'y')} />
        </Row>
        <Row label="Start">
          <NumberField value={t.start} min={0} suffix="s" onChange={(v) => u({ start: Math.max(0, Math.min(t.end - 0.1, v)) })} />
        </Row>
        <Row label="End">
          <NumberField value={t.end} suffix="s" onChange={(v) => u({ end: Math.max(t.start + 0.1, v) })} />
        </Row>
        <Row label="Fade">
          <Slider value={t.fade} min={0} max={2} step={0.05} format={secs} onChange={(v) => u({ fade: v }, 'tf')} />
        </Row>
        <p className="text-[11px] text-ink-400">Tip: drag the text in the preview to move it.</p>
      </Section>
    </div>
  )
}

const CANVAS_PRESETS = [
  { label: '16:9 · 1080p', w: 1920, h: 1080 },
  { label: '16:9 · 4K', w: 3840, h: 2160 },
  { label: '9:16 · Vertical', w: 1080, h: 1920 },
  { label: '1:1 · Square', w: 1080, h: 1080 },
  { label: '4:5 · Portrait', w: 1080, h: 1350 },
  { label: '21:9 · Cinema', w: 2560, h: 1080 }
]

function ProjectInspector() {
  const project = useStore((s) => s.project)
  const st = project.settings
  const u = useStore.getState().updateSettings
  const firstVideo = project.media.find((m) => m.video)
  return (
    <div>
      <Header title="Project" subtitle="Nothing selected" />
      <Section title="Canvas">
        <div className="flex flex-wrap gap-1">
          {firstVideo && (
            <button className="chip" onClick={() => u({ width: firstVideo.video!.width, height: firstVideo.video!.height, fps: Math.round(firstVideo.video!.fps * 1000) / 1000 })}>
              Match footage
            </button>
          )}
          {CANVAS_PRESETS.map((p) => (
            <button key={p.label} className={`chip ${st.width === p.w && st.height === p.h ? 'ring-1 ring-accent' : ''}`} onClick={() => u({ width: p.w, height: p.h })}>
              {p.label}
            </button>
          ))}
        </div>
        <Row label="Size">
          <input type="number" className="input w-20" value={st.width} min={16} step={2} onChange={(e) => u({ width: Math.max(16, Number(e.target.value) || st.width) }, 'cw')} />
          ×
          <input type="number" className="input w-20" value={st.height} min={16} step={2} onChange={(e) => u({ height: Math.max(16, Number(e.target.value) || st.height) }, 'ch')} />
        </Row>
        <Row label="Frame rate">
          <select className="input" value={st.fps} onChange={(e) => u({ fps: Number(e.target.value) })}>
            {[...new Set([23.976, 24, 25, 29.97, 30, 50, 59.94, 60, 120, st.fps])].sort((a, b) => a - b).map((f) => (
              <option key={f} value={f}>
                {f} fps
              </option>
            ))}
          </select>
        </Row>
        <Row label="Background">
          <input type="color" className="h-7 w-10 cursor-pointer rounded bg-transparent" value={st.background} onChange={(e) => u({ background: e.target.value }, 'bg')} />
          <span className="text-[11px] text-ink-400">Shows behind letterboxed clips</span>
        </Row>
      </Section>
      <Section title="Shortcuts">
        <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-ink-400">
          {[
            ['Space', 'Play / pause'],
            ['S', 'Split'],
            ['Del', 'Delete'],
            ['I / O', 'Trim start / end to playhead'],
            ['J / L', 'Back / forward 5s'],
            ['← / →', 'Step one frame'],
            ['T', 'Add text'],
            ['Ctrl+Z / Y', 'Undo / redo'],
            ['Ctrl+S', 'Save project'],
            ['Ctrl+E', 'Export']
          ].map(([k, v]) => (
            <div key={k} className="contents">
              <kbd className="font-mono text-ink-200">{k}</kbd>
              <span>{v}</span>
            </div>
          ))}
        </div>
      </Section>
    </div>
  )
}
