// Post to a Discord channel through a webhook. Electron-free.
type Fetch = typeof fetch

const WEBHOOK_RE = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api(?:\/v\d+)?\/webhooks\/(\d+)\/([\w-]+)\/?$/

export function isWebhookUrl(url: string): boolean {
  return WEBHOOK_RE.test(url.trim())
}

/** Channel/server name for a webhook (a GET with the token needs no auth). Also proves the URL works. */
export async function webhookInfo(url: string, fetchImpl: Fetch = fetch): Promise<{ name: string; channelId: string; guildId?: string }> {
  if (!isWebhookUrl(url)) throw new Error('That isn’t a Discord webhook link. Copy it from Channel settings → Integrations → Webhooks.')
  const res = await fetchImpl(url.trim())
  if (res.status === 401 || res.status === 404) throw new Error('Discord says this webhook doesn’t exist any more. Make a new one and paste its link.')
  if (!res.ok) throw new Error(`Discord returned ${res.status} for this webhook.`)
  const j = (await res.json()) as { name: string; channel_id: string; guild_id?: string }
  return { name: j.name, channelId: j.channel_id, guildId: j.guild_id }
}

/** Post a message. Discord turns a YouTube link in `content` into a playable embed. */
export async function postToWebhook(url: string, content: string, fetchImpl: Fetch = fetch): Promise<void> {
  if (!isWebhookUrl(url)) throw new Error('That isn’t a Discord webhook link.')
  const text = content.length > 2000 ? content.slice(0, 1999) + '…' : content
  const res = await fetchImpl(`${url.trim()}?wait=true`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // allowed_mentions: none, so a title with "@everyone" doesn't ping the server
    body: JSON.stringify({ content: text, allowed_mentions: { parse: [] } })
  })
  if (res.status === 429) {
    const j = (await res.json().catch(() => ({}))) as { retry_after?: number }
    throw new Error(`Discord is rate-limiting this webhook. Try again in ${Math.ceil(j.retry_after ?? 5)} seconds.`)
  }
  if (res.status === 401 || res.status === 404) throw new Error('Discord says this webhook doesn’t exist any more. Remove it and add a new one.')
  if (!res.ok) throw new Error(`Discord refused the message (${res.status}).`)
}
