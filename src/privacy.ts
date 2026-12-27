// The in-game dialog and the script-free web page use the same plain-text policy.
// Only second-level headings and paragraphs get markup. Never interpolate raw HTML.
export function privacyContent(markdown: string): string {
  const [title, ...blocks] = markdown.trim().split(/\r?\n\s*\r?\n/)
  if (title !== '# Rankshift Chess privacy policy' || blocks.length === 0)
    throw new Error('Missing privacy policy')
  return blocks.map((block) => {
    const heading = block.startsWith('## ')
    const tag = heading ? 'h2' : 'p'
    const text = (heading ? block.slice(3) : block)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
    return `<${tag}>${text}</${tag}>`
  }).join('\n')
}
