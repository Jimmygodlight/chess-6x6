import './style.css'
import './shell.css'
import './board.css'
import './game-panel.css'
import { materialLead, capturedBy } from './material.ts'
import policyText from '../PRIVACY.md?raw'
import { privacyContent } from './privacy.ts'
import { premoveOptions, resolvePremove } from './premove.ts'
import { setupAnnotations } from './annotations.ts'
import { Online, lastRoom, temporarySeat } from './online.ts'
import { RoomError, type Action, type Clock, type LiveView } from './protocol.ts'
import { clockSettings, isClock, MAX_INCREMENT, MAX_MINUTES } from './clock.ts'
import { clockDescription, clockName, timeLeft, timePresets } from './clock-display.ts'
import { setupApp, appControls, installApp } from './install.ts'
import { unlockSound, playSound, silence } from './sound.ts'
import { motionAllowed, presentMove, syncMatePose } from './effects.ts'
import logo from './mark.svg'
import horse from './knight.svg'
import { icon, avatar, emptyHistory, type Icon } from './art.ts'
import { pieceDefs, pieceArt, pieceName } from './pieces.ts'
import {
  captureSquare,
  colorOf,
  inCheck,
  legalMoves,
  outcome,
  square,
  type BoardSize,
  type Color,
  type Move,
  type Piece,
  type Position,
  type Variant,
} from './engine.ts'
import {
  session,
  append,
  restore,
  save,
  read,
  store,
  themes,
  isTheme,
  levels,
  colors,
  names,
  shareLink,
  puzzleSession,
  findMove,
  type Session,
} from './session.ts'
import { encodeReplay, decodeReplay, maxPlies, replayFragment } from './replay.ts'
import { puzzles } from './puzzles.ts'
import Thinker from './bot.worker.ts?worker&inline'
import { chooseMove, type Level } from './bot.ts'

const multiplayer = import.meta.env.MODE === 'multiplayer'
const pagesEdition = import.meta.env.MODE === 'pages' || multiplayer
if (pagesEdition) setupApp()

const el = (selector: string) => document.querySelector<HTMLElement>(selector)!
const dialog = el('#dialog') as HTMLDialogElement
const other = (side: Color): Color => (side === 'w' ? 'b' : 'w')
const btn = (act: string, label: string, ic: Icon, disabled = false, size = 19) =>
  `<button data-act="${act}" title="${label}" aria-label="${label}" class="icon-btn" ${disabled ? 'disabled' : ''}>${icon(ic, size)}</button>`
const textBtn = (act: string, label: string, ic: Icon, disabled = false) =>
  `<button data-act="${act}" title="${label}" aria-label="${label}" ${disabled ? 'disabled' : ''}>${icon(ic, 18)}${label}</button>`
const primary = (act: string, title: string, ic: Icon) =>
  `<button class="primary" data-act="${act}">${icon(ic, 21)}${title}</button>`
let savedGame = restore()
let lastLocalSave = JSON.stringify(read('game'))
let current = savedGame
let at = current.moves.length
type Mode = 'game' | 'puzzle' | 'replay' | 'online'
let mode: Mode = 'game'
let online: Online | undefined
let room: LiveView | undefined
let sampledAt = 0
let connection: 'online' | 'connecting' | 'offline' | 'expired' = 'connecting'
let sending = false
let inviteSetup = false
let pickedClock: Clock | 'custom' = 'none'
let customClock: Clock = '10+5'
const selectedClock = (): Clock => pickedClock === 'custom' ? customClock : pickedClock
let draggedMove = false
const playingOnline = () => mode === 'online' && room?.phase === 'playing'
const yourMove = () =>
  playingOnline() && room?.side === room?.turn && connection === 'online' && !sending

let rotated = current.human === 'b'
let selected = -1
let showJumps = false
let bot: Worker | undefined
let botTimer = 0
let toastTimer = 0
let resultTimer = 0
let replayTimer = 0
let hint = -1
let puzzle = 0
let solved = false
let revealed = false
let mistakes = 0
let promotion: Move[] = []
let variant: Variant = current.positions[at].variant
let layout: 'standard' | '960' = typeof current.positions[0].setup === 'number' ? '960' : 'standard'
function randomSetup(previous?: number) {
  const index = Math.floor(Math.random() * (previous == null ? 960 : 959))
  return previous != null && index >= previous ? index + 1 : index
}
let pickedSize: BoardSize = current.positions[at].size
const boardSizes = [6, 7, 8] as const
const dimensions = (size: BoardSize) => size + '×' + size
const plainNames = { 6: 'Plain Six', 7: 'Plain Seven', 8: 'Classic chess' }
const rulesName = (v: Variant, size: BoardSize) => (v === 'plain' ? plainNames[size] : names[v])

let pickedColor: Color | 'random' = current.human
let opponent = current.opponent
let level = current.level
const settings = read('view')
const prefs = {
  theme: isTheme(settings?.theme) ? settings.theme : themes[0],
  compact: settings?.compact === true,
  coords: settings?.coords !== false,
  hints: settings?.hints !== false,
  motion: settings?.motion !== false,
  sound: settings?.sound !== false,
}

const unsaved = new Set<string>()
function saved(item: string, ok: boolean) {
  if (ok) unsaved.delete(item)
  else unsaved.add(item)
  const warning = el('#saveWarning')
  warning.hidden = !unsaved.size
  warning.textContent = unsaved.size
    ? 'Unsaved changes (' +
      [...unsaved].join(', ') +
      '). Keep this tab open. Check available storage and site permissions.'
    : ''
  if (!ok && dialog.open) dialogError(warning.textContent)
}
function persistGame(game: Session) {
  // Never overwrite a newer save from another tab with an older board.
  // Storage events can arrive after a pending bot reply, so compare here too.
  if (!sameLocalSave()) return
  const ok = save(game)
  if (ok) lastLocalSave = JSON.stringify(read('game'))
  saved('Local game', ok)
  if (game.moves.length > maxPlies)
    el('#saveWarning').textContent =
      'This game exceeds the ' +
      maxPlies +
      ' move replay limit (counting each turn). Keep this tab open to continue.'
}
function sameLocalSave() {
  const same = JSON.stringify(read('game')) === lastLocalSave
  el('#saveConflict').hidden = same
  return same
}
window.addEventListener('storage', (e) => {
  if (e.key === null || e.key === 'knight-v1-game') sameLocalSave()
})
function updateSoundButton() {
  const b = el('[data-act="audio"]')
  b.setAttribute('aria-pressed', String(prefs.sound))
  b.title = prefs.sound ? 'Mute sounds' : 'Enable sounds'
  b.innerHTML = icon(prefs.sound ? 'Volume2' : 'VolumeX', 20) + '<span class="wide-label">Sound</span>'
}
function updateRail() {
  document.body.classList.toggle('compact', prefs.compact)
  const button = el('[data-act="rail"]')
  const label = prefs.compact ? 'Expand menu' : 'Collapse menu'
  button.setAttribute('aria-label', label)
  button.setAttribute('aria-expanded', String(!prefs.compact))
  button.title = label
  button.innerHTML = icon(prefs.compact ? 'PanelLeftOpen' : 'PanelLeftClose') + '<span>Collapse</span>'
}
function changeSound() {
  prefs.sound = !prefs.sound
  saved('Settings', store('view', prefs))
  if (prefs.sound) {
    unlockSound()
    playSound('move')
  } else silence()
  updateSoundButton()
}
// Opening setup has no cue. Let the dialog paint before warming up Web
// Audio where supported. Playing gestures still unlock synchronously.
let warmed = false
for (const type of ['pointerdown', 'keydown', 'touchend', 'click']) {
  document.addEventListener(
    type,
    (event) => {
      if (!prefs.sound) return
      if (
        !warmed &&
        typeof requestIdleCallback === 'function' &&
        event.target instanceof Element &&
        event.target.closest(
          '[data-act="new"], [data-act="online"], [data-act="settings"], [data-act="help"], [data-option]',
        )
      ) {
        if (event.type === 'click') {
          requestIdleCallback(() => {
            if (!warmed && prefs.sound && !document.hidden) {
              warmed = true
              unlockSound()
            }
          })
        }
        return
      }
      warmed = true
      unlockSound()
    },
    { capture: true, passive: true },
  )
}

el('#app').innerHTML =
  pieceDefs +
  `
  <header><div class="bar">
    <button class="brand" data-act="play" aria-label="Rankshift Chess"><img alt="" src="${logo}"><span>Rankshift</span></button>
    <nav aria-label="Game modes" id="modes">
      <button data-act="play" aria-label="Play" title="Play">${icon('ChessKnight', 21)}<span>Play</span></button>
      ${multiplayer ? '<button data-act="online" aria-label="Online" title="Play a friend">' + icon('UsersRound', 20) + '<span>Online</span></button>' : ''}
      <button data-act="puzzle" aria-label="Puzzles" title="Puzzles">${icon('Puzzle', 19)}<span>Puzzles</span></button>
    </nav>
    <div class="links">
      <button class="wide-only" data-act="replayMenu" aria-label="Open replay" title="Open replay" aria-haspopup="dialog">${icon('Clapperboard', 21)}<span>Open replay</span></button>
      <button data-act="help" aria-label="How to play" title="How to play">${icon('BookOpen', 19)}<span>How to play</span></button>
      <button class="sound" aria-label="Sound" data-act="audio"></button>
      <button class="icon-btn" data-act="settings" aria-label="Settings" title="Settings">${icon('Settings', 21)}<span class="wide-label">Settings</span></button>
      <button class="wide-only" data-act="rail" aria-controls="modes"></button>
    </div>
  </div></header>
  <h1 class="sr">Rankshift Chess</h1>
  <p id="saveWarning" class="save-warning" role="status" hidden></p>
  <p class="save-warning" role="status" id="saveConflict" hidden>Another tab changed your local game. Saving here is paused. Copy your replay to keep these moves, then reload to use the other save.</p>
  <p id="seatWarning" class="save-warning" role="status" hidden></p>
  <main>
    <div role="status" id="liveStrip" hidden></div>
    <section class="playfield" aria-label="Chess game">
      <div id="opponent" class="player"></div>
      <div id="board" role="group" aria-label="Chessboard"></div>
      <div id="player" class="player"></div>
    </section>
    <aside><div id="hero"></div><section id="history"></section><div id="actions"></div></aside>
  </main>`

updateSoundButton()
updateRail()
const board = el('#board')
const clearMarks = setupAnnotations(board)
const position = () => current.positions[at]
// Sessions append a new immutable position for each move. Share its legal
// moves across the board, player cards and status, without retaining old games.
const legalCache = new WeakMap<Position, Move[]>()
function movesFor(p: Position) {
  const cached = legalCache.get(p)
  if (cached) return cached
  const moves = legalMoves(p)
  legalCache.set(p, moves)
  return moves
}
function resultFor(p: Position) {
  return outcome(p, movesFor(p))
}
const reviewing = () => at !== current.moves.length
const finished = () =>
  resultFor(position()) !== null ||
  (at === current.moves.length && (!!current.resigned || (mode === 'online' && !!room?.result)))
const computerTurn = () =>
  mode === 'game' &&
  current.opponent === 'bot' &&
  position().turn !== current.human &&
  !reviewing() &&
  !finished()
const canPlay = () =>
  (mode !== 'online' || yourMove()) &&
  mode !== 'replay' &&
  !reviewing() &&
  !finished() &&
  !computerTurn() &&
  !solved
let queued: { move: Move; ply: number; side: Color } | undefined
function canQueue() {
  return (
    computerTurn() ||
    (playingOnline() &&
      !!room?.side &&
      room.side !== room.turn &&
      connection === 'online' &&
      !sending &&
      !reviewing() &&
      !finished())
  )
}
function inputMoves() {
  return canPlay() ? movesFor(position()) : canQueue() ? premoveOptions(position(), current.human) : []
}
function cancelQueue() {
  queued = undefined
  resetPick()
  endDrag()
  paintBoard()
  paintLiveStrip()
  paintPanel('#hero', hero())
}
function chooseMoveOnBoard(move: Move, dragged = false) {
  if (canQueue()) {
    queued = { move, ply: at, side: current.human }
    resetPick()
    paintBoard()
    paintLiveStrip()
    paintPanel('#hero', hero())
  } else if (canPlay()) commit(move, dragged)
}
// Consume once, only on the directly following ply in this same game.
// Always apply the engine's canonical move, never the speculative object.
function consumeQueue() {
  const pending = queued
  if (!pending) return
  queued = undefined
  paintLiveStrip()
  if (pending.ply + 1 === at && pending.side === current.human && canPlay()) {
    const move = resolvePremove(position(), pending.side, pending.move)
    if (move) {
      commit(move)
      return
    }
    notice('Premove cancelled – no longer legal')
  }
  paintBoard()
  paintPanel('#hero', hero())
}
const daily = () => Math.floor(Date.now() / 86400000) % puzzles.length
const squareEl = (i: number) => board.querySelector<HTMLButtonElement>(`[data-sq="${i}"]`)!
function notice(msg: string) {
  clearTimeout(toastTimer)
  el('#notice').textContent = msg
  el('#notice').classList.add('visible')
  toastTimer = window.setTimeout(() => el('#notice').classList.remove('visible'), 2400)
}
function tell(msg: string) {
  el('#announce').textContent = msg
}
function resetPick() {
  selected = -1
  showJumps = false
  hint = -1
}
function stopBot() {
  bot?.terminate()
  clearTimeout(botTimer)
  botTimer = 0
  bot = undefined
}

function think() {
  if (!computerTurn() || bot || botTimer) return
  const start = performance.now()
  // Local HTML viewers can disable workers. Keep the same difficulty in that case.
  function fallback() {
    stopBot()
    botTimer = window.setTimeout(() => {
      botTimer = 0
      if (!computerTurn()) return
      let move: Move | null = null
      try {
        move = chooseMove(position(), current.level)
      } catch {
        // The position still has a legal reply, even if the search failed.
      }
      if (move) return commit(move)
      const reply = movesFor(position())[0]
      if (reply) {
        commit(reply)
        notice('Computer search unavailable. Played a legal fallback move.')
      }
    }, 250)
  }
  try {
    const worker = new Thinker()
    bot = worker
    worker.onmessage = ({ data }: MessageEvent<Move>) => {
      if (bot !== worker) return
      clearTimeout(botTimer)
      const valid = movesFor(position()).find(
        (m) =>
          data &&
          m.from === data.from &&
          m.to === data.to &&
          m.jump === data.jump &&
          m.promotion === data.promotion &&
          m.castle === data.castle,
      )
      if (!valid) return fallback()
      botTimer = window.setTimeout(
        () => {
          if (bot !== worker || !computerTurn()) return
          stopBot()
          commit(valid)
        },
        Math.max(0, 570 - (performance.now() - start)),
      )
    }
    worker.onerror = (event) => {
      event.preventDefault()
      if (bot === worker) fallback()
    }
    const recover = () => {
      if (bot === worker) fallback()
    }
    worker.onmessageerror = recover
    botTimer = window.setTimeout(recover, 6000)
    worker.postMessage({ position: position(), level: current.level })
  } catch {
    fallback()
  }
}

function status() {
  if (mode === 'online' && room && !reviewing()) {
    if (room.result) return room.result.winner ? colors[room.result.winner] + ' wins' : 'Draw'
    if (!room.side) return 'Invite'
    if (room.phase === 'waiting') return 'Waiting'
    return room.side === room.turn ? 'Your turn' : 'Their turn'
  }
  if (at === current.moves.length && current.resigned) return colors[other(current.resigned)] + ' wins'
  if (resultFor(position()) === 'mate') return colors[other(position().turn)] + ' wins'
  if (finished()) return 'Draw'
  if (reviewing()) return 'Reviewing'
  if (mode === 'replay') return 'Replay'
  if (computerTurn()) return 'Thinking…'
  if (current.opponent === 'local') return colors[position().turn] + ' to move'
  return 'Your turn'
}

function playerInfo(side: Color) {
  const p = position()
  const active = p.turn === side && !finished() && (mode !== 'online' || playingOnline())
  const isBot = current.opponent === 'bot' && current.human !== side && mode !== 'replay'
  const neutral = current.opponent === 'local' || mode === 'replay'
  const name =
    mode === 'online' && room?.side
      ? side === room.side
        ? 'You'
        : room.phase === 'waiting'
          ? 'Open seat'
          : 'Friend'
      : neutral
        ? colors[side]
        : isBot
          ? 'Knight Bot'
          : 'You'
  const captured = capturedBy(current, side, at)
  const lead = materialLead(p, side)
  const tally = lead > 0 ? `<span class="advantage">+${lead}</span>` : ''
  const captureLabel = `${captured.length} captured` + (lead > 0 ? `, ${colors[side]} ahead by ${lead} in material` : '')
  const ready = p.rights[side]
  const label = ready ? 'Jump ready' : p.variant === 'once' ? 'Jump used' : 'No jump'
  const skills =
    isBot && mode === 'game'
      ? `<button class="level" data-act="level" title="Change difficulty">${levels[current.level]}${icon('ChevronDown', 13)}</button>`
      : ''
  const turn = active ? `<span class="turn">${status()}</span>` : ''
  return `<div class="portrait ${active ? 'active' : ''}">${avatar(isBot ? 'bot' : side)}</div>
    <div class="identity"><div class="nameplate"><strong>${name}</strong>${skills}${turn}</div>
    ${captured.length || tally ? `<div class="captured" role="group" aria-label="${captureLabel}">${captured.map(pieceArt).join('')}${tally}</div>` : ''}</div>
    ${p.variant === 'plain' ? '' : `<span class="badge ${ready ? 'ready' : ''}" aria-label="${colors[side]} ${label}">${icon('ChessKnight', 17)}<span>${label}</span></span>`}${mode === 'online' && room && room.clock !== 'none' ? `<time class="timer" aria-label="${colors[side]} clock" data-clock="${side}"></time>` : ''}`
}

const contents = new WeakMap<HTMLElement, string>()

// Keep unchanged controls, focus and images in the DOM between moves.
function paintPanel(selector: string, html: string) {
  const panel = el(selector)
  if (contents.get(panel) === html) return
  contents.set(panel, html)
  panel.innerHTML = html
}

function paintPlayfield() {
  paintPanel('#player', playerInfo(rotated ? 'b' : 'w'))
  paintPanel('#opponent', playerInfo(rotated ? 'w' : 'b'))
  paintClocks()
  paintBoard()
}

function paintBoard() {
  clearMarks()
  const p = position()
  const size = p.size
  const lastRow = p.board.length - size
  if (board.dataset.size !== String(size)) {
    board.style.setProperty('--size', String(size))
    board.dataset.size = String(size)
    board.setAttribute('aria-label', size + ' by ' + size + ' chessboard')
  }
  const moves = inputMoves()
  const legal = moves.filter((m) => m.from === selected)
  const targets = legal.filter((m) => !showJumps || m.jump)
  const epTarget = canQueue() ? undefined : targets.find((m) => captureSquare(p, m) !== m.to)
  const epPawn = epTarget ? captureSquare(p, epTarget) : -1
  const previous = current.moves[at - 1]
  const focusedIndex = Number((document.activeElement as HTMLElement)?.dataset.sq)
  const focus = focusedIndex >= 0 && focusedIndex < p.board.length ? focusedIndex : undefined
  const check = inCheck(p)
  // Preserve the focused button and unchanged SVG trees during selection.
  if (board.childElementCount !== p.board.length)
    board.replaceChildren(...p.board.map(() => document.createElement('button')))
  for (let j = 0; j < p.board.length; j++) {
    const i = rotated ? p.board.length - 1 - j : j
    const pc = p.board[i]
    const coord = square(i, size)
    const move = targets.find((m) => m.to === i)
    const choice = selected === i
    const source = showJumps && moves.some((m) => m.jump && m.from === i)
    const danger = check && pc === (p.turn === 'w' ? 'K' : 'k')
    const last = previous && (previous.from === i || previous.to === i)
    const jump = move?.jump
    const conditional = move && !move.castle && pc && colorOf(pc) === current.human && canQueue()
    const cls = [
      'sq',
      ((j % size) + size - Math.floor(j / size)) % 2 ? 'dark' : 'light',
      last ? 'last' : '',
      queued && (queued.move.from === i || queued.move.to === i) ? 'queued' : '',
      choice ? 'chosen' : '',
      conditional ? 'conditional' : '',
      danger ? 'check' : '',
      prefs.hints && i === epPawn ? 'ep-victim' : '',
      source ? 'eligible' : '',
      i === hint ? 'hint' : '',
      pc && moves.some((m) => m.from === i) ? 'movable' : '',
    ].join(' ')
    let action = ''
    if (move) {
      if (move.castle) action = ' castle'
      else if (conditional)
        action = jump ? ' premove jump if captured' : ' premove if captured'
      else if (jump) action = pc ? ' jump capture' : ' jump'
      else if (move === epTarget) action = ' en passant capture'
      else action = pc ? ' capture' : ' move'
    }
    const label =
      coord +
      (pc ? ' ' + colors[colorOf(pc)] + ' ' + pieceName[pc.toUpperCase()] : ' empty') +
      action +
      (queued && (queued.move.from === i || queued.move.to === i) ? ' premove' : '') +
      (danger ? ' check' : '')
    const mark =
      move && (prefs.hints || jump || move.castle)
        ? move.castle
          ? move.castle === 'k'
            ? '<span class="ep">O-O</span>'
            : '<span class="ep">O-O-O</span>'
          : jump
            ? `<span class="jump">${icon('Zap', 16)}</span>`
            : move === epTarget
              ? '<span class="ep">e.p.</span>'
              : pc
                ? '<span class="capture"></span>'
                : '<span class="dot"></span>'
        : ''
    const button = board.children[j] as HTMLButtonElement
    if (button.className !== cls) button.className = cls
    if (button.dataset.sq !== String(i)) button.dataset.sq = String(i)
    if (button.ariaLabel !== label) button.setAttribute('aria-label', label)
    if (button.ariaPressed !== String(choice)) button.setAttribute('aria-pressed', String(choice))
    const index = (focus !== undefined ? i === focus : j === lastRow) ? 0 : -1
    // A new button has tabIndex 0 by default but no attribute. The keyboard
    // handler must find that initial tab stop on the first keypress.
    if (button.tabIndex !== index || !button.hasAttribute('tabindex')) button.tabIndex = index
    const html = `${prefs.coords && j % size === 0 ? `<small aria-hidden="true" class="rank" data-mark="${coord[1]}"></small>` : ''}
      ${prefs.coords && j >= lastRow ? `<small aria-hidden="true" class="file" data-mark="${coord[0]}"></small>` : ''}
      ${pc ? pieceArt(pc) : ''}${mark}`
    if (contents.get(button) !== html || button.querySelector('.effect')) {
      contents.set(button, html)
      button.innerHTML = html
    }
  }
  syncMatePose(p, prefs, board)
  if (focus !== undefined) {
    const target = squareEl(focus)
    if (target !== document.activeElement) target.focus({ preventScroll: true })
  }
}

function hero() {
  const p = position()
  const show = p.variant !== 'plain'
  let title = p.variant === 'once' ? 'Knight jump' : rulesName(p.variant, p.size)
  let desc =
    p.variant === 'once'
      ? 'Once per game, move or capture like a knight with a rook, bishop or queen.'
      : p.variant === 'pawn'
        ? 'Lose a pawn to unlock a knight jump for your next move only.'
        : 'No special power. Use your pieces to find checkmate.'
  if (p.setup === 'old' && show)
    desc = 'In this saved game, jump a rook, bishop or queen to an empty square only.'
  if (typeof p.setup === 'number') {
    title = 'Chess960 · #' + p.setup
    desc = (show ? 'Special jumps enabled. ' : '') + 'To castle, move your king onto your rook.'
  }
  const can = inputMoves().some((m) => m.jump)
  let cta = can
    ? textBtn('jumps', showJumps ? 'Hide jumps' : 'Show jumps', showJumps ? 'EyeOff' : 'Eye')
    : textBtn('help', 'View rules', 'BookOpen')
  if (mode === 'puzzle') {
    title = revealed ? 'Solution' : solved ? 'Solved!' : 'Mate in one'
    desc = revealed
      ? 'Checkmate. Reset the puzzle to try it yourself.'
      : solved
        ? 'Checkmate. You found the only mate in one.'
        : `${colors[current.human]} to move. ${mistakes ? 'Look for another way to give check.' : 'Find the only move that delivers checkmate.'}`
    cta = revealed
      ? textBtn('restartPuzzle', 'Try again', 'RotateCcw')
      : solved
        ? textBtn('nextPuzzle', 'Next puzzle', 'ArrowRight')
        : textBtn('hint', hint >= 0 ? 'Show answer' : 'Get a hint', 'Lightbulb')
  } else if (mode === 'replay') {
    title = p.legacy ? 'Classic replay' : 'Game replay'
    desc = `${rulesName(p.variant, p.size)} · ${dimensions(p.size)}. Watch the moves or continue locally.`
    cta = finished()
      ? textBtn('first', 'Go to start', 'RotateCcw')
      : textBtn('continue', 'Play from here', 'Play')
  } else if (mode === 'online' && room?.phase === 'waiting') {
    title = 'Play a friend'
    desc = 'Share your game link. Play starts when your friend joins.'
    cta = textBtn('invite', 'Show link', 'Link2')
  } else if (reviewing()) {
    title = 'Reviewing'
    desc = 'Step through the move history. Return to the latest position to play.'
    cta = textBtn('last', 'Back to game', 'ArrowRight')
  } else if (finished()) {
    title = status()
    desc = finishText()
    cta =
      mode === 'online'
        ? textBtn('share', 'Share replay', 'Share2', !at)
        : textBtn('rematch', 'Rematch', 'RotateCcw')
  } else if (queued) {
    title = 'Premove queued'
    desc = 'Your move will play automatically if it is legal after the reply.'
    cta = textBtn('cancelQueue', 'Cancel premove', 'X')
  } else if (showJumps) {
    title = 'Jump mode'
    desc =
      selected === -1
        ? 'Select a highlighted piece, then a lightning bolt to jump.'
        : 'Choose a lightning bolt to use your jump, or hide jumps to cancel.'
  } else if (p.enPassant != null && canPlay() && movesFor(p).some((m) => captureSquare(p, m) !== m.to)) {
    title = 'En passant'
    desc =
      'Move your pawn diagonally to ' +
      square(p.enPassant, p.size) +
      ' to take the pawn that just passed. This turn only.'
    cta = textBtn('help', 'View rules', 'BookOpen')
  } else if (canQueue()) {
    title = 'Premove'
    desc = 'Tap or drag your next move while you wait. It plays only if it’s legal.'
  } else if (p.legacy) {
    title = 'Classic pawns'
    desc = 'This saved game uses single pawn moves. Start a new game for double moves and en passant.'
    cta = textBtn('new', 'New game', 'Plus')
  } else if (show && !p.rights[p.turn] && p.variant === 'once' && !computerTurn()) {
    desc =
      mode === 'online' && p.turn !== room?.side
        ? 'Your friend has used their jump. Check your own jump badge before your next move.'
        : 'You’ve spent your jump. Keep an eye on the other player’s jump status.'
  }
  return `<article class="hero"><img src="${horse}" alt=""><div><h2>${title}</h2><p>${desc}</p>${cta}</div></article>`
}

function canUndo() {
  return (
    mode === 'game' &&
    !reviewing() &&
    !current.resigned &&
    current.moves.length > (current.opponent === 'bot' && current.human === 'b' ? 1 : 0)
  )
}
function moveList() {
  if (mode === 'puzzle') {
    const date = new Date().toLocaleDateString('en', { day: 'numeric', month: 'long', timeZone: 'UTC' })
    return `<div class="sectionTitle"><h2>${icon('Puzzle')}Puzzles</h2></div><div class="puzzleGrid">
      <p>${icon('CalendarDays', 17)} ${puzzle === daily() ? 'Daily puzzle · ' + date : 'Practice puzzle ' + (puzzle + 1)}</p>
      <div>${puzzles.map((_, n) => `<button class="${n === puzzle ? 'current' : ''}" data-puzzle="${n}" aria-label="Puzzle ${n + 1}">${read('solved-' + n) ? icon('Check', 15) : n + 1}</button>`).join('')}</div>
      <p>${solved ? 'Checkmate with ' + current.labels.at(-1) : mistakes ? mistakes + ' unsuccessful ' + (mistakes === 1 ? 'try' : 'tries') : 'One move. One solution.'}</p></div>`
  }
  const rows: string[] = []
  for (let i = 0; i < current.labels.length; i += 2) {
    const row = [i, i + 1]
      .map((j) => {
        const label = current.labels[j]
        if (!label) return '<span></span>'
        const m = current.moves[j]
        const pc = current.positions[j].board[m.from]!
        return `<button class="move ${at === j + 1 ? 'current' : ''}" data-index="${j + 1}" aria-label="Move ${j + 1} ${label}">${pieceArt(pc)}${label}${m.jump ? icon('Zap', 13) : ''}</button>`
      })
      .join('')
    rows.push(`<div class="row"><span>${i / 2 + 1}.</span>${row}</div>`)
  }
  const end = at === current.moves.length
  return `<div class="sectionTitle"><h2>${icon('History', 19)}Move history</h2>${btn('share', 'Share replay', 'Share2', !rows.length, 18)}</div>
    ${rows.length ? `<div class="scrollbar">${rows.join('')}</div>` : `<div class="empty">${emptyHistory}<p>${mode === 'online' && room?.phase === 'waiting' ? 'Waiting for your friend' : 'Make a move to get started'}</p></div>`}
    <div class="pager">${btn('first', 'First position', 'ChevronsLeft', !at)}${btn('prev', 'Previous move', 'ChevronLeft', !at)}${btn('next', 'Next move', 'ChevronRight', end)}${btn('last', 'Latest position', 'ChevronsRight', end)}</div>`
}
function actions() {
  if (mode === 'online' && room) {
    const flip = textBtn('flip', 'Flip', 'ArrowDownUp')
    const exit = textBtn('play', 'Exit', 'LogOut')
    if (!room.side) return primary('play', 'Back to game', 'ArrowLeft')
    if (connection === 'expired') return primary('leaveRoom', 'Back to game', 'ArrowLeft')
    if (room.phase === 'waiting')
      return (
        `<div class="utility">${flip}${textBtn('cancelInvite', 'Cancel invite', 'X')}${exit}</div>` +
        primary('invite', 'Invite a friend', 'Link2')
      )
    if (room.phase === 'finished')
      return (
        `<div class="utility">${flip}${textBtn('share', 'Replay', 'Share2', !at)}${exit}</div>` +
        rematchButton()
      )
    const offered = room.drawOffer === room.side
    return (
      `<div class="utility">${textBtn('draw', offered ? 'Sent' : 'Draw', 'Handshake', !!room.drawOffer)}${flip}${textBtn('resign', 'Resign', 'Flag')}</div>` +
      (reviewing()
        ? primary('last', 'Back to live', 'ArrowRight')
        : `<button class="room-summary" data-act="roomInfo">${icon('UsersRound', 19)}<span>${dimensions(room.size)} · ${clockName(room.clock)}</span>${icon('ChevronDown', 16)}</button>`)
    )
  }
  if (mode === 'puzzle')
    return `<div class="utility">${textBtn('restartPuzzle', 'Reset', 'RotateCcw')}${textBtn('flip', 'Flip', 'ArrowDownUp')}${textBtn('nextPuzzle', 'Next', 'ArrowRight')}</div>${primary('play', 'Back to game', 'ArrowLeft')}`
  if (mode === 'replay') {
    const watch = replayTimer
      ? textBtn('watch', 'Pause', 'Pause')
      : textBtn('watch', 'Watch', 'Play', !current.moves.length)
    return `<div class="utility">${watch}${textBtn('flip', 'Flip', 'ArrowDownUp')}${textBtn('share', 'Share', 'Share2')}</div>${primary('play', 'Back to game', 'ArrowLeft')}`
  }
  return `<div class="utility">${textBtn('undo', 'Undo', 'Undo2', !canUndo())}${textBtn('flip', 'Flip', 'ArrowDownUp')}${textBtn('resign', 'Resign', 'Flag', finished() || reviewing() || computerTurn())}</div>
    ${multiplayer ? '<div class="start-actions">' + primary('online', 'Play a friend', 'UsersRound') : ''}
    <button class="primary new-game"  data-act="new" aria-haspopup="dialog" title="Choose board size and start a new game">${icon('Plus', 21)}New game<span class="current-size">${dimensions(position().size)}${icon('ChevronDown', 14)}</span></button>${multiplayer ? '</div>' : ''}`
}
let displayed: { session: Session; length: number; mode: Mode } | undefined
function renderHistory() {
  const root = el('#history')
  if (
    mode === 'puzzle' ||
    !current.moves.length ||
    displayed?.session !== current ||
    displayed.length !== current.moves.length ||
    displayed.mode !== mode
  ) {
    root.innerHTML = moveList()
    displayed = { session: current, length: current.moves.length, mode }
  } else {
    root.querySelector('.current')?.classList.remove('current')
    root.querySelector('[data-index="' + at + '"]')?.classList.add('current')
    for (const b of root.querySelectorAll<HTMLButtonElement>('.pager button'))
      b.disabled =
        b.dataset.act === 'prev' || b.dataset.act === 'first' ? !at : at === current.moves.length
  }
  root.querySelector('[aria-current]')?.removeAttribute('aria-current')
  root.querySelector('.current')?.setAttribute('aria-current', 'step')
}
const seatWarning =
  'Storage unavailable. Your seat is temporary. Keep this tab open and avoid reloading.'

function centerCurrentMove() {
  const target = document.querySelector<HTMLElement>('.move.current')
  if (!target) return
  const list = el('.scrollbar')
  list.scrollTop = target.offsetTop - (list.clientHeight - target.offsetHeight) / 2
}
// A change of orientation or rail width can shrink the visible move list
// without changing the position. Leave the page itself at its scroll offset.
if (typeof ResizeObserver !== 'undefined')
  new ResizeObserver(centerCurrentMove).observe(el('#history'))

function render() {
  const warn = el('#seatWarning')
  warn.hidden = !(multiplayer && mode === 'online' && room?.side && temporarySeat(room.id))
  warn.textContent = warn.hidden ? '' : seatWarning
  const before = document.activeElement as HTMLElement | null
  const restoreAction = before?.closest('main') && before?.dataset.act
  const restorePuzzle = before?.dataset.puzzle
  const restoreMove = before?.dataset.index
  if (document.body.dataset.theme !== prefs.theme) document.body.dataset.theme = prefs.theme
  document.body.classList.toggle('network-game', multiplayer)
  document.body.classList.toggle('live-game', mode === 'online')
  paintLiveStrip()
  const title =
    (mode === 'online'
      ? status()
      : mode === 'game'
        ? 'Play'
        : mode === 'puzzle'
          ? 'Puzzles'
          : 'Replay') +
    ' · ' +
    dimensions(position().size) +
    ' · Rankshift Chess'
  if (document.title !== title) document.title = title
  document
    .querySelectorAll('nav button')
    .forEach((b) =>
      b.classList.toggle(
        'active',
        b.getAttribute('data-act') ===
          (mode === 'online' ? 'online' : mode === 'puzzle' ? 'puzzle' : 'play'),
      ),
    )
  for (const button of document.querySelectorAll('nav button')) {
    if (button.classList.contains('active')) button.setAttribute('aria-current', 'page')
    else button.removeAttribute('aria-current')
  }
  paintPlayfield()
  paintPanel('#hero', hero())
  renderHistory()
  paintPanel('#actions', actions())
  centerCurrentMove()
  if (before && !before.isConnected && !dialog.open) {
    if (restoreAction)
      document
        .querySelector<HTMLElement>('main [data-act="' + restoreAction + '"]')
        ?.focus({ preventScroll: true })
    if (restorePuzzle !== undefined)
      document
        .querySelector<HTMLElement>('[data-puzzle="' + restorePuzzle + '"]')
        ?.focus({ preventScroll: true })
    if (restoreMove !== undefined)
      document
        .querySelector<HTMLElement>('#history [data-index="' + restoreMove + '"]')
        ?.focus({ preventScroll: true })
  }
  think()
}

function go(s: Session, newMode: typeof mode, index = s.moves.length) {
  clearTimeout(replayTimer)
  replayTimer = 0
  queued = undefined
  endDrag()
  clearTimeout(resultTimer)
  clearTimeout(toastTimer)
  el('#notice').classList.remove('visible')
  if (newMode !== 'online' && online) disconnect()
  silence()
  stopBot()
  current = s
  if (newMode === 'game') savedGame = s
  rotated = current.human === 'b'
  mode = newMode
  at = index
  solved = false
  revealed = false
  mistakes = 0
  resetPick()
  dialog.close()
  render()
}
function puzzleAt(n: number) {
  if (location.hash) history.replaceState(null, '', location.href.split('#')[0])
  puzzle = n
  go(puzzleSession(puzzles[puzzle].line), 'puzzle')
}
function pauseReplay() {
  if (!replayTimer) return
  clearTimeout(replayTimer)
  replayTimer = 0
  render()
}
// Review only changes the visible position. Stop on manual navigation or
// interruption so playback never advances behind an open dialog or hidden tab.
function jumpTo(index: number, watch = false) {
  if (index < 0 || index > current.moves.length || mode === 'puzzle') return
  if (!watch && index === at) return pauseReplay()
  clearTimeout(replayTimer)
  replayTimer = watch && mode === 'replay' && index < current.moves.length
    ? window.setTimeout(() => jumpTo(index + 1, true), 1200)
    : 0
  clearTimeout(resultTimer)
  queued = undefined
  endDrag()
  const forward = index === at + 1
  stopBot()
  at = index
  resetPick()
  render()
  if (forward) presentMove(current.positions[at - 1], position(), current.moves[at - 1], squareEl, prefs)
  tell(at ? current.labels[at - 1] : 'Starting position')
}
function commit(move: Move, dragged = false) {
  if (mode === 'online') {
    if (!canPlay()) return
    draggedMove = dragged
    void submit({ type: 'move', move })
    return
  }
  const p = position()
  if (mode === 'puzzle') {
    const { solution } = puzzles[puzzle]
    if (square(move.from, p.size) + square(move.to, p.size) !== solution) {
      mistakes++
      resetPick()
      render()
      notice('That doesn’t give mate. Try another move.')
      squareEl(move.to)?.classList.add('mistake')
      return
    }
    solved = true
    if (!revealed) saved('Puzzle ' + (puzzle + 1), store('solved-' + puzzle, true))
  }
  endDrag()
  if (dialog.open && dialog.querySelector('[data-promote]')) dialog.close()
  append(current, move)
  at++
  resetPick()
  if (mode === 'game') persistGame(current)
  render()
  const wait = presentMove(p, position(), move, squareEl, prefs, dragged)
  tell(`${colors[p.turn]} played ${current.labels.at(-1)}. ${status()}`)
  if (solved) notice(revealed ? 'Solution: ' + current.labels.at(-1) : 'Checkmate! Puzzle solved.')
  else if (finished()) {
    const final = position()
    resultTimer = window.setTimeout(() => {
      if (mode === 'game' && position() === final && !dialog.open) finishDialog()
    }, wait)
  } else if (inCheck(position())) notice(colors[position().turn] + ' is in check')
  else if (captureSquare(p, move) !== move.to) notice('En passant')
  consumeQueue()
}

function pick(i: number, dragged = false) {
  const waiting = canQueue()
  if (!canPlay() && !waiting) {
    if (reviewing()) notice('Go to the latest move to keep playing.')
    else if (mode === 'replay')
      notice(finished() ? 'Review an earlier move to continue locally.' : 'Choose Play from here to continue locally.')
    else if (solved) notice(revealed ? 'Reset to try this puzzle.' : 'Solved! Choose another puzzle.')
    else if (finished()) finishDialog()
    else if (mode === 'online' && !sending) {
      if (room?.phase === 'waiting') inviteDialog()
      else notice(connection === 'offline' ? 'Reconnecting…' : 'It’s your friend’s turn.')
    }
    return
  }
  const p = position()
  const side = waiting ? current.human : p.turn
  const moves = inputMoves()
  const found = moves.filter((m) => m.from === selected && m.to === i && (!showJumps || m.jump))
  if (found.length > 1) {
    promotion = found
    openDialog(
      'Promotion',
      `<p>Choose a piece for your pawn.</p><div class="choices">${promotion.map((m, k) => `<button data-promote="${k}">${pieceArt((side === 'w' ? m.promotion : m.promotion?.toLowerCase()) as Piece)}${pieceName[m.promotion!]}</button>`).join('')}</div>`,
    )
  } else if (found.length) chooseMoveOnBoard(found[0], dragged)
  else {
    const pc = p.board[i]
    if (pc && colorOf(pc) === side && selected !== i) {
      const options = moves.filter((m) => m.from === i && (!showJumps || m.jump))
      if (!options.length) {
        notice(
          showJumps
            ? 'Pick a highlighted rook, bishop or queen.'
            : inCheck(p)
              ? 'Your move must escape check.'
              : 'No legal moves for this piece.',
        )
        selected = -1
      } else {
        selected = i
        tell(
          (waiting ? 'Premove destinations: ' : 'Legal destinations: ') +
            options.map((m) => square(m.to, p.size) + (m.jump ? ' jump' : '')).join(', '),
        )
      }
    } else selected = -1
    paintBoard()
    if (showJumps) paintPanel('#hero', hero())
  }
}

interface Drag {
  from: number
  x: number
  y: number
  id: number
  ghost?: SVGElement
}
let drag: Drag | undefined
// Ignore only the synthetic click following a drag. A new press starts a new move.
let justDragged = false
function endDrag() {
  drag?.ghost?.remove()
  board.querySelector('.dragging')?.classList.remove('dragging')
  board.querySelector('.over')?.classList.remove('over')
  drag = undefined
}
const findSquare = (target: EventTarget | null) =>
  Number((target as Element | null)?.closest<HTMLButtonElement>('[data-sq]')?.dataset.sq)
board.addEventListener(
  'pointerdown',
  (e) => {
    if (e.button === 2 && queued) {
      e.preventDefault()
      e.stopImmediatePropagation()
      cancelQueue()
    }
  },
  true,
)
board.addEventListener('pointerdown', (e) => {
  if (!e.isPrimary || e.button !== 0) return
  justDragged = false
  if (!canPlay() && !canQueue()) return
  const from = findSquare(e.target)
  if (!inputMoves().some((m) => m.from === from && (!showJumps || m.jump))) return
  drag = { from, x: e.clientX, y: e.clientY, id: e.pointerId }
})
window.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id) return
  if (!drag.ghost) {
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 7) return
    selected = drag.from
    paintBoard()
    const sq = squareEl(selected)
    const ghost = sq.querySelector('svg.man')!.cloneNode(true) as SVGElement
    ghost.classList.add('ghost')
    ghost.style.width = sq.clientWidth + 'px'
    drag.ghost = ghost
    document.body.append(ghost)
    sq.classList.add('dragging')
  }
  drag.ghost.style.left = e.clientX + 'px'
  drag.ghost.style.top = e.clientY + 'px'
  const sq = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-sq]')
  board.querySelector('.over')?.classList.remove('over')
  sq?.classList.add('over')
})
window.addEventListener('pointerup', (e) => {
  if (!drag || e.pointerId !== drag.id) return
  if (drag.ghost) {
    justDragged = true
    const target = findSquare(document.elementFromPoint(e.clientX, e.clientY))
    if (!Number.isNaN(target) && target !== drag.from) pick(target, true)
  }
  endDrag()
})
window.addEventListener('pointercancel', endDrag)
window.addEventListener('blur', endDrag)
board.addEventListener('click', (e) => {
  const target = findSquare(e.target)
  if (!Number.isNaN(target) && (e.detail === 0 || !justDragged)) pick(target)
})
board.addEventListener('keydown', (e) => {
  const i = findSquare(e.target)
  if (!Number.isInteger(i) || e.ctrlKey || e.metaKey || e.altKey) return
  const size = position().size
  const delta: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: size, ArrowUp: -size }
  const edge = e.key === 'Home' || e.key === 'End'
  if (!edge && !delta[e.key]) return
  e.preventDefault()
  const n = edge
    ? i - i % size + ((e.key === 'End') !== rotated ? size - 1 : 0)
    : i + delta[e.key] * (rotated ? -1 : 1)
  if (n < 0 || n >= position().board.length || (!edge && Math.abs((n % size) - (i % size)) > 1)) return
  board.querySelector('[tabindex="0"]')?.setAttribute('tabindex', '-1')
  squareEl(n).tabIndex = 0
  squareEl(n).focus()
})
function openDialog(title: string, body: string) {
  pauseReplay()
  clearTimeout(resultTimer)
  const scroll = dialog.open ? dialog.querySelector('.invite-options')?.scrollTop : 0
  const before = dialog.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null
  dialog.innerHTML = `<div class="modal"><div class="titleline"><h2 id="title" tabindex="-1"></h2>${btn('close', 'Close', 'X')}</div>${body}</div>`
  el('#title').textContent = title
  if (!dialog.open) dialog.showModal()
  const options = dialog.querySelector('.invite-options')
  if (options && scroll) options.scrollTop = scroll
  const replacement = before?.dataset.option
    ? dialog.querySelector<HTMLElement>(
        '[data-option="' + before.dataset.option + '"][data-val="' + before.dataset.val + '"]',
      )
    : before?.id === 'variant'
      ? dialog.querySelector<HTMLElement>('#variant')
      : null
  ;(replacement ?? dialog.querySelector<HTMLElement>('#openReplay') ?? el('#title')).focus()
}
function close() {
  if (mode === 'online' && (!room?.side || connection === 'expired')) {
    switchToGame()
    return
  }
  dialog.close()
}
function dialogError(message: string) {
  if (!dialog.open) {
    notice(message)
    return
  }
  let error = dialog.querySelector('p[role=alert]')
  if (!error) {
    error = document.createElement('p')
    error.setAttribute('role', 'alert')
    error.className = 'desc warning'
    el('.modal').append(error)
  }
  error.textContent = message
}
dialog.addEventListener('cancel', (e) => {
  e.preventDefault()
  close()
})
dialog.addEventListener('click', (e) => {
  if (e.target === dialog) close()
})

const privacyButton = '<button class="privacy-link" data-act="privacy" aria-haspopup="dialog">Privacy policy</button>'
const inviteStatus = () => navigator.onLine === false
  ? 'You’re offline. Reconnect to play a friend. Games are saved online.'
  : 'Games are saved online.'
const onlinePrivacy = () =>
  `<p class="privacy-note"><span role="status" data-invite-status>${inviteStatus()}</span> ${privacyButton}</p>`
// Browser connectivity is a hint. Preserve custom settings and let the
// server determine reachability even when the browser reports offline.
if (multiplayer) {
  const refresh = () => {
    const status = dialog.querySelector('[data-invite-status]')
    if (status) status.textContent = inviteStatus()
  }
  window.addEventListener('online', refresh)
  window.addEventListener('offline', refresh)
}

// Use a separate dialog so reading the policy never submits or resets a form,
// closes an invite preview, or navigates away from an offline game.
function showPrivacy() {
  if (document.querySelector('#privacy')) return
  const policy = document.createElement('dialog')
  policy.id = 'privacy'
  policy.setAttribute('aria-labelledby', 'privacy-title')
  policy.innerHTML = `<div class="privacy-bar">
    <h1 id="privacy-title">Privacy policy</h1>
    <button type="button" class="icon-btn" aria-label="Close privacy policy">${icon('X', 19)}</button>
    </div>
    <div class="policy" tabindex="0" role="region" aria-label="Rankshift Chess privacy policy">${privacyContent(policyText)}</div>`
  policy.querySelector('button')!.addEventListener('click', () => policy.close())
  policy.addEventListener('click', (event) => {
    if (event.target === policy) policy.close()
  })
  policy.addEventListener('close', () => policy.remove(), { once: true })
  document.body.append(policy)
  policy.showModal()
}

function choose(group: string, opts: Record<string, string>, value: string) {
  return `<div class="choice" role="group" aria-label="${group}">${Object.entries(opts)
    .map(
      ([key, title]) =>
        `<button data-option="${group}" data-val="${key}" aria-pressed="${key === value}">${title}</button>`,
    )
    .join('')}</div>`
}
function sizePicker() {
  return `<h3 id="size-label">Board size</h3><div class="choice sizes" role="group" aria-labelledby="size-label">${boardSizes
    .map(
      (size) =>
        `<button data-option="size" data-val="${size}" aria-pressed="${pickedSize === size}">
    <i class="size-grid" data-squares="${size}" aria-hidden="true"></i>${dimensions(size)}</button>`,
    )
    .join('')}</div>`
}
function clockPicker() {
  const { start, increment } = clockSettings(customClock)
  const options = (min: number, max: number, value: number) =>
    Array.from({ length: max - min + 1 }, (_, index) => {
      const n = min + index
      return `<option value="${n}" ${n === value ? 'selected' : ''}>${n}</option>`
    }).join('')
  const buttons = [...timePresets, 'custom' as const].map((key) =>
    `<button data-option="clock" data-val="${key}" aria-pressed="${key === pickedClock}">${key === 'custom' ? 'Custom' : clockName(key)}</button>`,
  )
  return `<h3 id="clock-label">${icon('Clock3', 16)} Time control</h3>
    <div class="choice time-presets" role="group" aria-labelledby="clock-label">${buttons.join('')}</div>
    ${pickedClock === 'custom' ? `<div class="time-custom">
      <label>Minutes each<select id="clock-minutes">${options(1, MAX_MINUTES, start / 60_000)}</select></label>
      <label>Extra sec per move<select id="clock-increment">${options(0, MAX_INCREMENT, increment / 1000)}</select></label>
    </div>` : ''}
    <p class="desc" id="time-description" role="status">${clockDescription(selectedClock())}</p>`
}

function newDialog() {
  openDialog(
    inviteSetup ? 'Play a friend' : 'New game',
    `
    ${inviteSetup ? '<div class="invite-options">' : ''}
    ${inviteSetup && lastRoom() ? `<button class="resume" data-act="resume">${icon('History', 17)} Reopen last online game ${icon('ArrowRight', 16)}</button>` : ''}
    ${sizePicker()}
    ${
      pickedSize === 8
        ? `<h3>Back rank</h3>${choose('layout', { standard: 'Standard', '960': icon('Dices', 17) + 'Chess960' }, layout)}
    ${layout === '960' ? '<p class="desc">Both sides get the same random back rank. To castle, move your king onto your rook.</p>' : ''}`
        : ''
    }
    ${inviteSetup ? clockPicker() : ''}
    <label for="variant">Rules</label>
    <select id="variant">${Object.entries({ ...names, plain: plainNames[pickedSize] })
      .map(([n, name]) => `<option value="${n}" ${variant === n ? 'selected' : ''}>${name}</option>`)
      .join('')}</select>
    <p class="desc">${variant === 'once' ? 'Each player can move or capture once with a knight jump using a rook, bishop or queen.' : variant === 'pawn' ? 'After losing a pawn, you can jump on your next turn only.' : 'No special power. Pieces move and capture normally.'}</p>
    ${
      inviteSetup
        ? `
    <h3>Play as</h3>${choose('color', { w: '<i class="disc white-disc"></i>White', random: icon('Dices', 17) + 'Random', b: '<i class="disc black-disc"></i>Black' }, pickedColor)}
    </div>
    ${onlinePrivacy()}
    ${primary('createInvite', 'Create game link', 'Link2')}`
        : `
    <h3>Opponent</h3>
    ${choose('opponent', { bot: icon('Bot') + 'Computer', local: icon('UsersRound') + 'Local player' }, opponent)}
    ${
      opponent === 'bot'
        ? `
      <h3>Difficulty</h3>${choose('difficulty', levels, level)}
      <h3>Play as</h3>${choose('color', { w: '<i class="disc white-disc"></i>White', random: icon('Dices', 17) + 'Random', b: '<i class="disc black-disc"></i>Black' }, pickedColor)}`
        : '<p class="desc">Take turns playing on this device. White moves first.</p>'
    }
    ${!sameLocalSave() ? '<p class="desc warning">Another tab changed your save. This game will stay in this tab only.</p>' : current.moves.length && !current.resigned && !resultFor(current.positions.at(-1)!) ? '<p class="desc warning">Starting a new game replaces the current one.</p>' : ''}
    ${primary('start', 'Start game', 'Swords')}
    ${multiplayer ? `<button class="online-option" data-act="onlineFromNew">${icon('UsersRound', 18)} Play a friend online</button>` : ''}`
    }`,
  )
}
dialog.addEventListener('change', (e) => {
  const input = e.target as HTMLSelectElement
  if (input.id === 'clock-minutes' || input.id === 'clock-increment') {
    const minutes = dialog.querySelector<HTMLSelectElement>('#clock-minutes')!
    const increment = dialog.querySelector<HTMLSelectElement>('#clock-increment')!
    const clock = minutes.value + '+' + increment.value
    if (isClock(clock)) {
      customClock = clock
      el('#time-description').textContent = clockDescription(clock)
    } else newDialog()
    return
  }
  if (input.id === 'variant') {
    variant = input.value as Variant
    newDialog()
  }
})
function levelDialog() {
  openDialog(
    'Computer difficulty',
    `<p>Change how far the computer searches. Your current position will stay the same.</p>
  ${choose('liveLevel', levels, current.level)}`,
  )
}
function options() {
  const swatches = Object.fromEntries(
    themes.map((color) => [color, `<i class="palette ${color}"></i>` + color]),
  )
  openDialog(
    'Settings',
    `<h3>Board theme</h3>${choose('theme', swatches, prefs.theme)}
    <div class="toggles">${(
      [
        ['coords', 'Board coordinates'],
        ['hints', 'Legal move markers'],
        ['motion', 'Move animations'],
        ['sound', 'Game sounds'],
      ] as const
    )
      .map(
        ([key, label]) => `
      <button data-pref="${key}" role="switch" aria-checked="${prefs[key]}">${label}<i></i></button>`,
      )
      .join('')}</div>
    <p class="desc">Jump destinations always show a lightning bolt. Preferences and local games stay on this device.</p>
    <div class="privacy-settings">${privacyButton}</div>
    <button class="import" data-act="import">Open a replay</button>
    ${pagesEdition ? appControls() : ''}`,
  )
}
function help() {
  const v = position().variant
  openDialog(
    'How to play',
    `
    <div class="lesson"><div class="mini">${Array.from({ length: 16 }, (_, i) => `<div>${i === 12 ? pieceArt('R') : v !== 'plain' && (i === 5 || i === 10) ? icon('Zap', 16) : ''}</div>`).join('')}</div><div>
      <h3>${rulesName(v, position().size)} · ${dimensions(position().size)}</h3>
      <p>${v === 'once' ? 'Each player gets one knight jump per game. Spend it with a rook, bishop or queen.' : v === 'pawn' ? 'After losing a pawn, your rook, bishop or queen can jump on your very next turn only.' : 'Play without special powers.'}</p></div></div>
    ${v === 'plain' ? '' : `<h3>Using the jump</h3><p>Tap or drag a piece to a lightning bolt, two squares one way and one across. You can leap over pieces. ${position().setup === 'old' ? 'The landing square must be empty in this saved game.' : 'Land on an empty square or take an opposing piece, including a recapture. You cannot take a king. The power itself does not put a king in check.'} This uses your whole turn. Your piece still attacks normally after landing, so a jump can give or block check.</p>`}
    ${multiplayer ? '<h3>Online games</h3><p>Choose Play a friend and send the link to one person. The first person to join plays the other side. Reopen that link in the same browser to return. Clocks keep running while disconnected. Online games end in a draw after 1,024 turns.</p>' : ''}
    <h3>Mark the board</h3><p>Right-click to circle a square. Drag with the right mouse button to draw an arrow. Only you see these marks. Left-click to clear them.</p>
    <h3>Keyboard controls</h3>
    <p>Use arrows to move between squares, Home and End for the edges of a row, and Enter or Space to select. Press F to flip the board, J for jumps and Escape to cancel. Outside the board, use left and right to review moves, Home for the start and End for the latest move.</p>
    <h3>Starting position</h3>
    <p>There is a pawn on every file. ${position().setup === 'old' ? 'This board keeps the original lineup without knights.' : position().size === 8 ? 'Each side has two knights. Castling requires an unmoved king and rook and a safe route for your king.' : position().size === 7 ? 'Each side has one knight. No castling on this board.' : 'No knights or castling on this board.'}</p>
    ${typeof position().setup === 'number' ? '<h3>Chess960</h3><p>Both players start with the same shuffled back rank. Move the king onto your rook to castle. The king ends on c or g and the rook on d or f.</p>' : ''}
    <h3>Premoves</h3>
    <p>While the computer or your friend is thinking, tap or drag your next move. It plays only if legal. Queue a different move to replace it, or cancel with the button, Escape or right-click.</p>
    <h3>Pawns</h3>
    <p>Move forward one square and capture diagonally. Promote to a queen, rook, bishop${position().size > 6 && position().setup !== 'old' ? ' or knight' : ''} on the last rank. ${position().legacy ? 'This older game uses single pawn moves. Start a new game to enable double moves and en passant.' : 'From its starting rank a pawn may advance two squares if both are empty.'}</p>
    ${position().legacy ? '' : '<h3>En passant</h3><p>If an opposing pawn moves two squares and lands beside yours, you may capture it on your very next turn. Move diagonally onto the square it passed, marked e.p. The opposing pawn comes off the board.</p>'}
    <h3>Win by checkmate</h3>
    <p>White starts. Your king must never be left in check. Checkmate means the king is in check and no legal move can save it, including a jump or en passant.</p>
    <h3>Draws</h3><p>Stalemate, bare kings, king and bishop or knight versus king, three repetitions with identical rights, or 60 turns in a row without a capture or pawn move.</p>
    ${primary('close', 'Got it', 'Check')}`,
  )
}
function finishText() {
  if (mode === 'online' && room?.result) {
    const { reason, winner } = room.result
    if (reason === 'resign') return colors[other(winner!)] + ' resigned.'
    if (reason === 'agreement') return 'Draw by agreement.'
    if (reason === 'limit') return 'Online move limit reached.'
    if (reason === 'timeout')
      return winner
        ? colors[other(winner)] + ' ran out of time.'
        : 'Time ran out with insufficient material to mate.'
  }
  if (current.resigned) return colors[current.resigned] + ' resigned.'
  const reason = resultFor(position())
  return reason
    ? {
        mate: 'Checkmate in ' + Math.ceil(at / 2) + ' moves.',
        stalemate: 'Stalemate. No legal moves remain.',
        material: 'Insufficient mating material.',
        repetition: 'The same position appeared three times.',
        quiet: '60 turns without a pawn move or capture.',
      }[reason]
    : ''
}
function finishDialog() {
  const mate = !current.resigned && resultFor(position()) === 'mate'
  openDialog(
    status(),
    `<div class="finish ${mate ? 'checkmate' : ''}">${icon('Trophy', 56)}${mate ? '<strong>Checkmate</strong>' : ''}<p>${mate ? current.labels[at - 1] + ' · Move ' + Math.ceil(at / 2) : finishText()}</p></div>${rematchButton()}<div class="choice">${textBtn('close', 'Review board', 'History')}${textBtn('share', 'Share replay', 'Share2', !at)}</div>`,
  )
  if (mate && motionAllowed(prefs)) {
    el('.checkmate .icon').animate(
      [
        { opacity: 0, transform: 'translateY(16px) scale(.5) rotate(-18deg)' },
        { opacity: 1, transform: 'translateY(-5px) scale(1.12) rotate(4deg)', offset: 0.66 },
        { transform: 'none' },
      ],
      { duration: 430, easing: 'ease-out' },
    )
    el('.modal').animate(
      [
        { opacity: 0, transform: 'translateY(12px)' },
        { opacity: 1, transform: 'none' },
      ],
      { duration: 215 },
    )
  }
}
function share() {
  if (current.moves.length > maxPlies)
    return notice('This game is too long to export. The replay limit is ' + maxPlies + ' turns.')
  const hash = encodeReplay(
    position().variant,
    current.moves,
    position().legacy,
    position().size,
    position().setup,
  )
  const offline = location.protocol === 'file:'
  openDialog(
    'Share replay',
    `<p>${offline ? 'Copy this replay code. Open it in another copy of Rankshift Chess using Settings.' : 'Anyone with access to this game can replay the moves. No account or personal preferences are included.'}</p>
    <input readonly id="link" aria-label="Replay" />
    ${primary('copy', offline ? 'Copy code' : 'Copy link', 'Copy')}`,
  )
  const input = el('#link') as HTMLInputElement
  input.value = shareLink(location, hash)
  input.select()
}
async function copy() {
  const field = el('#link') as HTMLInputElement
  field.select()
  try {
    await navigator.clipboard.writeText(field.value)
  } catch {
    if (!field.isConnected || !dialog.open) return
    try {
      field.select()
      if (!document.execCommand('copy')) throw Error()
    } catch {
      dialogError('Select the text and copy it manually.')
      return
    }
  }
  if (!field.isConnected || !dialog.open) return
  if (field.hasAttribute('data-invite')) {
    if (field.isConnected) {
      const b = dialog.querySelector('[data-act="copy"]')
      if (b) b.innerHTML = icon('Check', 19) + ' Link copied'
    }
  } else {
    close()
    notice('Replay copied')
  }
}
function leavingRoom(r: LiveView) {
  const resume = temporarySeat(r.id) ? seatWarning : 'You can return through Play a friend in this browser.'
  if (r.phase === 'waiting') return resume + ' Your invite will stay open.'
  if (r.phase !== 'playing') return resume
  return resume + (r.clock !== 'none' ? ' The clock will keep running.' : ' The game will stay open.')
}
function importDialog() {
  const leave = mode === 'online' && room?.side && (playingOnline() || room.phase === 'waiting')
    ? leavingRoom(room)
    : ''
  openDialog(
    'Open a replay',
    `<p>Paste a replay code or link. ${leave || 'Your current game will be kept.'}</p><input maxlength="4096" autocomplete="off" id="openReplay" aria-label="Replay link or code" placeholder="#4o6s.…">` +
      primary('loadReplay', leave ? 'Leave and open replay' : 'Open replay', 'Play'),
  )
}
function openReplay(hash: string, fromForm = false) {
  const replay = decodeReplay(hash)
  if (!replay) {
    if (!fromForm) switchToGame()
    dialogError('Invalid replay. Check the link and try again.')
    return
  }
  go(
    session(
      replay.variant,
      { ...savedGame, human: 'w', opponent: 'local' },
      replay.moves,
      replay.legacy,
      replay.size,
      replay.setup,
    ),
    'replay',
  )
  if (fromForm && ['http:', 'https:'].includes(location.protocol) && location.hash !== hash) {
    try {
      history.pushState(null, '', hash)
    } catch {
      notice('Replay opened. This browser cannot save the link in history.')
    }
  }
}
function switchToGame() {
  if (location.hash) history.replaceState(null, '', location.href.split('#')[0])
  go(savedGame, 'game')
}
function newGame(s: Session) {
  if (location.hash) history.replaceState(null, '', location.href.split('#')[0])
  persistGame(s)
  go(s, 'game')
}
function undo() {
  if (!canUndo()) return
  const plies = current.opponent === 'bot' && position().turn === current.human ? 2 : 1
  const wasRotated = rotated
  newGame(
    session(
      position().variant,
      current,
      current.moves.slice(0, -plies),
      position().legacy,
      position().size,
      position().setup,
    ),
  )
  rotated = wasRotated
  render()
}
function toggleJumps() {
  if ((mode !== 'game' && mode !== 'online') || !inputMoves().some((m) => m.jump)) return
  showJumps = !showJumps
  selected = -1
  paintBoard()
  paintPanel('#hero', hero())
}
function rematchButton() {
  if (mode !== 'online' || !room?.rematch) return primary('rematch', 'Rematch', 'RotateCcw')
  return room.rematch === room.side
    ? '<button disabled class="primary pending">Rematch requested</button>'
    : primary('rematch', 'Accept rematch', 'RotateCcw')
}

let clockTimer = 0
function paintClocks() {
  window.clearTimeout(clockTimer)
  if (document.hidden) return
  if (mode !== 'online' || !room || room.clock === 'none') return
  const elapsed = performance.now() - sampledAt
  if (room.phase === 'playing' && connection !== 'expired') {
    const left = room.remaining[room.turn] - elapsed
    if (left > 0) clockTimer = window.setTimeout(paintClocks, left <= 10_000 ? 100 : 250)
  }
  for (const el of document.querySelectorAll<HTMLElement>('[data-clock]')) {
    const side = el.dataset.clock as Color
    const active = room.phase === 'playing' && room.turn === side
    const left = room.remaining[side] - (active ? elapsed : 0)
    const value = timeLeft(left)
    if (el.textContent !== value) el.textContent = value
    el.classList.toggle('ticking', active)
    el.classList.toggle('urgent', active && left <= 20_000)
  }
}

function paintLiveStrip() {
  const strip = el('#liveStrip')
  let message = ''
  if (mode === 'online' && room?.side) {
    if (connection === 'expired') message = 'Game expired <button data-act="leaveRoom">Exit</button>'
    else if (connection === 'offline') message = icon('WifiOff', 17) + ' Reconnecting…'
    else if (room.drawOffer && room.drawOffer !== room.side)
      message =
        'Draw offered <button data-act="acceptDraw">Accept</button><button data-act="declineDraw">Decline</button>'
    else if (reviewing() && room.phase === 'playing')
      message =
        (room.turn === room.side ? 'Your turn' : 'Reviewing moves') +
        '<button data-act="last">Return to live board</button>'
  }
  if (!message && queued) {
    const m = queued.move
    message =
      'Premove · ' +
      square(m.from, position().size) +
      ' → ' +
      square(m.to, position().size) +
      (m.promotion ? '=' + m.promotion : '') +
      '<button data-act="cancelQueue">Cancel</button>'
  }
  strip.innerHTML = message
  strip.hidden = !message
}

function disconnect() {
  online?.close()
  online = undefined
  room = undefined
  sending = false
  draggedMove = false
  if (location.hash.startsWith('#room=')) history.replaceState(null, '', location.href.split('#')[0])
}

function roomDetails(r: LiveView, side: Color) {
  return `<div class="room-details"><span><i class="disc ${side === 'w' ? 'white' : 'black'}-disc"></i>${colors[side]}</span><span><i class="size-grid" data-squares="${r.size}"></i>${dimensions(r.size)}</span>${typeof r.setup === 'number' ? '<span>Chess960 #' + r.setup + '</span>' : ''}<span>${icon('Clock3', 16)}${clockName(r.clock)}</span></div>`
}

function inviteDialog() {
  if (!room?.side || room.phase !== 'waiting') return
  const share = typeof navigator.share === 'function'
  openDialog(
    'Invite a friend',
    `
    <p>The first person to join plays ${colors[other(room.side)]}. Send the link to one friend.</p>
    ${roomDetails(room, room.side)}
    <label for="link">Your game link</label>
    <input id="link" data-invite readonly aria-label="Game link">
    <div class="invite-actions">${primary('copy', 'Copy link', 'Copy')}${share ? primary('nativeShare', 'Share', 'Send') : ''}</div>
    <p class="listening"><i></i>Waiting for your friend to join</p>
    <p class="desc">${temporarySeat(room.id) ? seatWarning : 'Keep this tab open or return with the same browser.'} ${room.clock === 'none' ? 'This invite expires in 7 days.' : 'Your clocks start when your friend joins.'}</p>`,
  )
  const input = el('#link') as HTMLInputElement
  input.value = shareLink(location, '#room=' + room.id)
  input.addEventListener('click', () => input.select())
}

function showGuest(r: LiveView) {
  if (r.phase !== 'waiting') {
    openDialog(
      r.phase === 'cancelled' ? 'Invite cancelled' : 'Game full',
      '<p>' +
        (r.phase === 'cancelled'
          ? 'This link is no longer active.'
          : 'Both seats are taken. If you already joined, open the link in the browser you used to play.') +
        '</p>' +
        primary('play', 'Back to game', 'ArrowLeft'),
    )
    return
  }
  const side = other(r.host)
  openDialog(
    'Join a game',
    `
    <p>You’ve been invited to play <b>${rulesName(r.variant, r.size)}</b>. You’ll play ${colors[side]}.</p>
    ${roomDetails(r, side)}
    <p class="desc">${r.variant === 'once' ? (r.setup === 'old' ? 'A rook, bishop or queen may jump like a knight to an empty square once per side.' : 'Each player may move or capture like a knight once with a rook, bishop or queen.') : r.variant === 'pawn' ? 'After losing a pawn, you can jump on your next turn only.' : 'No special power. Pieces move and capture normally.'}</p>
    <p class="desc">${clockDescription(r.clock, true)}</p>
    ${onlinePrivacy()}
    ${primary('join', 'Join game', 'Swords')}`,
  )
}

function receive(next: LiveView) {
  if (mode !== 'online') return
  const previous = room
  const changed =
    !previous ||
    next.rev !== previous.rev ||
    previous.phase !== next.phase ||
    next.side !== previous.side
  const replay = changed && next.side ? decodeReplay(next.hash) : null
  if (changed && next.side && !replay) throw new Error('Invalid game data.')
  sending = false
  sampledAt = performance.now()
  room = next
  if (!changed) {
    paintClocks()
    return
  }
  history.replaceState(null, '', '#room=' + next.id)
  if (next.phase === 'cancelled' && next.side) {
    switchToGame()
    notice('Invitation cancelled')
    return
  }
  const newRound = !!previous && previous.round !== next.round
  const joining =
    !previous?.side || newRound || (previous.phase === 'waiting' && next.phase === 'playing')
  const follow = joining || !reviewing() || (next.phase === 'finished' && previous?.phase !== 'finished')
  const n = current.moves.length
  const moved = !!replay && !joining && n !== replay.moves.length
  if (joining || next.phase !== 'playing' || (moved && replay?.moves.length !== n + 1))
    queued = undefined
  if (joining || moved) {
    endDrag()
    resetPick()
    current = session(
      next.variant,
      { opponent: 'local', human: next.side ?? other(next.host), level },
      replay?.moves,
      false,
      next.size,
      next.setup,
    )
    if (joining) rotated = current.human === 'b'
  }
  if (follow) at = current.moves.length
  if (!next.side) {
    render()
    showGuest(next)
    return
  }
  // Update the result dialog on a rematch offer without closing an open
  // share link, settings or other unrelated dialog.
  const updateResult = next.phase === 'finished' &&
    (previous?.phase !== 'finished' || dialog.querySelector('.finish'))
  if (joining || updateResult || (moved && dialog.querySelector('[data-promote]')))
    dialog.close()
  render()
  if (next.phase === 'waiting') {
    inviteDialog()
    return
  }
  if (newRound || (joining && previous)) {
    notice((newRound ? 'Rematch! ' : 'Game on! ') + 'You play ' + colors[next.side] + '.')
    if (prefs.sound) playSound('move')
  }
  let wait = 0
  if (moved && follow && at === n + 1) {
    const p = current.positions[n]
    const move = current.moves[n]
    wait = presentMove(p, position(), move, squareEl, prefs, draggedMove && p.turn === next.side)
    tell(colors[p.turn] + ' played ' + current.labels[n] + '. ' + status())
    if (!finished() && inCheck(position())) notice(colors[position().turn] + ' is in check')
    else if (captureSquare(p, move) !== move.to) notice('En passant')
  }
  draggedMove = false
  if (moved && follow) consumeQueue()
  if (next.phase === 'finished') {
    if (next.rematch === next.side) {
      notice('Rematch requested')
      return
    }
    clearTimeout(resultTimer)
    resultTimer = window.setTimeout(() => {
      if (mode === 'online' && room?.rev === next.rev && !dialog.open && !reviewing()) finishDialog()
    }, wait)
  } else if (next.drawOffer && next.drawOffer !== previous?.drawOffer) {
    if (next.drawOffer === next.side) notice('Draw offered')
    else tell('Your friend offered a draw.')
  } else if (previous?.drawOffer === next.side && !next.drawOffer) notice('Draw declined')
}

async function connect(id?: string) {
  const opts = {
    variant,
    setup: pickedSize === 8 ? layout : ('standard' as const),
    size: pickedSize,
    color: pickedColor,
    clock: selectedClock(),
  }
  disconnect()
  if (id) history.replaceState(null, '', '#room=' + id)
  const client = new Online(receive, (state) => {
    connection = state
    if (state !== 'online') {
      queued = undefined
      resetPick()
      endDrag()
    }
    if (state === 'expired' && !room && dialog.open && dialog.querySelector('[data-act=retryRoom]')) {
      openDialog(
        'Invitation expired',
        '<p>This link is no longer active.</p>' + primary('play', 'Back to game', 'Swords'),
      )
    } else if (state === 'expired' && room) {
      promotion = []
      sending = false
      render()
      openDialog(
        room.phase === 'waiting' ? 'Invitation expired' : 'Game expired',
        '<p>This link is no longer active.</p>' + primary('leaveRoom', 'Back to game', 'Swords'),
      )
    }
    if (mode === 'online') {
      paintLiveStrip()
      if (room?.side && !sending) {
        paintBoard()
        paintPanel('#hero', hero())
      }
    }
  })
  online = client
  go(session(variant, { opponent: 'local', human: 'w', level }, [], false, pickedSize), 'online')
  openDialog(
    id ? 'Opening game…' : 'Creating game…',
    '<p class="listening"><i></i>Connecting to the game server</p>',
  )
  try {
    if (id) await client.open(id)
    else await client.create(opts)
  } catch (e) {
    if (client !== online) return
    const gone = e instanceof RoomError && [403, 404, 410].includes(e.status)
    openDialog(
      'Can’t open game',
      '<p id="connection-error"></p>' +
        (gone
          ? primary('play', 'Back to game', 'ArrowLeft')
          : primary(id ? 'retryRoom' : 'createInvite', 'Try again', 'RotateCcw')),
    )
    el('#connection-error').textContent = e instanceof RoomError ? e.message : 'Check your connection.'
  }
}
async function submit(action: Action | { type: 'join' }) {
  if (sending || !room || !online) return
  const client = online
  sending = true
  if (action.type === 'join') {
    const button = dialog.querySelector<HTMLButtonElement>('[data-act="join"]')
    if (button) {
      button.disabled = true
      button.textContent = 'Joining…'
    }
  } else dialog.close()
  try {
    if (action.type === 'join') await client.join()
    else await client.act(room.rev, action)
  } catch (e) {
    if (online !== client) return
    draggedMove = false
    sending = false
    queued = undefined
    resetPick()
    render()
    if (room && !room.side && connection !== 'expired') showGuest(room)
    dialogError(e instanceof RoomError ? e.message : 'Could not send that action.')
  } finally {
    if (online === client) sending = false
  }
}

function onlineAction(action: string) {
  if (
    mode === 'online' &&
    connection === 'expired' &&
    room &&
    ['online', 'invite', 'roomInfo', 'cancelInvite', 'join', 'draw', 'resign', 'rematch'].includes(
      action,
    )
  ) {
    switchToGame()
    notice('This game expired. Choose Online to start a new one.')
    return true
  }
  if (action === 'online' || action === 'onlineFromNew') {
    if (mode === 'online' && room?.side) {
      if (room.phase === 'waiting') inviteDialog()
      else onlineAction('roomInfo')
      return true
    }
    inviteSetup = true
    if (action === 'online') {
      variant = position().variant
      pickedSize = position().size
      layout = typeof position().setup === 'number' ? '960' : 'standard'
    }
    pickedColor = 'random'
    newDialog()
    return true
  }
  if (action === 'resume') {
    const id = lastRoom()
    if (id) void connect(id)
    return true
  }
  if (action === 'createInvite') {
    void connect()
    return true
  }
  if (action === 'retryRoom') {
    void connect(location.hash.slice(6))
    return true
  }
  if (mode !== 'online' || !room) return false
  switch (action) {
    case 'join':
      void submit({ type: 'join' })
      break
    case 'invite':
      inviteDialog()
      break
    case 'cancelInvite':
      void submit({ type: 'cancel' })
      break
    case 'nativeShare':
      void navigator
        .share({
          title: 'Rankshift Chess',
          text: 'Join my game of Rankshift Chess',
          url: shareLink(location, '#room=' + room.id),
        })
        .catch((e) => {
          if (e.name !== 'AbortError') dialogError('Use Copy link to send your invitation.')
        })
      break
    case 'roomInfo':
      openDialog(
        'Online game',
        `<p>Round ${room.round} · ${rulesName(room.variant, room.size)}</p>
         ${roomDetails(room, room.side!)}
         <p class="desc">${leavingRoom(room)}</p>
         <input readonly data-invite id="link" aria-label="Game link">
         <div class="choice room-menu">${textBtn('copy', 'Copy link', 'Copy')}${textBtn('leaveRoom', 'Exit game', 'LogOut')}</div>`,
      )
      ;(el('#link') as HTMLInputElement).value = shareLink(location, '#room=' + room.id)
      break
    case 'play':
    case 'puzzle':
      if (!room.side || (!playingOnline() && room.phase !== 'waiting')) return false
      openDialog(
        'Leave the board?',
        `<p>${leavingRoom(room)}</p>
        <div class="choice">${textBtn('close', 'Stay', 'Swords')}${textBtn(action === 'play' ? 'leaveRoom' : 'leavePuzzles', 'Leave', 'LogOut')}</div>`,
      )
      break
    case 'leavePuzzles':
      puzzleAt(daily())
      break
    case 'leaveRoom':
      switchToGame()
      break
    case 'draw':
      openDialog(
        'Offer a draw?',
        `<p>Your friend can accept, decline or keep playing.</p>${primary('offerDraw', 'Offer draw', 'Handshake')}`,
      )
      break
    case 'offerDraw':
      if (!room.drawOffer) void submit({ type: 'draw' })
      else close()
      break
    case 'acceptDraw':
      if (room.drawOffer && room.drawOffer !== room.side) void submit({ type: 'draw' })
      break
    case 'declineDraw':
      void submit({ type: 'decline' })
      break
    case 'resign':
      openDialog(
        'Resign game?',
        `<p>${colors[other(room.side!)]} will win this game.</p><div class="choice"><button data-act="close">Keep playing</button><button data-act="confirm" class="danger">Resign</button></div>`,
      )
      break
    case 'confirm':
      void submit({ type: 'resign' })
      break
    case 'rematch':
      void submit({ type: 'rematch' })
      break
    default:
      return false
  }
  return true
}

function run(action: string) {
  if (multiplayer && onlineAction(action)) return
  switch (action) {
    case 'cancelQueue':
      cancelQueue()
      break
    case 'audio':
      changeSound()
      break
    case 'play':
      switchToGame()
      break
    case 'puzzle':
      if (mode !== 'puzzle') puzzleAt(daily())
      break
    case 'nextPuzzle':
      puzzleAt((puzzle + 1) % puzzles.length)
      break
    case 'restartPuzzle':
      puzzleAt(puzzle)
      break
    case 'hint': {
      const solution = findMove(position(), puzzles[puzzle].solution)
      if (hint !== -1) {
        revealed = true
        commit(solution)
        break
      }
      hint = solution.from
      paintBoard()
      paintPanel('#hero', hero())
      notice(
        'Look at the ' +
          pieceName[position().board[hint]!.toUpperCase()] +
          ' on ' +
          square(hint, position().size) +
          '.',
      )
      break
    }
    case 'new':
      inviteSetup = false
      variant = position().variant
      pickedSize = position().size
      layout = typeof position().setup === 'number' ? '960' : 'standard'
      opponent = current.opponent
      pickedColor = current.human
      level = current.level
      newDialog()
      break
    case 'start':
      newGame(
        session(
          variant,
          {
            opponent,
            human:
              opponent === 'local'
                ? 'w'
                : pickedColor === 'random'
                  ? Math.random() < 0.5
                    ? 'w'
                    : 'b'
                  : pickedColor,
            level,
          },
          [],
          false,
          pickedSize,
          pickedSize === 8 && layout === '960' ? randomSetup() : 'standard',
        ),
      )
      break
    case 'rematch':
      newGame(
        session(
          position().variant,
          { ...current, human: other(current.human) },
          [],
          false,
          position().size,
          typeof position().setup === 'number'
            ? randomSetup(position().setup as number)
            : position().setup,
        ),
      )
      break
    case 'resign':
      openDialog(
        'Resign game?',
        `<p>${colors[other(position().turn)]} will win this game.</p><div class="choice"><button data-act="close">Keep playing</button><button data-act="confirm" class="danger">Resign</button></div>`,
      )
      break
    case 'confirm':
      current.resigned = position().turn
      persistGame(current)
      resetPick()
      render()
      finishDialog()
      break
    case 'help':
      help()
      break
    case 'level':
      levelDialog()
      break
    case 'install':
      if (pagesEdition)
        void installApp(() => {
          openDialog(
            'Install Rankshift Chess',
            `
        <h3>iPhone or iPad</h3>
        <p>Open the game in Safari, tap Share, then Add to Home Screen. If offered, turn on Open as Web App and tap Add.</p>
        <h3>Android</h3><p>Open Chrome’s menu and choose Install app or Add to Home screen.</p>
        <h3>Computer</h3><p>Look for the install button in Chrome or Edge’s address bar. In Safari on Mac choose File, then Add to Dock.</p>
        ${primary('settings', 'Back to settings', 'Settings')}`,
          )
        })
      break
    case 'privacy':
      showPrivacy()
      break
    case 'settings':
      options()
      break
    case 'close':
      close()
      break
    case 'jumps':
      toggleJumps()
      break
    case 'first':
      jumpTo(0)
      break
    case 'prev':
      jumpTo(at - 1)
      break
    case 'next':
      jumpTo(at + 1)
      break
    case 'last':
      jumpTo(current.moves.length)
      break
    case 'undo':
      undo()
      break
    case 'flip': {
      // Orientation affects only the board and players. Avoid recentering
      // history or replacing the focused Flip control on every rotation.
      const levelFocused = (document.activeElement as HTMLElement)?.dataset.act === 'level'
      endDrag()
      rotated = !rotated
      paintPlayfield()
      if (levelFocused) el('[data-act="level"]')?.focus({ preventScroll: true })
      break
    }
    case 'share':
      share()
      break
    case 'watch':
      if (mode !== 'replay' || !current.moves.length) break
      if (replayTimer) pauseReplay()
      else jumpTo(reviewing() ? at : 0, true)
      break
    case 'copy':
      void copy()
      break
    case 'rail':
      prefs.compact = !prefs.compact
      saved('Settings', store('view', prefs))
      updateRail()
      break
    case 'replayMenu':
    case 'import':
      importDialog()
      break
    case 'loadReplay': {
      const value = (el('#openReplay') as HTMLInputElement).value
      openReplay(replayFragment(value) ?? '', true)
      break
    }
    case 'continue':
      if (
        !sameLocalSave() ||
        (savedGame.moves.length && !savedGame.resigned && !resultFor(savedGame.positions.at(-1)!))
      ) {
        openDialog(
          'Continue locally?',
          `<p>Both sides will play on this device. ${sameLocalSave() ? 'This will replace your current game.' : 'Another tab changed your save. This game will stay in this tab only.'}</p>${primary('confirmContinue', 'Continue locally', 'Play')}`,
        )
        break
      }
      run('confirmContinue')
      break
    case 'confirmContinue':
      newGame(
        session(
          position().variant,
          { ...current, opponent: 'local' },
          current.moves.slice(0, at),
          position().legacy,
          position().size,
          position().setup,
        ),
      )
      break
  }
}
document.addEventListener('click', (event) => {
  const button = (event.target as Element).closest<HTMLButtonElement>('button')
  if (!button || button.disabled) return
  const { act, option, val, pref, index, promote, puzzle: problem } = button.dataset
  if (act) run(act)
  if (index !== undefined) jumpTo(Number(index))
  if (problem !== undefined) puzzleAt(Number(problem))
  if (promote !== undefined) {
    close()
    chooseMoveOnBoard(promotion[Number(promote)])
  }
  if (option && val) {
    if (option === 'clock' && (isClock(val) || val === 'custom')) pickedClock = val
    if (option === 'layout') layout = val === '960' ? '960' : 'standard'
    if (option === 'size') pickedSize = boardSizes.find((size) => String(size) === val) ?? pickedSize
    if (option === 'opponent') opponent = val as 'local' | 'bot'
    if (option === 'difficulty') level = val as Level
    if (option === 'color') pickedColor = val as typeof pickedColor
    if (option === 'theme' && isTheme(val)) {
      prefs.theme = val
      saved('Settings', store('view', prefs))
      render()
      options()
    } else if (option === 'liveLevel') {
      stopBot()
      current.level = val as Level
      persistGame(current)
      close()
      render()
    } else {
      newDialog()
      if (option === 'clock' && val === 'custom')
        el('#time-description').scrollIntoView({ block: 'nearest' })
    }
  }
  if (pref === 'sound') {
    changeSound()
    button.setAttribute('aria-checked', String(prefs.sound))
  }
  if (pref === 'coords' || pref === 'motion' || pref === 'hints') {
    prefs[pref] = !prefs[pref]
    saved('Settings', store('view', prefs))
    button.setAttribute('aria-checked', String(prefs[pref]))
    paintBoard()
  }
})
document.addEventListener('keydown', (e) => {
  if (dialog.open && e.key === 'Enter' && (e.target as HTMLElement)?.id === 'openReplay') {
    e.preventDefault()
    run('loadReplay')
    return
  }
  if (dialog.open || document.querySelector('#privacy[open]') || e.ctrlKey || e.metaKey || e.altKey) return
  if (e.key === 'Escape') {
    clearMarks()
    if (queued) return cancelQueue()
    resetPick()
    paintBoard()
    paintPanel('#hero', hero())
  }
  if (e.key.toLowerCase() === 'j') toggleJumps()
  if (e.key.toLowerCase() === 'f') run('flip')
  if (board.contains(e.target as Element) || mode === 'puzzle' || !current.moves.length) return
  const historyKeys: Record<string, number> = {
    ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: current.moves.length,
  }
  if (Object.hasOwn(historyKeys, e.key)) {
    e.preventDefault()
    jumpTo(historyKeys[e.key])
  }
})
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pauseReplay()
})
function route() {
  const match = /^#room=([a-f0-9]{32})$/.exec(location.hash)
  if (match && multiplayer) {
    void connect(match[1])
    return
  }
  if (location.hash) openReplay(location.hash)
  else switchToGame()
}
window.addEventListener('hashchange', route)
if (multiplayer) document.addEventListener('visibilitychange', paintClocks)
render()
if (location.hash) route()
