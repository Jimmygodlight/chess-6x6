import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { privacyContent } from '../src/privacy.ts'

test('the embedded privacy notice describes what stays local, server use, expiry and user choices', () => {
  const policy = privacyContent(readFileSync(new URL('../PRIVACY.md', import.meta.url), 'utf8'))
  for (const term of [
    'no player accounts', 'iPhone and iPad app', 'random private key', 'room-specific hash',
    'IP address', 'Room access expires seven days', 'Physical deletion can take longer',
    'clear this site', 'Privacy questions and requests',
  ]) assert.ok(policy.includes(term), 'Missing privacy notice detail: ' + term)
})

test('the plain text policy cannot turn markup into active HTML', () => {
  const doc = '# Rankshift Chess privacy policy\r\n\r\n## <img src=x> & terms\r\n\r\n<script>bad()</script>'
  assert.equal(
    privacyContent(doc),
    '<h2>&lt;img src=x&gt; &amp; terms</h2>\n<p>&lt;script&gt;bad()&lt;/script&gt;</p>',
  )
  assert.throws(() => privacyContent(''), /Missing privacy policy/)
  assert.throws(() => privacyContent('# Rankshift Chess privacy policy'), /Missing privacy policy/)
})
