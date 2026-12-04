import {
  AudioLines,
  ArrowLeft,
  Bold,
  Check,
  Cloud,
  Copy,
  Cpu,
  Crop,
  Expand,
  ExternalLink,
  FastForward,
  File,
  Film,
  FlipHorizontal2,
  FlipVertical2,
  FolderOpen,
  Import,
  Info,
  Link2,
  Magnet,
  MessagesSquare,
  Minus,
  Pause,
  Play,
  Plug,
  Plus,
  Redo2,
  RefreshCw,
  Rewind,
  RotateCcw,
  RotateCw,
  Save,
  Scissors,
  Search,
  Send,
  Settings2,
  Sparkles,
  Trash2,
  TriangleAlert,
  Type,
  Undo2,
  Upload,
  Volume2,
  VolumeX,
  X,
  Zap,
  type LucideIcon
} from 'lucide-react'

const ICONS: Record<string, LucideIcon> = {
  play: Play,
  pause: Pause,
  back: Rewind,
  forward: FastForward,
  arrowLeft: ArrowLeft,
  film: Film,
  scissors: Scissors,
  trash: Trash2,
  undo: Undo2,
  redo: Redo2,
  text: Type,
  bold: Bold,
  plus: Plus,
  minus: Minus,
  zoomfit: Expand,
  magnet: Magnet,
  import: Import,
  export: Upload,
  upload: Upload,
  folder: FolderOpen,
  save: Save,
  file: File,
  music: AudioLines,
  rotl: RotateCcw,
  rotr: RotateCw,
  fliph: FlipHorizontal2,
  flipv: FlipVertical2,
  crop: Crop,
  close: X,
  check: Check,
  warn: TriangleAlert,
  info: Info,
  volume: Volume2,
  mute: VolumeX,
  sparkle: Sparkles,
  gpu: Cpu,
  bolt: Zap,
  link: Link2,
  cloud: Cloud,
  gear: Settings2,
  copy: Copy,
  external: ExternalLink,
  refresh: RefreshCw,
  discord: MessagesSquare,
  search: Search,
  send: Send,
  plug: Plug
}

export function Icon({ name, className = 'h-4 w-4', strokeWidth = 1.75 }: { name: string; className?: string; strokeWidth?: number }) {
  const C = ICONS[name]
  if (!C) return null
  const filled = name === 'play' || name === 'pause'
  return <C className={className} strokeWidth={strokeWidth} fill={filled ? 'currentColor' : 'none'} aria-hidden absoluteStrokeWidth={false} />
}

/**
 * The ClipNShip mark: a play triangle split by a diagonal cut, the right half nudged forward.
 * Clip (the cut) + ship (moving forward).
 */
export function LogoMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className="flex-none">
      <rect width="24" height="24" rx="6.5" fill="#C8F53C" />
      <path d="M7.86 5.7v12.6l3.69-2.16 1.35-7.5z" fill="#0F1404" />
      <path d="M15.06 9.48l-1.35 5.83L19.38 12z" fill="#0F1404" />
    </svg>
  )
}

/** YouTube's play-button mark, for the Upload to YouTube actions. */
export function YouTubeMark({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size * 0.75} viewBox="0 0 24 18" aria-hidden className="flex-none">
      <rect width="24" height="18" rx="5" fill="#FF0033" />
      <path d="M9.6 5.1v7.8L16 9z" fill="#fff" />
    </svg>
  )
}
