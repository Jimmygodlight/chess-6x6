import { chooseMove, type Level } from './bot.ts'
import type { Position } from './engine.ts'

self.onmessage = ({ data }: MessageEvent<{ position: Position; level: Level }>) => {
  self.postMessage(chooseMove(data.position, data.level))
}
