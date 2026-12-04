import { useState } from 'react'
import type { DiscordChannel, YouTubeStatus } from '@shared/types'
import { cleanError, useConnections } from '../lib/ship'
import { Icon, YouTubeMark } from './Icons'
import { Section } from './Inspector'
import { ask, Callout, Modal } from './ui'

/** YouTube account card: connect / disconnect, shows the channel. Used in settings and the upload dialog. */
export function YouTubeAccount({ yt, onChange, compact }: { yt: YouTubeStatus; onChange: (s: YouTubeStatus) => void; compact?: boolean }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const connect = async () => {
    setBusy(true)
    setError(null)
    try {
      onChange(await window.api.connectYouTube())
    } catch (e) {
      const m = cleanError(e)
      if (m !== 'Cancelled') setError(m)
    } finally {
      setBusy(false)
    }
  }
  const disconnect = async () => {
    if (!(await ask({ title: 'Disconnect YouTube?', message: 'ClipNShip will stop being able to upload to this channel. Videos already uploaded stay on YouTube.', confirmLabel: 'Disconnect', danger: true }))) return
    onChange(await window.api.disconnectYouTube())
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-3 rounded-lg border border-base-700 bg-base-950 p-2.5 pr-2">
        {yt.connected && yt.channel?.thumbnail ? (
          <img src={yt.channel.thumbnail} className="h-8 w-8 flex-none rounded-full" referrerPolicy="no-referrer" />
        ) : (
          <span className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-base-800">
            <YouTubeMark size={16} />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium text-fg-100">{yt.connected ? (yt.channel?.title ?? 'YouTube connected') : 'YouTube'}</div>
          <div className="meta mt-0.5">{yt.connected ? 'Connected' : busy ? 'Finish signing in in your browser…' : 'Not connected'}</div>
        </div>
        {yt.connected ? (
          !compact && (
            <button className="btn-ghost btn-sm" onClick={disconnect}>
              Disconnect
            </button>
          )
        ) : busy ? (
          <button className="btn-ghost btn-sm" onClick={() => window.api.cancelConnectYouTube()}>
            Cancel
          </button>
        ) : (
          <button className="btn-primary btn-sm" disabled={!yt.hasClient} onClick={connect} title={yt.hasClient ? 'Sign in with Google in your browser' : 'Add a Google client in Settings first'}>
            <Icon name="plug" className="h-3.5 w-3.5" /> Connect
          </button>
        )}
      </div>
      {error && <Callout tone="error">{error}</Callout>}
    </div>
  )
}

function GoogleClientForm({ yt, onChange }: { yt: YouTubeStatus; onChange: (s: YouTubeStatus) => void }) {
  const [open, setOpen] = useState(!yt.hasClient)
  const [id, setId] = useState(yt.clientId)
  const [secret, setSecret] = useState('')
  const [error, setError] = useState<string | null>(null)
  const save = async () => {
    setError(null)
    try {
      onChange(await window.api.setGoogleClient(id, secret))
      setSecret('')
      setOpen(false)
    } catch (e) {
      setError(cleanError(e))
    }
  }
  if (!open)
    return (
      <button className="btn-ghost btn-sm -ml-2" onClick={() => setOpen(true)}>
        <Icon name="gear" className="h-3.5 w-3.5" /> {yt.clientBuiltIn ? 'Use your own Google client' : 'Change Google client'}
      </button>
    )
  return (
    <div className="space-y-2.5 rounded-lg border border-base-line bg-base-950/50 p-3">
      <div className="text-xs leading-[18px] text-fg-300">
        ClipNShip uploads through your own Google Cloud project. Once:{' '}
        <ol className="mt-1.5 list-decimal space-y-0.5 pl-4 text-fg-500">
          <li>
            In{' '}
            <button className="text-acid hover:underline" onClick={() => window.api.openUrl('https://console.cloud.google.com/apis/library/youtube.googleapis.com')}>
              Google Cloud console
            </button>
            , create a project and enable <span className="text-fg-300">YouTube Data API v3</span>.
          </li>
          <li>
            Set up the OAuth consent screen (External) and set it to <span className="text-fg-300">In production</span>, so sign-in doesn’t expire every 7 days.
          </li>
          <li>
            Create credentials → OAuth client ID → <span className="text-fg-300">Desktop app</span>, and paste both values here.
          </li>
        </ol>
      </div>
      <input className="input w-full font-mono text-xs" placeholder="Client ID (….apps.googleusercontent.com)" value={id} onChange={(e) => setId(e.target.value)} spellCheck={false} />
      <input className="input w-full font-mono text-xs" placeholder="Client secret" type="password" value={secret} onChange={(e) => setSecret(e.target.value)} spellCheck={false} />
      {error && <Callout tone="error">{error}</Callout>}
      <div className="flex justify-end gap-2">
        {yt.hasClient && (
          <button className="btn-ghost btn-sm" onClick={() => setOpen(false)}>
            Cancel
          </button>
        )}
        {yt.clientId && (
          <button className="btn-ghost btn-sm" onClick={() => window.api.setGoogleClient('', '').then(onChange)} title="Forget this client">
            Remove
          </button>
        )}
        <button className="btn-secondary btn-sm" disabled={!id.trim() || !secret.trim()} onClick={save}>
          Save client
        </button>
      </div>
    </div>
  )
}

function DiscordList({ channels, onChange }: { channels: DiscordChannel[]; onChange: (d: DiscordChannel[]) => void }) {
  const [adding, setAdding] = useState(channels.length === 0)
  const [url, setUrl] = useState('')
  const [label, setLabel] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const add = async () => {
    setBusy(true)
    setError(null)
    try {
      onChange(await window.api.addDiscordChannel(url, label))
      setUrl('')
      setLabel('')
      setAdding(false)
    } catch (e) {
      setError(cleanError(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-2">
      {channels.map((c) => (
        <div key={c.id} className="flex items-center gap-2.5 rounded-lg border border-base-700 bg-base-950 py-1.5 pl-3 pr-1.5">
          <Icon name="discord" className="h-3.5 w-3.5 text-[#8b93ff]" />
          <span className="min-w-0 flex-1 truncate text-sm text-fg-100">{c.label}</span>
          <button className="btn-icon btn-sm hover:!text-danger" title="Remove" onClick={() => window.api.removeDiscordChannel(c.id).then(onChange)}>
            <Icon name="trash" className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
      {adding ? (
        <div className="space-y-2.5 rounded-lg border border-base-line bg-base-950/50 p-3">
          <p className="text-xs text-fg-500">
            In Discord: channel settings (gear) → Integrations → Webhooks → New Webhook → <span className="text-fg-300">Copy Webhook URL</span>.
          </p>
          <input className="input w-full font-mono text-xs" placeholder="https://discord.com/api/webhooks/…" value={url} onChange={(e) => setUrl(e.target.value)} spellCheck={false} autoFocus />
          <input className="input w-full" placeholder="Name it (e.g. Squad · #clips). Optional" value={label} onChange={(e) => setLabel(e.target.value)} />
          {error && <Callout tone="error">{error}</Callout>}
          <div className="flex justify-end gap-2">
            {channels.length > 0 && (
              <button className="btn-ghost btn-sm" onClick={() => setAdding(false)}>
                Cancel
              </button>
            )}
            <button className="btn-secondary btn-sm" disabled={!url.trim() || busy} onClick={add}>
              {busy ? 'Checking…' : 'Add channel'}
            </button>
          </div>
        </div>
      ) : (
        <button className="btn-ghost btn-sm -ml-2" onClick={() => setAdding(true)}>
          <Icon name="plus" className="h-3.5 w-3.5" /> Add a Discord channel
        </button>
      )}
    </div>
  )
}

export function ConnectionsDialog({ onClose }: { onClose: () => void }) {
  const { yt, discord, setYt, setDiscord } = useConnections()
  return (
    <Modal title="Connections" subtitle="Where ClipNShip ships your clips" width={520} onClose={onClose}>
      {yt && (
        <div className="border-t border-base-line">
          <Section title="YouTube" aside={<span className="meta">Direct upload</span>}>
            <YouTubeAccount yt={yt} onChange={setYt} />
            <GoogleClientForm key={String(yt.hasClient)} yt={yt} onChange={setYt} />
          </Section>
          <Section title="Discord" aside={<span className="meta">Post links with webhooks</span>}>
            <DiscordList channels={discord} onChange={setDiscord} />
          </Section>
        </div>
      )}
    </Modal>
  )
}
