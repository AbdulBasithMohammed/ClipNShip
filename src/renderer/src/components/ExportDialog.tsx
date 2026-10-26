import { useEffect, useMemo, useState } from 'react'
import type { EncoderBackend, EncoderSupport, ExportPlan, ExportProgress, ExportSettings, ResolutionChoice } from '@shared/types'
import { formatTime, outputSize, uid } from '@shared/timeline'
import { useStore } from '../state/project'
import { Icon } from './Icons'
import { Row, Section, Segmented } from './Inspector'

const STORAGE_KEY = 'clipnship.export.v1'

const DEFAULTS: Omit<ExportSettings, 'outputPath'> = {
  mode: 'auto',
  resolution: 'source',
  fps: 'source',
  preset: 'max',
  videoCodec: 'auto',
  encoder: 'cpu',
  crf: 16,
  speedPreset: 'slow',
  container: 'mp4',
  audioCodec: 'aac',
  audioBitrate: 320,
  keep10bit: true
}

function loadSettings(): Omit<ExportSettings, 'outputPath'> {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') }
  } catch {
    return DEFAULTS
  }
}

const RESOLUTIONS: { value: ResolutionChoice; label: string }[] = [
  { value: 'source', label: 'Source' },
  { value: '720', label: '720p' },
  { value: '1080', label: '1080p' },
  { value: '1440', label: '1440p' },
  { value: '2160', label: '4K' },
  { value: '4320', label: '8K' }
]

const PRESETS = [
  { value: 'max', title: 'Max quality', desc: 'Transparent quality, sensible size (CRF 16 H.264 / 17 HEVC)', icon: 'sparkle' },
  { value: 'visually-lossless', title: 'Visually lossless', desc: 'Archive-grade, large files (CRF 12–13)', icon: 'check' },
  { value: 'gpu', title: 'Fast (GPU)', desc: 'Hardware encoder, much faster, slightly larger', icon: 'bolt' },
  { value: 'custom', title: 'Custom', desc: 'Pick CRF and speed yourself', icon: 'gpu' }
] as const

type Phase = { kind: 'setup' } | { kind: 'running'; jobId: string; progress?: ExportProgress } | { kind: 'done'; path: string; seconds: number; plan: ExportPlan } | { kind: 'error'; message: string }

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const project = useStore((s) => s.project)
  const [s, setS] = useState(loadSettings)
  const [plan, setPlan] = useState<ExportPlan | null>(null)
  const [encoders, setEncoders] = useState<EncoderSupport | null>(null)
  const [phase, setPhase] = useState<Phase>({ kind: 'setup' })
  const set = (patch: Partial<typeof s>) => setS((old) => ({ ...old, ...patch }))

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(s))
    } catch {
      /* storage unavailable */
    }
  }, [s])

  useEffect(() => {
    window.api.detectEncoders().then(setEncoders).catch(() => setEncoders({ h264: ['cpu'], hevc: ['cpu'], av1: ['cpu'] }))
  }, [])

  // live plan: is lossless possible, final size, warnings
  useEffect(() => {
    let alive = true
    const t = setTimeout(() => {
      window.api
        .planExport(project, { ...s, outputPath: '' })
        .then((p) => alive && setPlan(p))
        .catch(() => {})
    }, 120)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [project, s])

  useEffect(() => {
    if (phase.kind !== 'running') return
    return window.api.onExportProgress((p) => {
      if (p.jobId === phase.jobId) setPhase((old) => (old.kind === 'running' ? { ...old, progress: p } : old))
    })
  }, [phase.kind === 'running' ? phase.jobId : null])

  const codecKey = s.videoCodec === 'auto' ? sourceCodec(project) : s.videoCodec
  const backends: EncoderBackend[] = encoders?.[codecKey] ?? ['cpu']
  const gpuBackends = backends.filter((b) => b !== 'cpu')

  // keep the encoder valid for the chosen codec / preset
  useEffect(() => {
    if (!encoders) return
    if (s.preset === 'gpu' && s.encoder === 'cpu' && gpuBackends.length) set({ encoder: gpuBackends[0] })
    else if (!backends.includes(s.encoder)) set({ encoder: 'cpu' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [encoders, codecKey, s.preset])

  const effectiveMode = plan?.mode ?? 'reencode'
  const dims = useMemo(() => Object.fromEntries(RESOLUTIONS.map((r) => [r.value, outputSize(project.settings, r.value)])), [project.settings])

  const start = async () => {
    const name = `${(project.name || 'export').replace(/[\\/:*?"<>|]/g, '_')}.${s.container}`
    const out = await window.api.saveExportDialog(name, s.container)
    if (!out) return
    const jobId = uid('job')
    setPhase({ kind: 'running', jobId })
    const r = await window.api.startExport(jobId, project, { ...s, outputPath: out })
    if (r.ok) setPhase({ kind: 'done', path: out, seconds: r.seconds, plan: r.plan })
    else if (r.cancelled) setPhase({ kind: 'setup' })
    else setPhase({ kind: 'error', message: r.error })
  }

  const audioOptions = s.container === 'mp4' ? (['aac', 'opus', 'flac'] as const) : s.container === 'mov' ? (['aac', 'pcm', 'flac'] as const) : (['aac', 'opus', 'flac', 'pcm'] as const)
  useEffect(() => {
    if (!(audioOptions as readonly string[]).includes(s.audioCodec)) set({ audioCodec: 'aac' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.container])

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && phase.kind !== 'running' && onClose()}>
      <div className="flex max-h-[90vh] w-[680px] flex-col overflow-hidden rounded-xl border border-ink-700 bg-ink-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-ink-700 px-5 py-3">
          <h2 className="text-base font-semibold text-white">Export</h2>
          {phase.kind !== 'running' && (
            <button className="btn-icon" onClick={onClose}>
              <Icon name="close" />
            </button>
          )}
        </div>

        {phase.kind === 'running' && <Running phase={phase} />}
        {phase.kind === 'done' && <Done phase={phase} onClose={onClose} />}
        {phase.kind === 'error' && (
          <div className="space-y-3 p-5">
            <div className="flex items-center gap-2 text-red-400">
              <Icon name="warn" /> Export failed
            </div>
            <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded bg-ink-950 p-3 text-[11px] text-ink-200">{phase.message}</pre>
            <button className="btn-tool" onClick={() => setPhase({ kind: 'setup' })}>
              Back
            </button>
          </div>
        )}

        {phase.kind === 'setup' && (
          <>
            <div className="min-h-0 flex-1 overflow-y-auto">
              <Section title="Resolution">
                <div className="grid grid-cols-6 gap-1.5">
                  {RESOLUTIONS.map((r) => (
                    <button key={r.value} onClick={() => set({ resolution: r.value })} className={`rounded-lg px-2 py-2 text-center ring-1 ${s.resolution === r.value ? 'bg-accent/20 text-white ring-accent' : 'bg-ink-800 text-ink-200 ring-ink-700 hover:ring-ink-600'}`}>
                      <div className="text-sm font-semibold">{r.label}</div>
                      <div className="text-[10px] text-ink-400">
                        {dims[r.value].width}×{dims[r.value].height}
                      </div>
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-ink-400">Every resolution is free, including 4K and 8K.</p>
                <Row label="Frame rate">
                  <select className="input" value={String(s.fps)} onChange={(e) => set({ fps: e.target.value === 'source' ? 'source' : Number(e.target.value) })}>
                    <option value="source">Project ({project.settings.fps} fps)</option>
                    {[24, 25, 30, 50, 60, 120].map((f) => (
                      <option key={f} value={f}>
                        {f} fps
                      </option>
                    ))}
                  </select>
                </Row>
              </Section>

              <Section title="Method">
                <Segmented
                  value={s.mode}
                  onChange={(mode) => set({ mode })}
                  options={[
                    { value: 'auto', label: 'Automatic' },
                    { value: 'lossless', label: 'Lossless copy', title: 'Copy the original video data without re-encoding' },
                    { value: 'reencode', label: 'Re-encode' }
                  ]}
                />
                {plan && (
                  <div className={`rounded-lg p-3 text-xs ${effectiveMode === 'lossless' ? 'bg-emerald-500/10 text-emerald-300' : 'bg-ink-800 text-ink-200'}`}>
                    {effectiveMode === 'lossless' ? (
                      <div className="flex gap-2">
                        <Icon name="check" className="h-4 w-4 flex-none" />
                        <span>
                          <b>Lossless:</b> the original video and audio are copied untouched, so quality is identical to your source, and it's nearly instant.
                        </span>
                      </div>
                    ) : (
                      <div className="flex gap-2">
                        <Icon name="info" className="h-4 w-4 flex-none" />
                        <span>
                          <b>Re-encode</b> at high quality.{' '}
                          {!plan.losslessPossible
                            ? `Lossless isn't possible because ${plan.reasons.join('; ')}.`
                            : plan.losslessShift > 0.1
                              ? `Lossless copy is possible, but your video only has a keyframe every few seconds, so cuts would start up to ${plan.losslessShift.toFixed(1)}s early. Choose "Lossless copy" if that's fine.`
                              : 'Lossless copy is also available for this edit.'}
                        </span>
                      </div>
                    )}
                  </div>
                )}
                {s.mode === 'lossless' && plan && !plan.losslessPossible && <p className="text-[11px] text-amber-300">Lossless isn't available for this edit, so it will re-encode instead.</p>}
              </Section>

              {effectiveMode === 'reencode' && (
                <Section title="Quality">
                  <div className="grid grid-cols-2 gap-2">
                    {PRESETS.map((p) => {
                      const disabled = p.value === 'gpu' && encoders !== null && !gpuBackends.length
                      return (
                        <button
                          key={p.value}
                          disabled={disabled}
                          onClick={() => set({ preset: p.value, encoder: p.value === 'gpu' ? gpuBackends[0] ?? 'cpu' : p.value === 'custom' ? s.encoder : 'cpu' })}
                          className={`flex gap-2 rounded-lg p-2.5 text-left ring-1 disabled:opacity-40 ${s.preset === p.value ? 'bg-accent/20 ring-accent' : 'bg-ink-800 ring-ink-700 hover:ring-ink-600'}`}
                        >
                          <Icon name={p.icon} className="mt-0.5 h-4 w-4 flex-none text-accent-soft" />
                          <div>
                            <div className="text-xs font-semibold text-white">{p.title}</div>
                            <div className="text-[10px] text-ink-400">{disabled ? 'No supported GPU encoder found' : p.desc}</div>
                          </div>
                        </button>
                      )
                    })}
                  </div>
                  <Row label="Codec">
                    <select className="input" value={s.videoCodec} onChange={(e) => set({ videoCodec: e.target.value as ExportSettings['videoCodec'] })}>
                      <option value="auto">Match source ({sourceCodec(project).toUpperCase()})</option>
                      <option value="h264">H.264 (plays everywhere)</option>
                      <option value="hevc">HEVC / H.265 (smaller, 10-bit + HDR)</option>
                      <option value="av1">AV1 (smallest, slow on CPU)</option>
                    </select>
                  </Row>
                  {(s.preset === 'gpu' || s.preset === 'custom') && (
                    <Row label="Encoder">
                      <select className="input" value={s.encoder} onChange={(e) => set({ encoder: e.target.value as EncoderBackend })}>
                        {backends.map((b) => (
                          <option key={b} value={b} disabled={s.preset === 'gpu' && b === 'cpu'}>
                            {{ cpu: 'CPU (best quality per MB)', nvenc: 'NVIDIA NVENC', qsv: 'Intel Quick Sync', amf: 'AMD AMF' }[b]}
                          </option>
                        ))}
                      </select>
                    </Row>
                  )}
                  {s.preset === 'custom' && (
                    <>
                      <Row label={s.encoder === 'cpu' ? 'CRF' : 'CQ'}>
                        <input type="range" className="flex-1" min={0} max={40} step={1} value={s.crf} onChange={(e) => set({ crf: Number(e.target.value) })} />
                        <span className="w-24 text-right text-[11px] text-ink-400">
                          {s.crf} {s.crf <= 14 ? '· near-lossless' : s.crf <= 18 ? '· excellent' : s.crf <= 23 ? '· good' : '· small'}
                        </span>
                      </Row>
                      {s.encoder === 'cpu' && (
                        <Row label="Speed">
                          <select className="input" value={s.speedPreset} onChange={(e) => set({ speedPreset: e.target.value })}>
                            {(codecKey === 'av1' ? ['2', '4', '5', '6', '8', '10'] : ['ultrafast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow']).map((p) => (
                              <option key={p} value={p}>
                                {p}
                              </option>
                            ))}
                          </select>
                        </Row>
                      )}
                    </>
                  )}
                  <Row label="10-bit">
                    <label className="flex items-center gap-2 text-ink-400">
                      <input type="checkbox" checked={s.keep10bit} onChange={(e) => set({ keep10bit: e.target.checked })} />
                      Keep 10-bit colour (and HDR) when the source has it
                    </label>
                  </Row>
                </Section>
              )}

              <Section title="File">
                <Row label="Format">
                  <Segmented
                    value={s.container}
                    onChange={(container) => set({ container })}
                    options={[
                      { value: 'mp4', label: 'MP4' },
                      { value: 'mov', label: 'MOV' },
                      { value: 'mkv', label: 'MKV' }
                    ]}
                  />
                </Row>
                {effectiveMode === 'reencode' && (
                  <Row label="Audio">
                    <select className="input" value={s.audioCodec} onChange={(e) => set({ audioCodec: e.target.value as ExportSettings['audioCodec'] })}>
                      {audioOptions.map((a) => (
                        <option key={a} value={a}>
                          {{ aac: 'AAC', opus: 'Opus', flac: 'FLAC (lossless)', pcm: 'PCM 24-bit (uncompressed)' }[a]}
                        </option>
                      ))}
                    </select>
                    {(s.audioCodec === 'aac' || s.audioCodec === 'opus') && (
                      <select className="input w-24" value={s.audioBitrate} onChange={(e) => set({ audioBitrate: Number(e.target.value) })}>
                        {[192, 256, 320, 384, 512].map((b) => (
                          <option key={b} value={b}>
                            {b} kbps
                          </option>
                        ))}
                      </select>
                    )}
                  </Row>
                )}
              </Section>

              {plan && (plan.warnings.length > 0 || plan.reasons.some((r) => r.includes("can't go in"))) && (
                <div className="space-y-1.5 px-4 py-3">
                  {[...plan.reasons.filter((r) => r.includes("can't go in")), ...plan.warnings].map((w) => (
                    <div key={w} className="flex gap-2 text-[11px] text-amber-300">
                      <Icon name="warn" className="h-3.5 w-3.5 flex-none" /> {w}
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="flex items-center justify-between border-t border-ink-700 px-5 py-3">
              <div className="text-xs text-ink-400">
                {plan ? (
                  <>
                    {plan.width}×{plan.height} · {Math.round(plan.fps * 100) / 100} fps · {formatTime(plan.duration)}
                  </>
                ) : (
                  '…'
                )}
              </div>
              <button className="btn-primary px-5 py-2" disabled={!project.clips.length} onClick={start}>
                <Icon name="export" className="h-4 w-4" /> Export
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function sourceCodec(project: ReturnType<typeof useStore.getState>['project']): 'h264' | 'hevc' | 'av1' {
  const ids = new Set(project.clips.map((c) => c.mediaId))
  const used = project.media.filter((m) => ids.has(m.id) && m.video)
  if (used.some((m) => m.video!.codec === 'av1')) return 'av1'
  if (used.some((m) => m.video!.codec === 'hevc')) return 'hevc'
  return 'h264'
}

function Running({ phase }: { phase: Extract<Phase, { kind: 'running' }> }) {
  const p = phase.progress
  const pct = p?.percent ?? 0
  return (
    <div className="space-y-4 p-6">
      <div className="flex items-baseline justify-between">
        <span className="text-sm text-white">{p?.stage ?? 'Starting…'}</span>
        <span className="font-mono text-2xl font-semibold tabular-nums text-white">{pct.toFixed(1)}%</span>
      </div>
      <div className="h-2.5 overflow-hidden rounded-full bg-ink-800">
        <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${pct}%` }} />
      </div>
      <div className="flex justify-between text-xs text-ink-400">
        <span>{p?.speed ? `${p.speed.toFixed(2)}× realtime` : ''}</span>
        <span>{p?.etaSeconds !== undefined ? `About ${formatEta(p.etaSeconds)} left` : ''}</span>
      </div>
      <div className="flex justify-end">
        <button className="btn-tool" onClick={() => window.api.cancelExport(phase.jobId)}>
          Cancel
        </button>
      </div>
    </div>
  )
}

function Done({ phase, onClose }: { phase: Extract<Phase, { kind: 'done' }>; onClose: () => void }) {
  return (
    <div className="space-y-4 p-6">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-500/20 text-emerald-300">
          <Icon name="check" />
        </div>
        <div>
          <div className="text-sm font-semibold text-white">Export complete</div>
          <div className="text-xs text-ink-400">
            {phase.plan.mode === 'lossless' ? 'Lossless copy' : 'Re-encoded'} · {phase.plan.width}×{phase.plan.height} · took {formatEta(phase.seconds)}
          </div>
        </div>
      </div>
      <div className="truncate rounded bg-ink-950 px-3 py-2 font-mono text-[11px] text-ink-200">{phase.path}</div>
      {phase.plan.warnings.map((w) => (
        <div key={w} className="flex gap-2 text-[11px] text-amber-300">
          <Icon name="warn" className="h-3.5 w-3.5 flex-none" /> {w}
        </div>
      ))}
      <div className="flex justify-end gap-2">
        <button className="btn-tool" onClick={() => window.api.showItem(phase.path)}>
          <Icon name="folder" /> Show in folder
        </button>
        <button className="btn-primary" onClick={onClose}>
          Done
        </button>
      </div>
    </div>
  )
}

function formatEta(s: number): string {
  if (s < 60) return `${Math.max(1, Math.round(s))}s`
  const m = Math.floor(s / 60)
  return m < 60 ? `${m}m ${Math.round(s % 60)}s` : `${Math.floor(m / 60)}h ${m % 60}m`
}
