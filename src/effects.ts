import {
  capturedPiece,
  castleSquares,
  captureSquare,
  inCheck,
  outcome,
  type Move,
  type Position,
} from './engine.ts'
import { pieceArt } from './pieces.ts'
import { playSound } from './sound.ts'

type Square = (i: number) => HTMLElement
type Preferences = { motion: boolean; sound: boolean }

export function motionAllowed(prefs: Preferences) {
  return (
    prefs.motion &&
    typeof Element.prototype.animate === 'function' &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

// A finished animation with forwards fill still transforms a reused king SVG.
// Keep that pose only while its mating position is on the board.
let matePose: { position: Position; animation: Animation } | undefined

export function syncMatePose(position: Position, prefs: Preferences, board: HTMLElement) {
  if (!matePose) return
  if (matePose.position !== position || !motionAllowed(prefs)) {
    matePose.animation.cancel()
    matePose = undefined
    return
  }
  // Flipping the board or changing coordinates can replace the SVG mid-fall.
  const effect = matePose.animation.effect as KeyframeEffect
  if (!effect.target?.isConnected) effect.target = board.querySelector('.sq.check > .man')
}

// Temporary animation elements live inside a square. Rendering a different
// position immediately discards them, including during rapid replay scrubbing.
function effect(
  parent: HTMLElement,
  cls: string,
  frames: Keyframe[],
  duration: number,
  delay: number,
  html = '',
) {
  const element = document.createElement('span')
  element.className = 'effect ' + cls
  element.setAttribute('aria-hidden', 'true')
  element.innerHTML = html
  parent.append(element)
  element.animate(frames, {
    duration,
    delay,
    easing: 'cubic-bezier(.2,.7,.3,1)',
    fill: 'both',
  }).onfinish = () => element.remove()
  return element
}

function burst(cell: HTMLElement, delay: number, win = false) {
  const n = win ? 20 : 8
  const width = cell.clientWidth
  const colors = win ? ['#fcffcf', '#c3fa71', '#b99aff', '#ffda76'] : ['#fcffdf', '#ede7ff', '#c0f46d']
  effect(
    cell,
    'shock',
    [
      { transform: 'scale(.25)', opacity: 0.9 },
      { transform: 'scale(1.65)', opacity: 0 },
    ],
    win ? 610 : 360,
    delay,
  )
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n
    const ray = width * (win ? 1.02 + (i % 4) * 0.27 : 0.5 + (i % 3) * 0.11)
    const x = ray * Math.cos(a),
      y = ray * Math.sin(a)
    const spark = effect(
      cell,
      win ? 'spark star' : 'spark',
      [
        { transform: 'translate(-50%, -50%) scale(.4)', opacity: 0 },
        {
          transform:
            'translate(calc(-50% + ' +
            x * 0.65 +
            'px),calc(-50% + ' +
            y * 0.65 +
            'px)) rotate(' +
            i * 72 +
            'deg) scale(1)',
          opacity: 1,
          offset: 0.32,
        },
        {
          transform:
            'translate(calc(-50% + ' +
            x +
            'px),calc(-50% + ' +
            (y + width * 0.12) +
            'px)) rotate(' +
            i * 112 +
            'deg) scale(.15)',
          opacity: 0,
        },
      ],
      (win ? 630 : 300) + (i % 4) * 27,
      delay + (i % 3) * 12,
    )
    spark.style.background = colors[i % colors.length]
  }
}

/** Return how long the board should remain visible before a results dialog. */
export function presentMove(
  before: Position,
  after: Position,
  m: Move,
  sq: Square,
  prefs: Preferences,
  dragged = false,
) {
  const castle = m.castle ? castleSquares(before, m) : null
  const to = sq(castle?.kingTo ?? m.to),
    from = sq(m.from)
  const takenAt = captureSquare(before, m)
  const victim = capturedPiece(before, m)
  const checked = inCheck(after)
  const mate = checked && outcome(after) === 'mate'
  const moving = motionAllowed(prefs)
  const travel = !moving || dragged ? 0 : m.jump ? 325 : 195
  if (prefs.sound) {
    playSound(victim ? 'capture' : m.jump ? 'jump' : 'move', Math.max(0, travel - 14))
    if (mate) playSound('mate', travel + 95)
    else if (checked || m.promotion) playSound('check', travel + 100)
  }
  if (!moving) return 0
  if (castle && castle.rookFrom !== castle.rookTo) {
    const rook = sq(castle.rookTo)
    const dx = sq(castle.rookFrom).getBoundingClientRect().left - rook.getBoundingClientRect().left
    rook
      .querySelector('.man')
      ?.animate([{ transform: 'translateX(' + dx + 'px)' }, { transform: 'none' }], {
        duration: 220,
        easing: 'ease-out',
      })
  }
  const piece = to.querySelector<SVGElement>('.man')!
  const a = from.getBoundingClientRect(),
    b = to.getBoundingClientRect()
  const dx = a.left - b.left,
    dy = a.top - b.top
  const height = Math.min(a.width * 0.52, 54)
  const arc = m.jump ? height : height * 0.13
  const duration = travel + 105
  const frames: Keyframe[] = dragged
    ? []
    : [
        { transform: 'translate(' + dx + 'px,' + dy + 'px)', offset: 0, easing: 'ease-out' },
        {
          transform:
            'translate(' +
            dx * 0.47 +
            'px,' +
            (dy * 0.47 - arc) +
            'px) scale(' +
            (m.jump ? 1.2 : 1.045) +
            ') rotate(' +
            (m.jump ? Math.sign(dx) * 9 : 0) +
            'deg)',
          offset: (travel * 0.46) / duration,
          easing: 'ease-in',
        },
      ]
  frames.push(
    { transform: 'scale(1.06,.94)', offset: travel / duration },
    { transform: 'scale(1)', offset: 1 },
  )
  to.classList.add('flying')
  const flying = piece.animate(frames, { duration, easing: 'linear' })
  flying.onfinish = () => to.classList.remove('flying')
  if (victim) {
    const cell = sq(takenAt)
    // This is a separate square for en passant.
    effect(
      cell,
      'victim',
      [
        { opacity: 1, transform: 'scale(1)' },
        { opacity: 0.75, transform: 'translateY(-10%) rotate(-12deg) scale(.82)', offset: 0.42 },
        { opacity: 0, transform: 'translateY(-25%) rotate(-25deg) scale(.28)' },
      ],
      220,
      Math.max(0, travel - 55),
      pieceArt(victim),
    )
    burst(cell, Math.max(0, travel - 16))
  } else if (m.jump || m.promotion) {
    burst(to, travel)
  }
  if (checked) {
    const king = sq(after.board.indexOf(after.turn === 'w' ? 'K' : 'k'))
    const royal = king.querySelector<SVGElement>('.man')!
    king.classList.add('threatened')
    const tilt = after.turn === 'w' ? 1 : -1
    const motion = mate
      ? [
          { transform: 'rotate(0deg)' },
          { transform: 'translateY(-7%) rotate(' + -9 * tilt + 'deg)', offset: 0.23 },
          { transform: 'translateY(4%) scale(.94) rotate(' + 62 * tilt + 'deg)', offset: 0.67 },
          { transform: 'translateY(-1%) scale(.94) rotate(' + 49 * tilt + 'deg)', offset: 0.83 },
          { transform: 'translateY(2%) scale(.94) rotate(' + 57 * tilt + 'deg)' },
        ]
      : [
          { transform: 'translateX(0)' },
          { transform: 'translateX(-5%)' },
          { transform: 'translateX(5%)' },
          { transform: 'translateX(0)' },
        ]
    const animation = royal.animate(motion, {
      delay: travel + 32,
      duration: mate ? 500 : 205,
      fill: mate ? 'forwards' : 'none',
      easing: 'ease-in-out',
    })
    if (mate) matePose = { position: after, animation }
    effect(
      king,
      'alarm',
      [
        { opacity: 0.95, transform: 'scale(.7)' },
        { opacity: 0, transform: 'scale(1.58)' },
      ],
      530,
      travel,
    )
    if (mate) burst(to, travel + 120, true)
  }
  return travel + (mate ? 965 : 300)
}
