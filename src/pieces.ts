import type { Piece } from './engine.ts'

// All silhouettes use a 100-unit square and share the same bevel and base.
const plinth = `
  <path d="M23 77Q22 71 28 69H72Q78 71 77 77L82 81V88Q82 90 79 90H21Q18 90 18 88V81Z"/>
  <path class="shade" d="M20 84H73V79L70 77L71 71Q76 71 75 77L80 82V88H20Z"/>
  <path class="ridge" d="M24 78H76"/>
  <path class="glint" d="M30 73H47"/>
`
const collar = `<rect x="30" y="46" width="40" height="8" rx="4"/>
<path class="shade" d="M35 52H65Q68 52 68 48L60 48L57 50H33Z"/>`
const stem = `
  <path d="M36 51Q36 62 27 69H73Q64 62 64 51Z"/>
  <path class="shade" d="M53 67Q59 63 58 53L62 54Q63 63 68 67Z"/>
  <path class="glint" d="M41 57L38 64"/>
`
const pawn = `
  <path d="M37 46A16 16 0 1 1 63 46Q57 51 60 56C61 63 68 70 73 75L75 79Q79 80 79 84V89H21V84Q21 81 25 79L27 75C33 69 39 62 40 56Q43 50 37 46Z"/>
  <path class="shade" d="M53 20C66 35 49 49 41 46Q51 54 48 64L41 77H72C63 66 55 60 58 50Q60 46 63 41Q68 28 53 20Z"/>
  <path class="shade" d="M23 84H68V80H74Q78 81 77 87H23Z"/>
  <path class="ridge" d="M26 79H74M38 51H62" />
  <path class="glint" d="M40 31Q42 26 47 25M44 60Q43 64 39 69"/>
`
const rook = `
  <path d="M33 36L31 63L26 70H74L69 63L67 36Z"/>
  <path class="shade" d="M35 43H57V59L51 68H70L67 63L65 37H35Z"/>
  <path class="glint" d="M40 47L39 58"/>
  <path d="M20 15H33V25H43V15H57V25H67V15H80V35L72 42H28L20 35Z"/>
  <path class="shade" d="M22 33H71V17H78V34L71 40H29Z"/>
  <path class="ridge" d="M22 34H78M32 63H68"/>
  ${plinth}`
const bishop = `
  ${stem}
  <circle cx="50" cy="14" r="6.2"/>
  <path d="M42 50C17 42 34 25 50 17C67 29 81 42 58 50Z"/>
  <path class="shade" d="M51 20C56 30 63 41 40 46L58 48C78 40 62 29 51 20Z"/>
  <path class="glint" d="M39 32L44 27"/>
  <path class="ridge bishop-cut" d="M61 25L49 38"/>
  ${collar}
  ${plinth}`
const queen = `
  ${stem}
  <path d="M18 26L34 36L32 18L45 33L50 13L55 33L68 18L66 36L82 26L68 50H32Z"/>
  <path class="shade" d="M29 41L60 40L66 34L64 40L78 31L66 48H32Z"/>
  <path class="glint" d="M39 40H49"/>
  <circle cx="17" cy="25" r="5.3"/><circle cx="32" cy="17" r="5.3"/>
  <circle cx="50" cy="12" r="5.4"/><circle cx="68" cy="17" r="5.3"/><circle cx="83" cy="25" r="5.3"/>
  ${collar}${plinth}`
const king = `
  ${stem}
  <path d="M50 8V25M42 15H58" fill="none" stroke-width="10" stroke-linecap="round"/>
  <path d="M50 8V25M42 15H58" fill="none" stroke="var(--face)" stroke-width="3.3" stroke-linecap="round"/>
  <path d="M33 51L22 39C15 25 33 20 42 29Q49 34 50 42Q52 33 59 29C73 20 84 31 78 39L67 51Z"/>
  <path class="shade" d="M33 48L23 37Q36 45 63 39Q75 37 74 28C82 34 74 40 66 48Z"/>
  <path d="M50 45Q35 30 50 22Q65 30 50 45Z"/>
  <path class="glint" d="M27 33Q29 29 34 31"/>
  ${collar}${plinth}`

const knight = `
  <path d="M28 69Q29 58 44 49Q52 43 51 35L41 44L32 46L25 53L15 47L17 38L32 21L31 9L43 16L52 10L54 16C74 21 79 45 76 69Z"/>
  <path class="shade" d="M37 67C42 56 63 51 55 28Q72 34 71 67Z"/>
  <path class="ridge" d="M54 18Q71 30 68 50M35 28L38 27M22 43L23 42"/>
  <path class="glint" d="M34 35L28 40M43 59L49 54"/>
  ${plinth}`
const shapes: Record<string, string> = { N: knight, P: pawn, B: bishop, Q: queen, K: king, R: rook }
export const pieceDefs = `<svg width="0" height="0" aria-hidden="true" class="piece-definitions"><defs>
${Object.entries(shapes)
  .map(
    ([name, shape]) =>
      `<symbol id="piece-${name}" viewBox="0 0 100 100"><g stroke="var(--outline)" stroke-width="3.6" stroke-linejoin="round" fill="var(--face)">${shape}</g></symbol>`,
  )
  .join('')}
</defs></svg>`

export const pieceName: Record<string, string> = {
  N: 'knight',
  Q: 'queen',
  B: 'bishop',
  R: 'rook',
  K: 'king',
  P: 'pawn',
}
export function pieceArt(p: Piece) {
  return `<svg class="man ${p === p.toUpperCase() ? 'white' : 'black'}" viewBox="0 0 100 100" aria-hidden="true"><use href="#piece-${p.toUpperCase()}"/></svg>`
}
