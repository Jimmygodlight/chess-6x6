// Run only against a disposable loopback database. Keep private URLs out of
// the step log. Native sharing is intercepted inside the test browser.
export async function online({ page, origin, step, click, act, expect, square, newPage }) {
  expect.ok(['127.0.0.1', 'localhost'].includes(new URL(origin).hostname))
  const dialog = 'dialog[open]'
  const button = (name) => '[data-act="' + name + '"]'
  const press = (tab, name, area = dialog) => tab.locator(area + ' ' + button(name)).click()
  const wait = (tab, selector) => tab.locator(selector).first().waitFor({ state: 'visible' })
  const title = (tab, text) =>
    tab
      .locator(dialog + ' #title')
      .filter({ hasText: text })
      .waitFor()
  const game = (tab) => wait(tab, '#actions [data-act=roomInfo]')
  const play = (tab) => wait(tab, '#actions [data-act=new]')
  const option = async (group, value) => {
    const selector = '[data-option="' + group + '"][data-val="' + value + '"]'
    await click(selector)
    expect.equal(await page.locator(selector).getAttribute('aria-pressed'), 'true')
  }
  const link = async () => {
    const url = await page.locator(dialog + ' [data-invite]').inputValue()
    const parsed = new URL(url)
    expect.ok(parsed.origin === origin && parsed.pathname === '/' && !parsed.search)
    expect.ok(/^#room=[a-f0-9]{32}$/.test(parsed.hash))
    return url
  }
  const follow = async (tab, url) => {
    await tab.evaluate((hash) => {
      location.hash = hash
    }, new URL(url).hash)
  }
  const first = (tab) => tab.locator('#board [data-sq]').first().getAttribute('data-sq')
  const selected = (tab, n) => wait(tab, '.move.current[data-index="' + n + '"]')
  const tile = (tab, coord) => tab.locator('#board [aria-label^="' + coord + ' "]')
  const copy = async () => {
    await page.bringToFront()
    await press(page, 'copy')
    await page
      .locator(dialog + ' [data-act=copy]')
      .filter({ hasText: 'Link copied' })
      .waitFor()
    expect.ok(
      await page.evaluate(
        async () => (await navigator.clipboard.readText()) === document.querySelector('#link').value,
      ),
    )
  }
  const resume = async () => {
    await click('#actions [data-act=online]')
    await act('resume')
    await game(page)
  }
  const visitor = await newPage()
  const guest = await newPage()
  let invite

  await step(
    'Online setup',
    'New game → Play a friend online|Online board 6×6|Online board 7×7|Online board 8×8|Chess960|Online Standard',
    'The selected board and back rank survive the switch to invitation setup.',
    async () => {
      await page.bringToFront()
      await act('new')
      await option('size', '7')
      await act('onlineFromNew')
      await title(page, 'Play a friend')
      await wait(page, '[data-option=size][data-val="7"][aria-pressed=true]')
      for (const size of ['6', '7', '8']) await option('size', size)
      for (const mode of ['960', 'standard', '960']) await option('layout', mode)
      return 'All three sizes switched. Chess960 became available at eight files and stayed selected.'
    },
  )
  await step(
    'Online setup',
    'Online Knight Shift|Online Take My Pawn|Online plain rules|Untimed|1 min|3 min|3 + 2|5 min|5 + 3|10 min|15 + 10|Custom clock|Online White|Online Random|Online Black',
    'Each option becomes active and is reflected in the invitation.',
    async () => {
      for (const rule of ['once', 'plain', 'pawn']) {
        await page.selectOption('#variant', rule)
        expect.equal(await page.inputValue('#variant'), rule)
      }
      await wait(page, '[data-option=clock][data-val=none][aria-pressed=true]')
      for (const clock of ['1+0', '3+0', '3+2', '5+0', '5+3', '10+0', '15+10', 'custom'])
        await option('clock', clock)
      await page.selectOption('#clock-minutes', '60')
      await page.selectOption('#clock-increment', '30')
      expect.match(await page.innerText('#time-description'), /60 min each, plus 30 sec per move/)
      await option('clock', 'none')
      expect.equal(await page.locator('.time-custom').count(), 0)
      await option('clock', 'custom')
      expect.equal(await page.inputValue('#clock-minutes'), '60')
      expect.equal(await page.inputValue('#clock-increment'), '30')
      await option('clock', 'none')
      for (const side of ['w', 'random', 'b']) await option('color', side)
      await page.evaluate(() => {
        let calls = 0
        Object.defineProperty(navigator, 'share', {
          configurable: true,
          value: async (payload) => {
            if (++calls === 1) throw new Error('Simulated share unavailable')
            window.shareAccepted =
              payload.url === document.querySelector('#link').value &&
              payload.title === 'Rankshift Chess'
          },
        })
      })
      await act('createInvite')
      invite = await link()
      expect.match(await page.innerText('.room-details'), /Black[\s\S]+Chess960 #[0-9]+[\s\S]+Untimed/)
      return 'Three rules, all presets, custom clocks and three colours selected. The server returned Black, Chess960 and untimed play.'
    },
  )
  await step(
    'Waiting room',
    'Create game link|Select game link|Copy invitation|Native Share|Share error recovery',
    'Only the invite URL goes to the clipboard and the native share adapter.',
    async () => {
      await click('dialog[open] input[data-invite]')
      expect.ok(
        await page
          .locator('#link')
          .evaluate((el) => el.selectionEnd - el.selectionStart === el.value.length),
      )
      await copy()
      await act('nativeShare')
      await wait(page, 'dialog [role=alert]')
      await act('nativeShare')
      expect.ok(await page.evaluate(() => window.shareAccepted))
      return 'Real clipboard text matched the room fragment. A simulated native share failure showed a fallback, and a retry sent the same URL to the stub.'
    },
  )
  await step(
    'Waiting room',
    'Close invitation|Flip waiting board|Invite a friend|Online in waiting game|Waiting Exit|Stay|Cancel invite|Cancelled link → Back to game',
    'Reopening preserves the same link. Cancellation retires it for both browsers.',
    async () => {
      await press(page, 'close')
      expect.equal(await first(page), '63')
      await press(page, 'flip', '#actions')
      expect.equal(await first(page), '0')
      await press(page, 'invite', '#actions')
      expect.ok((await link()) === invite)
      await press(page, 'close')
      await click('nav [data-act=online]')
      expect.ok((await link()) === invite)
      await press(page, 'close')
      await press(page, 'play', '#actions')
      await title(page, 'Leave the board?')
      await page.getByRole('button', { name: 'Stay', exact: true }).click()
      await follow(visitor, invite)
      await title(visitor, 'Join a game')
      expect.match(await visitor.innerText('dialog'), /Take My Pawn/)
      await press(page, 'cancelInvite', '#actions')
      await play(page)
      await title(visitor, 'Invite cancelled')
      await press(visitor, 'play')
      await play(visitor)
      expect.ok(!new URL(page.url()).hash)
      return 'Flip changed the origin corner, both reopen paths kept the link, and cancellation returned the host and guest to local play.'
    },
  )
  await step(
    'Live room',
    'Online navigation|Create timed game|Open invitation|Try again after outage|Join game',
    'A temporary outage leaves the invitation reusable. Explicit join starts both clocks.',
    async () => {
      await click('nav [data-act=online]')
      await option('size', '8')
      await option('layout', 'standard')
      await page.selectOption('#variant', 'once')
      await option('color', 'w')
      await option('clock', '3+2')
      await act('createInvite')
      invite = await link()
      await guest.route(
        '**/api/room',
        (route) => route.fulfill({ status: 503, json: { error: 'Temporary outage' } }),
        { times: 1 },
      )
      await follow(guest, invite)
      await press(guest, 'retryRoom')
      await title(guest, 'Join a game')
      expect.match(await guest.innerText('.room-details'), /Black[\s\S]+3 \+ 2/)
      await press(guest, 'join')
      for (const tab of [page, guest]) {
        await game(tab)
        await wait(tab, '[data-clock=w].ticking')
        expect.equal(await tab.locator('[data-clock]').count(), 2)
      }
      expect.equal(await first(page), '0')
      expect.equal(await first(guest), '63')
      return 'A single simulated 503 recovered through Try again. Both profiles saw the 3 + 2 clocks, White on move, with opposite orientations.'
    },
  )
  await step(
    'Live room',
    'Full room → Back to game|Queue premove|Conditional recapture|Cancel premove|Drag premove|Play live move',
    'A third profile sees no history. The queued black move follows the white move once.',
    async () => {
      await follow(visitor, invite)
      await title(visitor, 'Game full')
      expect.equal(await visitor.locator('dialog [data-act=join]').count(), 0)
      await press(visitor, 'play')
      await play(visitor)
      await tile(guest, 'g8').click()
      expect.match(await tile(guest, 'e7').getAttribute('aria-label'), /if captured/i)
      await tile(guest, 'f6').click()
      expect.equal(await guest.locator('.sq.queued').count(), 2)
      await press(guest, 'cancelQueue', '#liveStrip')
      expect.equal(await guest.locator('.sq.queued').count(), 0)
      await tile(guest, 'e7').dragTo(tile(guest, 'e5'))
      expect.equal(await guest.locator('.sq.queued').count(), 2)
      await square('e2')
      await square('e4')
      for (const tab of [page, guest]) {
        await selected(tab, 2)
        expect.deepEqual(await tab.locator('.move').allTextContents(), ['e4', 'e5'])
        expect.equal(await tab.locator('.sq.queued').count(), 0)
      }
      return 'The third profile had no Join control. Cancelling cleared two highlights. Both players recorded e4 and one automatic e5 reply.'
    },
  )
  await step(
    'Live room',
    'Reselect latest move with premove|Timed replay warning|Stay in timed game',
    'Opening the current move is a no-op. Explain the clock before loading a replay.',
    async () => {
      await tile(guest, 'g8').click()
      await tile(guest, 'f6').click()
      await guest.locator('.move.current').click()
      expect.equal(await guest.locator('.sq.queued').count(), 2)
      await press(guest, 'cancelQueue', '#liveStrip')
      await act('settings')
      await press(page, 'import')
      await title(page, 'Open a replay')
      expect.match(await page.innerText(dialog), /clock will keep running/i)
      expect.match(await page.innerText(dialog + ' [data-act=loadReplay]'), /Leave/i)
      await press(page, 'close')
      await selected(page, 2)
      expect.ok(page.url() === invite)
      return 'The current move kept the queued knight move. Dismissing the import warning kept the live room and both moves.'
    },
  )
  await step(
    'Live room',
    'Review live move|Return to live board|Back to live|Reload saved seat',
    'Both return controls restore the latest position. Refresh retains the guest seat.',
    async () => {
      await click('.move[data-index="1"]')
      await press(page, 'last', '#liveStrip')
      await selected(page, 2)
      await act('first')
      await press(page, 'last', '#actions')
      await selected(page, 2)
      await guest.reload()
      await selected(guest, 2)
      expect.equal(await first(guest), '63')
      return 'Both controls restored move two, and the reloaded guest returned to Black with the same move list.'
    },
  )
  await step(
    'Live room',
    'Online game details|Copy live room link|Exit game|Play a friend|Reopen last online game|Leave for puzzles|Return from puzzles',
    'Leaving does not resign. The saved seat returns to the ongoing game.',
    async () => {
      await press(page, 'roomInfo', '#actions')
      expect.ok((await link()) === invite)
      await copy()
      expect.match(await page.innerText(dialog), /clock will keep running/i)
      await press(page, 'leaveRoom')
      await play(page)
      await resume()
      await selected(page, 2)
      await click('nav [data-act=puzzle]')
      await press(page, 'leavePuzzles')
      await wait(page, '[data-puzzle]')
      await press(page, 'play', '#actions')
      await resume()
      await selected(page, 2)
      return 'The copied URL was unchanged. Two exits followed by Resume returned to the same two-ply board.'
    },
  )
  await step(
    'Draw agreement',
    'Draw|Offer draw|Decline draw|Accept draw',
    'Offers reach only the other player. Declining re-enables Draw. Acceptance ends both games.',
    async () => {
      await press(page, 'draw', '#actions')
      await press(page, 'offerDraw')
      await wait(page, '#actions [data-act=draw]:disabled')
      await press(guest, 'declineDraw', '#liveStrip')
      await wait(page, '#actions [data-act=draw]:enabled')
      await press(guest, 'draw', '#actions')
      await press(guest, 'offerDraw')
      await press(page, 'acceptDraw', '#liveStrip')
      for (const tab of [page, guest])
        await tab.locator('dialog[open] .finish').filter({ hasText: 'Draw by agreement' }).waitFor()
      return 'Decline restored Draw. The reverse offer reached the host, then both result dialogs showed a draw by agreement.'
    },
  )
  await step(
    'Online replay',
    'Share online result|Replay from finished board',
    'Both actions export the two moves as a replay, separate from the invitation.',
    async () => {
      await press(guest, 'share')
      const url = await guest.inputValue('dialog #link')
      expect.ok(url.startsWith(origin + '/#4o8s.') && url !== invite)
      await press(guest, 'close')
      await press(guest, 'share', '#actions')
      expect.ok((await guest.inputValue('dialog #link')) === url)
      await press(guest, 'close')
      return 'The result dialog and finished board exported identical standard-board replay links, with no room fragment.'
    },
  )
  await step(
    'Rematch',
    'Request rematch|Keep shared replay open|Accept rematch|Online during play',
    'Mutual acceptance starts round two with reversed seats and a fresh board.',
    async () => {
      await press(guest, 'share', '#actions')
      const exported = await guest.inputValue('dialog #link')
      await press(page, 'rematch')
      await wait(page, '#actions .pending:disabled')
      const accept = guest.locator('#actions [data-act=rematch]').filter({ hasText: 'Accept rematch' })
      await accept.waitFor()
      await title(guest, 'Share replay')
      expect.ok((await guest.inputValue('dialog #link')) === exported)
      await press(guest, 'close')
      await accept.click()
      await game(guest)
      await game(page)
      expect.equal(await first(page), '63')
      expect.equal(await first(guest), '0')
      expect.equal(await page.locator('.move').count(), 0)
      await click('nav [data-act=online]')
      await title(page, 'Online game')
      expect.match(await page.innerText('dialog'), /Round 2/)
      await press(page, 'close')
      return 'The pending button was disabled until acceptance. The host switched to Black in round two with empty history.'
    },
  )
  await step(
    'Rematch',
    'Keep review position and keyboard focus on incoming move',
    'A move from the other player must not interrupt history review.',
    async () => {
      for (const sq of ['e2', 'e4']) await tile(guest, sq).click()
      await selected(page, 1)
      for (const sq of ['e7', 'e5']) await square(sq)
      await selected(guest, 2)
      await selected(page, 2)
      await click('.move[data-index="1"]')
      await selected(page, 1)
      for (const sq of ['g1', 'f3']) await tile(guest, sq).click()
      await wait(page, '.move[data-index="3"]')
      await selected(page, 1)
      expect.equal(await page.locator('.move.current:focus').count(), 1)
      await page.keyboard.press('End')
      await selected(page, 3)
      return 'The third move arrived without changing focus or position. End returned Black to the live game.'
    },
  )
  await step(
    'Finish online game',
    'Resign|Keep playing|Confirm resignation|Review online board|Exit finished game',
    'Cancelling keeps the game alive. Confirmation records a loss on both profiles.',
    async () => {
      await press(page, 'resign', '#actions')
      await page.getByRole('button', { name: 'Keep playing' }).click()
      await game(page)
      await press(page, 'resign', '#actions')
      await press(page, 'confirm')
      for (const tab of [page, guest]) {
        await tab.locator('dialog[open] .finish').filter({ hasText: 'Black resigned' }).waitFor()
        await tab.getByRole('button', { name: 'Review board' }).click()
        await press(tab, 'play', '#actions')
        await play(tab)
      }
      return 'The first confirmation was dismissed. Both result dialogs then reported Black resigned and both boards exited normally.'
    },
  )
  await step(
    'Tab recovery',
    'Leave waiting board|Resume invitation|Join from another tab|Leave live board',
    'A waiting invitation survives Exit. Joining in one tab opens the seat in the other.',
    async () => {
      await click('#actions [data-act=online]')
      await option('size', '7')
      await option('clock', '5+0')
      await option('color', 'b')
      await act('createInvite')
      invite = await link()
      await press(page, 'close')
      await press(page, 'play', '#actions')
      await press(page, 'leaveRoom')
      await play(page)
      await click('#actions [data-act=online]')
      await act('resume')
      expect.ok((await link()) === invite)
      const otherTab = await guest.context().newPage()
      otherTab.setDefaultTimeout(5500)
      const errors = []
      otherTab.on('pageerror', () => errors.push('exception in second tab'))
      try {
        await otherTab.goto(origin)
        await play(otherTab)
        for (const tab of [otherTab, guest]) {
          await follow(tab, invite)
          await title(tab, 'Join a game')
        }
        await press(guest, 'join')
        for (const tab of [guest, otherTab, page]) {
          await game(tab)
          expect.equal(await tab.locator('#board [data-sq]').count(), 49)
          expect.equal(await first(tab), tab === page ? '48' : '0')
        }
        expect.deepEqual(errors, [])
      } finally {
        await otherTab.close()
      }
      await click('nav [data-act=play]')
      await press(page, 'leaveRoom')
      await play(page)
      return 'Resume restored the original link. Both guest tabs received White after a single Join. The host exited the live 7×7 board.'
    },
    'Refresh unseated tabs on a stored seat change',
  )
  const expire = (tab) =>
    tab.route(
      '**/api/room',
      (route) =>
        route.fulfill({
          status: 404,
          json: { error: 'Invitation not found or expired.' },
        }),
      { times: 1 },
    )
  await step(
    'Room expiry',
    'Outage followed by expired link',
    'A retry in the background must remove the invitation retry action once the room is gone.',
    async () => {
      await expire(visitor)
      await visitor.route(
        '**/api/room',
        (route) => route.fulfill({ status: 503, json: { error: 'Temporary outage' } }),
        { times: 1 },
      )
      await follow(visitor, origin + '/#room=' + '1'.repeat(32))
      await wait(visitor, dialog + ' [data-act=retryRoom]')
      await visitor.evaluate(() => window.dispatchEvent(new Event('online')))
      await title(visitor, 'Invitation expired')
      expect.equal(await visitor.locator('[data-act=retryRoom]').count(), 0)
      await press(visitor, 'play')
      await play(visitor)
      return 'A missing room on the automatic retry removed Try again and returned to local play.'
    },
  )
  await step(
    'Room expiry',
    'Expired live game → Back to game|Missing invitation → Back to game|Expired pending invitation → Back to game',
    'Leave an expired game or invitation without repeatedly retrying a dead room.',
    async () => {
      await expire(guest)
      await title(guest, 'Game expired')
      await press(guest, 'leaveRoom')
      await play(guest)
      await follow(visitor, origin + '/#room=' + '0'.repeat(32))
      await wait(visitor, '#connection-error')
      expect.equal(await visitor.locator('[data-act=retryRoom]').count(), 0)
      await press(visitor, 'play')
      await play(visitor)
      await click('#actions [data-act=online]')
      await option('size', '6')
      await option('clock', '10+0')
      await act('createInvite')
      await title(page, 'Invite a friend')
      await expire(page)
      await title(page, 'Invitation expired')
      expect.equal(await page.locator('dialog [data-invite]').count(), 0)
      await press(page, 'leaveRoom')
      await play(page)
      await click('#actions [data-act=online]')
      expect.equal(await page.locator('[data-act=resume]').count(), 0)
      await press(page, 'close')
      return 'Two controlled expiry replies and a missing local room led back to Play. The stale link and Resume action were removed.'
    },
    'Replace an obsolete invitation dialog and stop retrying a confirmed missing room',
  )
}
