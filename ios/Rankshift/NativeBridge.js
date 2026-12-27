// This script lives in WebKit's isolated client world. Only the bundled
// document is loaded, and no page scripts have access to the native handler.
;(() => {
  const dialog = document.getElementById('dialog')
  const announce = document.getElementById('announce')
  const port = window.webkit.messageHandlers.rankshift
  const post = (type, code = '') => port.postMessage({ type, code })
  function settings() {
    const open = dialog.querySelector('button[data-act="import"]')
    if (!open || dialog.querySelector('[data-library]')) return
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'import'
    button.dataset.library = ''
    button.textContent = 'Replay library & haptics'
    button.addEventListener('click', () => {
      dialog.close()
      post('library')
    })
    open.after(button)
  }
  new MutationObserver(() => {
    if (!dialog.open) return
    const replay = dialog.querySelector('input#link[readonly]')
    if (replay && replay.value.startsWith('#') && !replay.hasAttribute('data-invite')) {
      // The game has already encoded its moves. Leave any other dialogs alone.
      dialog.close()
      post('share', replay.value)
    } else {
      settings()
    }
  }).observe(dialog, { childList: true, subtree: true })

  new MutationObserver(() => {
    if (/^(White|Black) played /.test(announce.textContent)) post('move')
  }).observe(announce, { childList: true })

  // Input is supplied by callAsyncJavaScript as a value. Use the same import
  // path as Settings, including its legal-move checks and invalid-code message.
  window.openRankshiftReplay = (code) => {
    document.querySelector('button[data-act="settings"]').click()
    dialog.querySelector('button[data-act="import"]').click()
    dialog.querySelector('#openReplay').value = code
    dialog.querySelector('button[data-act="loadReplay"]').click()
  }
})()
