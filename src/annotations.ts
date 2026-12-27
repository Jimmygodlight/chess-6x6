import './annotations.css'

/** Per-render annotations only. Replacing the squares also discards the SVG. */
export function setupAnnotations(board: HTMLElement): () => void {
  const doc = board.ownerDocument
  const ns = 'http://www.w3.org/2000/svg'
  board.classList.add('annotation-board')

  type Gesture = {
    id: number
    cells: Element[]
    size: number
    from: number
    to: number
    layer: SVGSVGElement
    preview?: SVGElement
    erase?: SVGElement
  }
  let gesture: Gesture | undefined

  // Work in displayed square units. The DOM order already accounts for flipping.
  function shape(from: number, to: number, size: number): SVGElement {
    const x = (from % size) + 0.5
    const y = Math.floor(from / size) + 0.5
    if (from === to) {
      const ring = doc.createElementNS(ns, 'circle')
      ring.setAttribute('cx', String(x))
      ring.setAttribute('cy', String(y))
      ring.setAttribute('r', '0.402')
      return ring
    }
    const dx = (to % size) - (from % size)
    const dy = Math.floor(to / size) - Math.floor(from / size)
    const length = Math.hypot(dx, dy)
    const neck = length - 0.34
    const arrow = doc.createElementNS(ns, 'path')
    arrow.setAttribute('transform', `translate(${x} ${y}) rotate(${(Math.atan2(dy, dx) * 180) / Math.PI})`)
    // One silhouette keeps the translucent shaft and head free of seams.
    arrow.setAttribute(
      'd',
      `M0 -.067 H${neck} V-.218 L${length} 0 L${neck} .218 V.067 H0 A.067 .067 0 0 1 0 -.067 Z`,
    )
    return arrow
  }

  function preview(g: Gesture, to: number) {
    if (g.to === to) return
    g.to = to
    g.preview?.remove()
    g.preview = undefined
    g.erase?.removeAttribute('visibility')
    g.erase = undefined
    if (to < 0) return
    const key = g.from + '-' + to
    const previous = g.layer.querySelector<SVGElement>(`[data-mark="${key}"]`)
    if (previous) {
      previous.setAttribute('visibility', 'hidden')
      g.erase = previous
    } else {
      g.preview = shape(g.from, to, g.size)
      g.preview.dataset.mark = key
      g.layer.append(g.preview)
    }
  }

  function finish(commit = false) {
    const g = gesture
    if (!g) return
    gesture = undefined
    if (commit) g.erase?.remove()
    else preview(g, -1)
    if (!g.layer.childElementCount) g.layer.remove()
    if (board.hasPointerCapture(g.id)) board.releasePointerCapture(g.id)
  }

  function clear() {
    finish()
    board.querySelector(':scope > .board-annotations')?.remove()
  }

  board.addEventListener('contextmenu', (event) => {
    if (event.button === 2 && (!event.pointerType || event.pointerType === 'mouse')) event.preventDefault()
  })
  board.addEventListener('pointerdown', (event) => {
    if (event.pointerType !== 'mouse') return
    if (event.button === 0) return clear()
    if (event.button !== 2) return
    const cells = Array.from(board.children).filter((cell) => cell.matches('.sq[data-sq]'))
    const size = Math.sqrt(cells.length)
    const from = cells.findIndex((cell) => cell.contains(event.target as Node))
    if (from < 0 || !Number.isInteger(size)) return
    event.preventDefault()
    finish()
    let layer = board.querySelector<SVGSVGElement>(':scope > .board-annotations')
    if (!layer) {
      layer = doc.createElementNS(ns, 'svg')
      layer.classList.add('board-annotations')
      layer.setAttribute('viewBox', `0 0 ${size} ${size}`)
      layer.setAttribute('aria-hidden', 'true')
      layer.setAttribute('focusable', 'false')
      board.append(layer)
    }
    board.setPointerCapture(event.pointerId)
    gesture = { id: event.pointerId, cells, size, from, to: -1, layer }
    preview(gesture, from)
  })

  function track(event: PointerEvent) {
    const g = gesture
    if (!g || event.pointerType !== 'mouse' || event.pointerId !== g.id) return
    if (g.layer.parentElement !== board) return finish()
    const target = doc.elementFromPoint(event.clientX, event.clientY)?.closest('.sq[data-sq]')
    preview(g, target ? g.cells.indexOf(target) : -1)
    if (event.type === 'pointerup') finish(event.button === 2)
  }
  board.addEventListener('pointermove', track)
  board.addEventListener('pointerup', track)
  for (const type of ['pointercancel', 'lostpointercapture'] as const) {
    board.addEventListener(type, (event) => {
      if (gesture?.id === event.pointerId) finish()
    })
  }
  return clear
}
