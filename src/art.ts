import {
  Volume2,
  VolumeX,
  PanelLeftClose,
  PanelLeftOpen,
  Clapperboard,
  Swords,
  Puzzle,
  BookOpen,
  Settings,
  Flag,
  Undo2,
  ArrowDownUp,
  History,
  ChevronDown,
  ArrowRight,
  Zap,
  UsersRound,
  Plus,
  Share2,
  Eye,
  EyeOff,
  Lightbulb,
  Copy,
  ChessKnight,
  Bot,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  X,
  CalendarDays,
  Trophy,
  RotateCcw,
  ArrowLeft,
  Play,
  Pause,
  CircleHelp,
  Dices,
  Link2,
  Handshake,
  LogOut,
  WifiOff,
  Clock3,
  Send,
} from 'lucide'

const icons = {
  Volume2,
  VolumeX,
  PanelLeftClose,
  PanelLeftOpen,
  Clapperboard,
  Swords,
  Puzzle,
  BookOpen,
  Settings,
  Flag,
  Undo2,
  ArrowDownUp,
  History,
  ChevronDown,
  ArrowRight,
  Zap,
  UsersRound,
  Plus,
  Share2,
  Eye,
  EyeOff,
  Lightbulb,
  Copy,
  ChessKnight,
  Bot,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  X,
  CalendarDays,
  Trophy,
  RotateCcw,
  ArrowLeft,
  Play,
  Pause,
  CircleHelp,
  Dices,
  Link2,
  Handshake,
  LogOut,
  WifiOff,
  Clock3,
  Send,
}
export type Icon = keyof typeof icons

export function icon(name: Icon, size = 20) {
  const inside = icons[name]
    .map(
      ([tag, props]) =>
        `<${tag} ${Object.entries(props)
          .map(([key, v]) => `${key}="${v}"`)
          .join(' ')}/>`,
    )
    .join('')
  return `<svg class="icon i-${name}" aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" fill="none">${inside}</svg>`
}

export function avatar(kind: 'bot' | 'w' | 'b') {
  return kind === 'bot'
    ? `<svg class="avatar" aria-hidden="true" viewBox="0 0 48 48" fill="none">
    <rect width="48" height="48" rx="13" fill="#78b6cf"/>
    <path d="M4 45q6-12 20-12t20 12l-4 3H8z" fill="#233c50"/>
    <path d="M24 8v7" stroke="#1a3443" stroke-width="3"/><circle cx="24" cy="8" r="3.1" fill="#edfaff" stroke="#1f3546" stroke-width="1.6"/>
    <rect x="4" y="21" width="40" height="10" rx="4" fill="#192e3e"/>
    <rect x="8" y="13" width="32" height="24" rx="9" fill="#ecf7fb" stroke="#192e3e" stroke-width="2.2"/>
    <rect x="12" y="18" width="24" height="14" rx="6" fill="#192e3e"/>
    <path d="M18 24v3M30 24v3" stroke="#b2ed83" stroke-linecap="round" stroke-width="3.5"/>
    </svg>`
    : `<svg class="avatar" aria-hidden="true" viewBox="0 0 48 48">
    <rect width="48" height="48" rx="13" fill="${kind === 'w' ? '#a4cf70' : '#e3af69'}"/>
    <path d="M6 45c1-9 8-14 18-14s17 5 18 14l-6 3H12Z" fill="#20232b"/>
    <path d="M18 30v6l6 4 6-4v-6" fill="#f7d2a4" stroke="#22212c" stroke-width="2"/>
    <path d="M12 19c-4 0-4 8 1 8l2 3q9 10 18 0l2-3c5 0 5-8 1-8V11H12Z" fill="#ffe0ae" stroke="#22212c" stroke-width="2"/>
    <path d="M11 23Q5 11 15 8q2-7 17-1 10 3 5 16l-3-2-2-8Q26 17 16 15l-1 6z" fill="#20232b"/>
    <path d="M18 22v2M30 22v2m-9 4q3 3 6 0" fill="none" stroke="#282433" stroke-width="2.3" stroke-linecap="round"/>
  </svg>`
}

export const emptyHistory = `<svg viewBox="0 0 132 62" width="116" height="55" fill="none" aria-hidden="true">
  <path d="M27 49C0 28 39 11 61 23S100 41 101 16" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-dasharray="3 6"/>
  <path d="m94 21 7-9 6 10" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="27" cy="49" r="4.5" fill="currentColor"/>
  <path d="M57 23a12 12 0 1 1 18 0c-5 6 1 14 7 18l2 6H48l2-6c6-4 12-12 7-18Z" fill="#292832" stroke="currentColor" stroke-width="2.2"/>
  <path d="M49 42H83M57 26H75" stroke="currentColor" stroke-width="2"/>
  <path d="m30 4 2 5 5 2-5 2-2 5-2-5-5-2 5-2zM95 43l2 4 4 2-4 1-2 5-1-5-4-1 4-2z" fill="currentColor"/>
</svg>`
