import { useEffect, useMemo, useState } from 'react'
import type { EncoderBackend, EncoderSupport, ExportPlan, ExportProgress, ExportSettings, ResolutionChoice } from '@shared/types'
import { formatTime, outputSize, uid } from '@shared/timeline'
import { useStore } from '../state/project'
import { replaceSource } from '../lib/media'
import { Icon } from './Icons'
import { Row, Section, Segmented } from './Inspector'
import { Callout, JobProgress, Modal, Toggle } from './ui'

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

type Phase = { kind: 'setup' } | { kind: 'running'; jobId: string; progress?: ExportProgress } | { kind: 'done'; path: string; seconds: number; plan: ExportPlan; replaced: boolean } | { kind: 'error'; message: string }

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
    const pick = await window.api.saveExportDialog(name, s.container, project)
    if (!pick) return
    const out = pick.path
    const jobId = uid('job')
    setPhase({ kind: 'running', jobId })
    const r = await window.api.startExport(jobId, project, { ...s, outputPath: out }, pick.replace)
    if (!r.ok) return setPhase(r.cancelled ? { kind: 'setup' } : { kind: 'error', message: r.error })
    if (pick.replace) {
      setPhase({ kind: 'running', jobId, progress: { jobId, stage: 'Replacing original', percent: 100 } })
      const swap = await replaceSource(out)
      if (!swap.ok) return setPhase({ kind: 'error', message: swap.error })
    }
    setPhase({ kind: 'done', path: out, seconds: r.seconds, plan: r.plan, replaced: pick.replace })
  }

  const audioOptions = s.container === 'mp4' ? (['aac', 'opus', 'flac'] as const) : s.container === 'mov' ? (['aac', 'pcm', 'flac'] as const) : (['aac', 'opus', 'flac', 'pcm'] as const)
  useEffect(() => {
    if (!(audioOptions as readonly string[]).includes(s.audioCodec)) set({ audioCodec: 'aac' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.container])

  const running = phase.kind === 'running'
  return (
    <Modal
      title="Export"
      subtitle={
        <span className="meta">
          {plan ? (
            <>
              {plan.width}×{plan.height} <span className="text-fg-600">/</span> {Math.round(plan.fps * 100) / 100} fps <span className="text-fg-600">/</span> {formatTime(plan.duration)}
            </>
          ) : (
            'Planning…'
          )}
        </span>
      }
      width={660}
      onClose={running ? undefined : onClose}
      footer={
        phase.kind === 'setup' ? (
          <>
            <span className="mr-auto flex items-center gap-1.5 text-xs text-fg-500">
              {plan && (
                <>
                  <span className={`h-1.5 w-1.5 rounded-full ${effectiveMode === 'lossless' ? 'bg-acid' : 'bg-fg-500'}`} />
                  {effectiveMode === 'lossless' ? 'Lossless copy' : `Re-encode · ${s.container.toUpperCase()}`}
                </>
              )}
            </span>
            <button className="btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button className="btn-primary px-4" disabled={!project.clips.length} onClick={start}>
              <Icon name="export" strokeWidth={2} /> Export
            </button>
          </>
        ) : undefined
      }
    >
      {phase.kind === 'running' && <Running phase={phase} />}
      {phase.kind === 'done' && <Done phase={phase} onClose={onClose} />}
      {phase.kind === 'error' && (
        <div className="space-y-3 px-5 pb-5">
          <Callout tone="error">
            <div className="font-medium text-fg-100">Export failed</div>
          </Callout>
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-lg border border-base-line bg-base-975 p-3 font-mono text-2xs text-fg-300" style={{ userSelect: 'text' }}>
            {phase.message}
          </pre>
          <button className="btn-secondary" onClick={() => setPhase({ kind: 'setup' })}>
            Back
          </button>
        </div>
      )}

      {phase.kind === 'setup' && (
        <div className="border-t border-base-line">
          <Section title="Resolution" aside={<span className="meta">Every size is free, up to 8K</span>}>
            <div className="grid grid-cols-6 gap-1.5">
              {RESOLUTIONS.map((r) => {
                const on = s.resolution === r.value
                return (
                  <button
                    key={r.value}
                    onClick={() => set({ resolution: r.value })}
                    className={`relative rounded-md border px-2 py-2.5 text-center transition-colors ${on ? 'border-acid/60 bg-acid/[0.07]' : 'border-base-700 bg-base-950 hover:border-base-600'}`}
                  >
                    <div className={`text-sm font-medium ${on ? 'text-acid' : 'text-fg-100'}`}>{r.label}</div>
                    <div className="mt-0.5 font-mono text-2xs text-fg-500 tabular-nums">
                      {dims[r.value].width}×{dims[r.value].height}
                    </div>
                  </button>
                )
              })}
            </div>
            <Row label="Frame rate">
              <select className="input flex-1" value={String(s.fps)} onChange={(e) => set({ fps: e.target.value === 'source' ? 'source' : Number(e.target.value) })}>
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
            {plan &&
              (effectiveMode === 'lossless' ? (
                <Callout tone="ok">
                  <span className="font-medium text-fg-100">Lossless.</span> The original video and audio are copied untouched, so quality is identical to your source, and it's nearly instant.
                </Callout>
              ) : (
                <Callout tone="info">
                  <span className="font-medium text-fg-100">Re-encode at high quality.</span>{' '}
                  {!plan.losslessPossible
                    ? `Lossless isn't possible because ${plan.reasons.join('; ')}.`
                    : plan.losslessShift > 0.1
                      ? `Lossless copy is possible, but your video only has a keyframe every few seconds, so cuts would start up to ${plan.losslessShift.toFixed(1)}s early. Choose "Lossless copy" if that's fine.`
                      : 'Lossless copy is also available for this edit.'}
                </Callout>
              ))}
            {s.mode === 'lossless' && plan && !plan.losslessPossible && <p className="text-xs text-warn">Lossless isn't available for this edit, so it will re-encode instead.</p>}
          </Section>

          {effectiveMode === 'reencode' && (
            <Section title="Quality">
              <div className="grid grid-cols-2 gap-1.5">
                {PRESETS.map((p) => {
                  const disabled = p.value === 'gpu' && encoders !== null && !gpuBackends.length
                  const on = s.preset === p.value
                  return (
                    <button
                      key={p.value}
                      disabled={disabled}
                      onClick={() => set({ preset: p.value, encoder: p.value === 'gpu' ? gpuBackends[0] ?? 'cpu' : p.value === 'custom' ? s.encoder : 'cpu' })}
                      className={`flex gap-2.5 rounded-md border p-2.5 text-left transition-colors disabled:opacity-35 ${on ? 'border-acid/60 bg-acid/[0.07]' : 'border-base-700 bg-base-950 hover:border-base-600'}`}
                    >
                      <span className={`mt-0.5 flex h-3.5 w-3.5 flex-none items-center justify-center rounded-full border ${on ? 'border-acid' : 'border-base-600'}`}>
                        {on && <span className="h-1.5 w-1.5 rounded-full bg-acid" />}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-sm font-medium text-fg-100">
                          {p.title} <Icon name={p.icon} className={`h-3.5 w-3.5 ${on ? 'text-acid' : 'text-fg-600'}`} />
                        </div>
                        <div className="mt-0.5 text-xs text-fg-500">{disabled ? 'No supported GPU encoder found' : p.desc}</div>
                      </div>
                    </button>
                  )
                })}
              </div>
              <Row label="Codec">
                <select className="input flex-1" value={s.videoCodec} onChange={(e) => set({ videoCodec: e.target.value as ExportSettings['videoCodec'] })}>
                  <option value="auto">Match source ({sourceCodec(project).toUpperCase()})</option>
                  <option value="h264">H.264 (plays everywhere)</option>
                  <option value="hevc">HEVC / H.265 (smaller, 10-bit + HDR)</option>
                  <option value="av1">AV1 (smallest, slow on CPU)</option>
                </select>
              </Row>
              {(s.preset === 'gpu' || s.preset === 'custom') && (
                <Row label="Encoder">
                  <select className="input flex-1" value={s.encoder} onChange={(e) => set({ encoder: e.target.value as EncoderBackend })}>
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
                    <input
                      type="range"
                      className="flex-1"
                      min={0}
                      max={40}
                      step={1}
                      value={s.crf}
                      style={{ ['--p' as string]: `${(s.crf / 40) * 100}%` }}
                      onChange={(e) => set({ crf: Number(e.target.value) })}
                    />
                    <span className="w-28 text-right font-mono text-2xs text-fg-300">
                      {s.crf} <span className="text-fg-500">{s.crf <= 14 ? 'near-lossless' : s.crf <= 18 ? 'excellent' : s.crf <= 23 ? 'good' : 'small'}</span>
                    </span>
                  </Row>
                  {s.encoder === 'cpu' && (
                    <Row label="Speed">
                      <select className="input flex-1" value={s.speedPreset} onChange={(e) => set({ speedPreset: e.target.value })}>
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
                <Toggle checked={s.keep10bit} onChange={(v) => set({ keep10bit: v })} label="Keep 10-bit colour (and HDR) when the source has it" />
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
                <select className="input flex-1" value={s.audioCodec} onChange={(e) => set({ audioCodec: e.target.value as ExportSettings['audioCodec'] })}>
                  {audioOptions.map((a) => (
                    <option key={a} value={a}>
                      {{ aac: 'AAC', opus: 'Opus', flac: 'FLAC (lossless)', pcm: 'PCM 24-bit (uncompressed)' }[a]}
                    </option>
                  ))}
                </select>
                {(s.audioCodec === 'aac' || s.audioCodec === 'opus') && (
                  <select className="input w-28" value={s.audioBitrate} onChange={(e) => set({ audioBitrate: Number(e.target.value) })}>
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
                <Callout key={w} tone="warn">
                  {w}
                </Callout>
              ))}
            </div>
          )}
        </div>
      )}
    </Modal>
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
  return (
    <div className="space-y-5 px-5 pb-5 pt-1">
      <JobProgress
        label={p?.stage ?? 'Starting…'}
        percent={p?.percent ?? 0}
        left={p?.speed ? `${p.speed.toFixed(2)}× realtime` : ''}
        right={p?.etaSeconds !== undefined ? `About ${formatEta(p.etaSeconds)} left` : ''}
      />
      {p?.stage !== 'Replacing original' && (
        <div className="flex justify-end">
          <button className="btn-secondary" onClick={() => window.api.cancelExport(phase.jobId)}>
            Cancel
          </button>
        </div>
      )}
    </div>
  )
}

function Done({ phase, onClose }: { phase: Extract<Phase, { kind: 'done' }>; onClose: () => void }) {
  return (
    <div className="space-y-4 px-5 pb-5">
      <div className="flex items-center gap-3">
        <div className="flex h-9 w-9 items-center justify-center rounded-full bg-acid text-acid-ink">
          <Icon name="check" strokeWidth={2.5} />
        </div>
        <div>
          <div className="text-sm font-medium text-fg-100">{phase.replaced ? 'Original replaced' : 'Export complete'}</div>
          <div className="meta mt-0.5">
            {phase.plan.mode === 'lossless' ? 'Lossless copy' : 'Re-encoded'} <span className="text-fg-600">/</span> {phase.plan.width}×{phase.plan.height} <span className="text-fg-600">/</span> took{' '}
            {formatEta(phase.seconds)}
          </div>
        </div>
      </div>
      <div className="truncate rounded-lg border border-base-line bg-base-975 px-3 py-2 font-mono text-2xs text-fg-300" title={phase.path}>
        {phase.path}
      </div>
      {phase.replaced && (
        <Callout tone="info">The old file is in the Recycle Bin. Your edit now starts fresh from the new file.</Callout>
      )}
      {phase.plan.warnings.map((w) => (
        <Callout key={w} tone="warn">
          {w}
        </Callout>
      ))}
      <div className="flex justify-end gap-2">
        <button className="btn-secondary" onClick={() => window.api.showItem(phase.path)}>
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
