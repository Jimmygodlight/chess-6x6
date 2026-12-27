// Replay from initial('once', false, 6, 'old') to preserve the original
// non-capturing jump rules and the unique mating move in each puzzle.
export const puzzles: { line: string; solution: string }[] = [
  {
    line: 'a2a3 d5d4 b2b3 c5c4 c2c3 d6c5 b3c4 b5b4 b1e4 b4c3 f2f3 f5e4 a1b1 f6f4 c1c3 c6d6',
    solution: 'c3b5',
  },
  {
    line: 'f2f3 d5d4 e1f2 d6d5 f2e4 f5e4 b2b3 c5c4 e2e3 f6f3 c1b2 c4c3 e3d4 f3d3 f1f6 d3d2 d1c1 b6d4 f6e6',
    solution: 'd2f1',
  },
  {
    line: 'e1f3 e5e4 d2d3 f5f4 f3e4 d6e5 b2b3 b5b4 d3d4 e5e4',
    solution: 'c2c3',
  },
  {
    line: 'a2a3 d5d4 a1a2 c6e4 e2e3 c5c4 e3d4 e4d5 d2d3 b6d4 d3c4',
    solution: 'd4f3',
  },
  {
    line: 'c2c3 a5a4 c1c2 f5f4 c2d3 b5b4 d3f5 c5c4 f5f6 d5d4 e2e3 c6f3 d1c1 a4a3 c1c2 d4c3 d2d3 c4d3 c2c1',
    solution: 'a3b2',
  },
  {
    line: 'c2c3 c6b4 c3b4 a5b4 c1c2 d6c6 c2e4 d5e4 d2d3 e4d3 f2f3 d3d2 b1d3 b6a5 d1c2 c5c4 e1f2 c6d6 f2d4 e6d5 d4e5 d6c5 c2b1 a6c6',
    solution: 'd3f2',
  },
  {
    line: 'b2b3 a5a4 c2c3 a6a5 b1f5 c5c4 a1b1 f6f5 b3b4 b6f2 e1f2 f5f2 c1a3 f2f3 b4a5 b5b4 b1b4 f3e3 d2d3 c6b5',
    solution: 'b4a6',
  },
]
