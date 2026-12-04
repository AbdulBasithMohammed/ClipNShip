import { useEffect, useState } from 'react'
import type { DiscordChannel, YouTubeStatus } from '@shared/types'

/** Strip Electron's "Error invoking remote method ..." prefix from IPC errors. */
export const cleanError = (e: unknown): string => String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

export function useCopy(): [string | null, (text: string, key: string) => void] {
  const [copied, setCopied] = useState<string | null>(null)
  return [
    copied,
    (text, key) => {
      window.api.copyText(text)
      setCopied(key)
      setTimeout(() => setCopied((c) => (c === key ? null : c)), 1500)
    }
  ]
}

/** YouTube account status + saved Discord channels, reloaded when `refreshKey` changes. */
export function useConnections(refreshKey = 0): {
  yt: YouTubeStatus | null
  discord: DiscordChannel[]
  setYt: (s: YouTubeStatus) => void
  setDiscord: (d: DiscordChannel[]) => void
} {
  const [yt, setYt] = useState<YouTubeStatus | null>(null)
  const [discord, setDiscord] = useState<DiscordChannel[]>([])
  useEffect(() => {
    window.api.youtubeStatus().then(setYt)
    window.api.discordChannels().then(setDiscord)
  }, [refreshKey])
  return { yt, discord, setYt, setDiscord }
}
