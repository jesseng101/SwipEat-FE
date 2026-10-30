// Local FE-to-real-BE smoke verification for T17. QA Playwright coverage remains T20.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function connect(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error('Browser connection timed out. Check the local CDP endpoint.'));
    }, 10000);
    socket.onopen = () => {
      clearTimeout(timer);
      resolve();
    };
    socket.onerror = () => {
      clearTimeout(timer);
      reject(new Error('Cannot connect to the local browser CDP endpoint.'));
    };
  });
  let nextId = 0;
  const pending = new Map();
  const exceptions = [];
  socket.onclose = () => {
    for (const item of pending.values()) {
      clearTimeout(item.timer);
      item.reject(new Error('Browser connection closed during verification.'));
    }
    pending.clear();
  };
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.method === 'Runtime.exceptionThrown')
      exceptions.push(message.params.exceptionDetails.text);
    const item = pending.get(message.id);
    if (!item) return;
    pending.delete(message.id);
    clearTimeout(item.timer);
    if (message.error) item.reject(new Error(message.error.message));
    else item.resolve(message.result);
  };
  const call = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('CDP timeout ' + method));
      }, 45000);
      pending.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) => {
    const result = await call('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails)
      throw new Error(
        result.exceptionDetails.exception?.description ?? 'Browser evaluation failed',
      );
    return result.result.value;
  };
  const until = async (expression) => {
    const deadline = Date.now() + 45000;
    while (Date.now() < deadline) {
      if (await evaluate(expression)) return;
      await pause(100);
    }
    throw new Error('Timed out: ' + expression);
  };
  const button = async (label) => {
    await until(
      `(()=>{const e=[...document.querySelectorAll('button,a')].find(e=>e.textContent.trim()===${JSON.stringify(label)});if(!e||e.matches(':disabled')||e.getAttribute('aria-disabled')==='true')return false;e.click();return true})()`,
    );
  };
  const choice = async (field, value) => {
    await until(
      `(()=>{const e=document.querySelector('input[name="${field}"][value="${value}"]');if(!e||e.matches(':disabled'))return false;e.click();return true})()`,
    );
  };
  const screenshot = async (name) => {
    const metrics = await call('Page.getLayoutMetrics');
    const { data } = await call('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: true,
      clip: {
        x: 0,
        y: 0,
        width: metrics.cssLayoutViewport.clientWidth,
        height: metrics.cssContentSize.height,
        scale: 1,
      },
    });
    writeFileSync(resolve(outputDir, name), Buffer.from(data, 'base64'));
  };
  return { call, evaluate, until, button, choice, screenshot, exceptions, socket };
}

const findings = [];
const tabs = [];
const contexts = new Set();
const rooms = [];
const record = (message) => {
  findings.push(message);
  console.log('PASS', message);
};
const origin = process.env.SWIPEAT_SMOKE_ORIGIN || 'http://localhost:5173';
const cdpUrl = process.env.SWIPEAT_CDP_URL || 'http://127.0.0.1:9241';
const outputDir = resolve('artifacts/epic2-smoke');
mkdirSync(outputDir, { recursive: true });
const startedAt = new Date().toISOString();
function writeResult(status) {
  writeFileSync(
    resolve(outputDir, 'result.json'),
    JSON.stringify(
      {
        status,
        startedAt,
        checkedAt: new Date().toISOString(),
        rooms,
        passed: findings,
        mockOnly: false,
      },
      null,
      2,
    ),
  );
}
writeResult('RUNNING');
writeFileSync(resolve(outputDir, 'created-rooms.json'), '[]');
let root;
let browserSocketUrl;
async function newTab(width = 375, contextId) {
  const browserContextId =
    contextId ||
    (await root.call('Target.createBrowserContext', { disposeOnDetach: false })).browserContextId;
  contexts.add(browserContextId);
  const { targetId } = await root.call('Target.createTarget', {
    url: 'about:blank',
    browserContextId,
  });
  const tab = await connect(new URL('/devtools/page/' + targetId, browserSocketUrl).href);
  Object.assign(tab, { targetId, browserContextId });
  tabs.push(tab);
  await tab.call('Page.enable');
  await tab.call('Runtime.enable');
  await tab.call('Network.enable');
  tab.publicEvents = [];
  tab.socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.method !== 'Network.webSocketFrameReceived') return;
    const frame = message.params.response.payloadData;
    if (!frame.startsWith('42[')) return;
    const [name, payload] = JSON.parse(frame.slice(2));
    if (['context:started', 'context:status-changed', 'deck:no-match'].includes(name))
      tab.publicEvents.push(payload);
  });
  await tab.call('Emulation.setDeviceMetricsOverride', {
    width,
    height: 812,
    deviceScaleFactor: 1,
    mobile: width === 375,
  });
  await tab.call('Page.navigate', { url: origin });
  await tab.until(`Boolean(document.querySelector('main'))`);
  assert(
    await tab.evaluate(
      `!navigator.serviceWorker.controller && import('/src/config/env.ts').then(m=>!m.env.useMock)`,
    ),
    'Real mode required',
  );
  return tab;
}
async function createGroup(count = 3, preset = 'hcmut-1') {
  const host = await newTab(1440);
  const code = await host.evaluate(
    `(async()=>{const a=await import('/src/api/rooms.ts');const s=await import('/src/lib/session.ts');const {presetPlaces}=await import('/src/data/preset-places.ts');const {lat,lng,label}=presetPlaces.find(p=>p.id===${JSON.stringify(preset)});const r=await a.createRoom({nickname:'T17 Host',referencePoint:{lat,lng,label}});s.saveSession(r.room.roomCode,{participantId:r.participant.participantId,participantToken:r.participantToken});return r.room.roomCode})()`,
  );
  rooms.push(code);
  writeFileSync(resolve(outputDir, 'created-rooms.json'), JSON.stringify(rooms));
  await host.call('Page.navigate', { url: origin + '/room/' + code });
  await host.until(`Boolean(document.querySelector('[data-testid=start-context-button]'))`);
  const group = [host];
  for (let i = 1; i < count; i++) {
    const guest = await newTab();
    await guest.evaluate(
      `(async()=>{const a=await import('/src/api/rooms.ts');const s=await import('/src/lib/session.ts');const r=await a.joinRoom('${code}',{nickname:'T17 Guest ${i}'});s.saveSession('${code}',{participantId:r.participant.participantId,participantToken:r.participantToken});location.assign('/room/${code}')})()`,
    );
    await guest.until(`document.body.textContent.includes('Participants (')`);
    group.push(guest);
  }
  await host.until(`document.body.textContent.includes('Participants (${count}/10)')`);
  return { code, group, host };
}
async function start({ host, group }) {
  await host.until(`!document.querySelector('[data-testid=start-context-button]').disabled`);
  await host.button('Start Context Collection');
  for (const tab of group) {
    await tab.until(`Boolean(document.querySelector('[data-testid=criteria-submit]'))`);
    assert(
      await tab.evaluate(
        `(()=>{const n=document.querySelector('[data-testid=criteria-demo-notice]');const choices=document.querySelector('fieldset input[name=dietary]');return Boolean(n && /demo data/i.test(n.textContent) && /not.*guarantee.*food safety/i.test(n.textContent) && choices && (n.compareDocumentPosition(choices) & Node.DOCUMENT_POSITION_FOLLOWING) && document.documentElement.scrollWidth<=innerWidth)})()`,
      ),
      'QC B4: a visible demo-data limitation must precede dietary/allergy choices without overflow',
    );
  }
}
async function submit(tab, { radius = '3', dietary, allergy } = {}) {
  await tab.choice('radiusKm', radius);
  await tab.choice('budget', 'NO_PREFERENCE');
  await tab.choice('cuisines', 'NO_PREFERENCE');
  if (dietary) await tab.choice('dietary', dietary);
  if (allergy) await tab.choice('allergies', allergy);
  await tab.button('Submit Criteria');
  await tab.until(
    `location.pathname.endsWith('/status') && Boolean(document.querySelector('[data-testid=group-status-page]'))`,
  );
  assert(await tab.evaluate(`location.search===''`), 'QC B2: Submit must clear the edit query');
}
async function snapshot(tab) {
  return tab.evaluate(
    `import('/src/stores/context.ts').then(m=>{const s=m.useContextStore.getState().state;return {room:s.room,round:s.round,me:s.me,status:s.status,myCriteria:s.myCriteria,deck:s.deck}})`,
  );
}
(async () => {
  for (const address of [origin, cdpUrl]) {
    const url = new URL(address);
    assert(
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname),
      'Smoke runner only accepts a local development stack',
    );
    assert(url.protocol === 'http:', 'Use local HTTP development endpoints');
  }
  const version = await (await fetch(new URL('/json/version', cdpUrl))).json();
  browserSocketUrl = version.webSocketDebuggerUrl;
  root = await connect(browserSocketUrl);
  try {
    const fixture = await createGroup();
    const { host, group, code } = fixture;
    record('Three independent real sessions join one room; real API, no MSW');
    await start(fixture);
    record('Host Start routes all three sessions from Lobby to criteria through Socket.IO');
    await group[1].button('Submit Criteria');
    await group[1].until(`document.querySelectorAll('fieldset [role=alert]').length===3`);
    await group[1].choice('radiusKm', '3');
    await group[1].button('Save Draft');
    await group[1].until(`document.body.textContent.includes('Draft saved.')`);
    const draftDocument = await group[1].evaluate('performance.timeOrigin');
    await group[1].call('Page.reload');
    await group[1].until(
      `performance.timeOrigin!==${draftDocument} && Boolean(document.querySelector('input[name=radiusKm][value="3"]:checked')) && !document.querySelector('[data-testid=criteria-submit]').disabled`,
    );
    record('Required fields validate and partial DB draft survives a real reload');
    // The saved radius is already selected; avoid toggling a checkbox or relying on defaults.
    await group[1].choice('budget', 'NO_PREFERENCE');
    await group[1].choice('cuisines', 'NO_PREFERENCE');
    await group[1].button('Submit Criteria');
    await group[1].until(`location.pathname.endsWith('/status')`);
    await submit(group[0], { radius: '5' });
    await submit(group[2], { radius: '10' });
    await host.until(
      `Boolean(document.querySelector('[data-testid=group-generate]')) && !document.querySelector('[data-testid=group-generate]').disabled`,
    );
    for (const tab of group) {
      const rawStatus = await tab.evaluate(
        `(async()=>{const {env}=await import('/src/config/env.ts');const session=(await import('/src/lib/session.ts')).getSession('${code}');const response=await fetch(env.apiUrl+'/api/v1/rooms/${code}/context/status',{headers:{Authorization:'Bearer '+session.participantToken}});if(!response.ok)throw new Error('Public status read failed: HTTP '+response.status);return response.json()})()`,
      );
      assert(
        !/"(?:criteria|myCriteria|radiusKm|budget|cuisines|dietary|allergies)"\s*:/.test(
          JSON.stringify(rawStatus),
        ),
        'Public REST status must not contain criteria values',
      );
      assert(tab.publicEvents.length > 0, 'Expected actual public Socket.IO events');
      assert(
        !/"(?:criteria|myCriteria|radiusKm|budget|cuisines|dietary|allergies)"\s*:/.test(
          JSON.stringify(tab.publicEvents),
        ),
        'Public socket events must not contain criteria values',
      );
    }
    await host.button('Generate Master Deck');
    for (const tab of group)
      await tab.until(`Boolean(document.querySelector('[data-testid=deck-ready-page]'))`);
    const decks = await Promise.all(group.map(async (tab) => (await snapshot(tab)).deck));
    assert(decks[0].size === 20, 'Expected 20 eligible places');
    assert(decks[0].effectiveRadiusKm === 3, 'Expected minimum submitted radius');
    assert(
      decks.every((d) => JSON.stringify(d) === JSON.stringify(decks[0])),
      'Every session must receive identical deck snapshot',
    );
    for (const tab of group)
      assert(
        await tab.evaluate(`document.documentElement.scrollWidth<=innerWidth`),
        'No horizontal overflow',
      );
    await group[1].screenshot('t17-real-deck-375.png');
    record(
      'All three receive identical 20-place deck with effective radius 3 km and responsive UI',
    );
    const deckDocument = await group[2].evaluate('performance.timeOrigin');
    await group[2].call('Page.reload');
    await group[2].until(
      `performance.timeOrigin!==${deckDocument} && Boolean(document.querySelector('[data-testid=deck-ready-page]'))`,
    );
    assert(
      JSON.stringify((await snapshot(group[2])).deck) === JSON.stringify(decks[0]),
      'Reload must preserve deck',
    );
    record('Real database deck and membership restore after refresh');

    const noMatch = await createGroup(3, 'ktx-b');
    await start(noMatch);
    for (let i = 0; i < noMatch.group.length; i++)
      await submit(
        noMatch.group[i],
        i === 1
          ? { radius: '1', dietary: 'VEGAN', allergy: 'CRUSTACEAN_SHELLFISH' }
          : { radius: '1' },
      );
    await noMatch.host.until(`!document.querySelector('[data-testid=group-generate]').disabled`);
    await noMatch.host.button('Generate Master Deck');
    for (const tab of noMatch.group)
      await tab.until(`document.body.textContent.includes('No matching places')`);
    assert(
      await noMatch.host.evaluate(
        `document.querySelector('[data-testid=group-generate]').disabled`,
      ),
      'No Match must block unchanged retry',
    );
    await noMatch.group[1].button('Review My Criteria');
    await noMatch.group[1].until(
      `Boolean(document.querySelector('[data-testid=criteria-submit]'))`,
    );
    assert(
      await noMatch.group[1].evaluate(
        `Boolean(document.querySelector('input[name=allergies][value=CRUSTACEAN_SHELLFISH]:checked'))`,
      ),
      'No automatic relaxation',
    );
    await noMatch.group[1].choice('allergies', 'CRUSTACEAN_SHELLFISH');
    await noMatch.group[1].until(`document.body.textContent.includes('Changes saved as a draft.')`);
    await noMatch.group[1].choice('dietary', 'VEGAN');
    await noMatch.group[1].button('Submit Criteria');
    await noMatch.group[1].until(`location.pathname.endsWith('/status')`);
    await noMatch.host.until(`!document.querySelector('[data-testid=group-generate]').disabled`);
    await noMatch.host.button('Generate Master Deck');
    for (const tab of noMatch.group)
      await tab.until(`Boolean(document.querySelector('[data-testid=deck-ready-page]'))`);
    const retryDeck = (await snapshot(noMatch.host)).deck;
    assert(
      retryDeck.size > 0 && retryDeck.size < 20,
      'Expected fewer than 20 eligible places after manual revision',
    );
    record(
      'Real No Match preserves constraints, blocks unchanged retry, then manual revision and resubmission produce a smaller shared deck',
    );

    const proceed = await createGroup(4);
    await start(proceed);
    for (const guest of proceed.group.slice(1)) await submit(guest);
    // Host deliberately has no submission, and remains able to progress by current room role.
    await proceed.host.button('View Group Status');
    await proceed.host.until(
      `Boolean(document.querySelector('[data-testid=group-generate]')) && !document.querySelector('[data-testid=group-generate]').disabled`,
    );
    await proceed.host.button('Proceed with Submitted Participants');
    await proceed.host.until(`Boolean(document.querySelector('dialog[open]'))`);
    assert.deepEqual(
      await proceed.host.evaluate(
        `[...document.querySelectorAll('dialog[open] ul li')].map(e=>e.textContent.trim())`,
      ),
      ['T17 Host'],
      'QC B1: Proceed names the pending Host and excludes submitted Guests from the warning',
    );
    assert(
      (await snapshot(proceed.host)).round.phase === 'COLLECTING',
      'Confirmation must precede generation',
    );
    await proceed.host.evaluate(
      `(()=>{const d=document.querySelector('dialog[open]');[...d.querySelectorAll('button')].find(b=>b.textContent.trim()==='Proceed with Submitted Participants').click()})()`,
    );
    for (const tab of proceed.group.slice(1))
      await tab.until(`Boolean(document.querySelector('[data-testid=deck-ready-page]'))`);
    await proceed.host.until(
      `import('/src/stores/context.ts').then(m=>m.useContextStore.getState().state?.me.inRound===false)`,
    );
    const excluded = await snapshot(proceed.host);
    assert(
      excluded.deck === null && excluded.myCriteria === null,
      'Excluded Host must have neither deck nor criteria',
    );
    const forbidden = await proceed.host.evaluate(
      `(async()=>{const a=await import('/src/api/context.ts');const s=(await import('/src/lib/session.ts')).getSession('${proceed.code}');try{await a.getDeck('${proceed.code}',s.participantToken);return false}catch(e){return e.status===403 && e.code==='NOT_IN_CURRENT_ROUND'}})()`,
    );
    assert(forbidden, 'Excluded Host real GET deck forbidden');
    record(
      'Proceed confirmation precedes generation; excluded Host retains role but receives no deck, with real GET deck returning 403',
    );
    const late = await newTab();
    await late.evaluate(
      `(async()=>{const a=await import('/src/api/rooms.ts');const s=await import('/src/lib/session.ts');const r=await a.joinRoom('${proceed.code}',{nickname:'T17 Late'});s.saveSession('${proceed.code}',{participantId:r.participant.participantId,participantToken:r.participantToken});location.assign('/room/${proceed.code}')})()`,
    );
    await late.until(`Boolean(document.querySelector('[data-testid=round-completed]'))`);
    assert((await snapshot(late)).deck === null, 'Late joiner never receives deck');
    record('Late joiner enters the room but stays in Lobby without private round/deck access');
    const includedDeckBeforeTransfer = (await snapshot(proceed.group[1])).deck;
    const newHostId = (await snapshot(late)).me.participantId;
    await proceed.host.evaluate(
      `(async()=>{const a=await import('/src/api/rooms.ts');const s=(await import('/src/lib/session.ts')).getSession('${proceed.code}');await a.leaveRoom('${proceed.code}',s.participantToken,'${newHostId}')})()`,
    );
    await late.until(`Boolean(document.querySelector('[data-testid=view-group-status-button]'))`);
    await late.button('View Group Status');
    await late.until(`Boolean(document.querySelector('[data-testid=group-status-page]'))`);
    const transferred = await snapshot(late);
    assert(
      transferred.me.role === 'HOST' && !transferred.me.inRound,
      'Current role must update independently of round membership',
    );
    assert(
      transferred.myCriteria === null && transferred.deck === null,
      'Transfer must not grant private round access',
    );
    for (const tab of proceed.group.slice(1))
      assert(
        JSON.stringify((await snapshot(tab)).deck) === JSON.stringify(includedDeckBeforeTransfer),
        'Host transfer keeps the finalized deck',
      );
    record(
      'Host transfer to a late participant exposes public status while preserving round membership and private deck permissions',
    );

    const multi = await createGroup();
    await start(multi);
    const first = multi.group[1];
    await first.choice('radiusKm', '3');
    await first.button('Save Draft');
    await first.until(`document.body.textContent.includes('Draft saved.')`);
    const sibling = await newTab(1440, first.browserContextId);
    await sibling.call('Page.navigate', { url: origin + '/room/' + multi.code + '/criteria' });
    await sibling.until(
      `Boolean(document.querySelector('input[name=radiusKm][value="3"]:checked'))`,
    );
    await first.choice('radiusKm', '5');
    await sibling.choice('radiusKm', '10');
    await sibling.button('Save Draft');
    await sibling.until(`document.body.textContent.includes('Draft saved.')`);
    await first.until(`document.body.textContent.includes('Updated in another tab')`);
    assert(
      await first.evaluate(
        `Boolean(document.querySelector('input[name=radiusKm][value="5"]:checked'))`,
      ),
      'Dirty draft retained',
    );
    await first.button('Use Saved Version');
    assert(
      await first.evaluate(
        `Boolean(document.querySelector('input[name=radiusKm][value="10"]:checked'))`,
      ),
      'Saved version adopted',
    );
    await sibling.call('Page.navigate', { url: 'about:blank' });
    assert(
      await first.evaluate(
        `(async()=>{const a=await import('/src/api/rooms.ts');const s=(await import('/src/lib/session.ts')).getSession('${multi.code}');const lobby=await a.getLobby('${multi.code}',s.participantToken);return lobby.participants.length===3 && lobby.participants.find(p=>p.participantId===s.participantId)?.connectionStatus==='CONNECTED'})()`,
      ),
      'Closing one sibling tab must keep the shared participant connected without duplicate membership',
    );
    assert(
      (await snapshot(first)).me.participantId ===
        (await first.evaluate(
          `import('/src/lib/session.ts').then(m=>m.getSession('${multi.code}').participantId)`,
        )),
      'Same participant after sibling tab closes',
    );
    record(
      'Same-session tabs share one identity; real criteria saves notify sibling, preserve dirty edits and allow adopting saved version',
    );

    // Explicit leave below the minimum invalidates readiness and Cancel restores every remaining session.
    await multi.group[2].evaluate(
      `(async()=>{const a=await import('/src/api/rooms.ts');const s=(await import('/src/lib/session.ts')).getSession('${multi.code}');await a.leaveRoom('${multi.code}',s.participantToken)})()`,
    );
    await multi.host.button('View Group Status');
    await multi.host.until(
      `document.body.textContent.includes('Fewer than 3 participants remain.')`,
    );
    assert(
      await multi.host.evaluate(`document.querySelector('[data-testid=group-generate]').disabled`),
      'Generation disabled below minimum',
    );
    await multi.host.button('Cancel Round');
    await multi.host.until(`Boolean(document.querySelector('dialog[open]'))`);
    await multi.host.button('Cancel Round and Return to Lobby');
    for (const tab of [multi.host, first])
      await tab.until(
        `location.pathname==='/room/${multi.code}' && document.body.textContent.includes('Participants (2/10)')`,
      );
    assert(
      await multi.host.evaluate(
        `document.querySelector('[data-testid=start-context-button]').disabled`,
      ),
      'Restart disabled until third room member',
    );
    record(
      'Real member leave blocks generation below three; Cancel returns remaining sessions to Lobby without losing membership',
    );
    assert(
      tabs.every((t) => t.exceptions.length === 0),
      'No unhandled browser exceptions',
    );
    writeResult('PASSED');
  } catch (error) {
    for (let i = 0; i < tabs.length; i++) {
      console.log(
        'DIAGNOSTIC',
        i,
        await tabs[i]
          .evaluate(`({path:location.pathname,text:document.body.innerText.slice(-4500)})`)
          .catch(() => ({ closed: true })),
      );
    }
    throw error;
  } finally {
    await Promise.allSettled(
      tabs.map((tab) => root.call('Target.closeTarget', { targetId: tab.targetId })),
    );
    for (const tab of tabs) tab.socket.close();
    await Promise.allSettled(
      [...contexts].map((browserContextId) =>
        root.call('Target.disposeBrowserContext', { browserContextId }),
      ),
    );
    root.socket.close();
  }
})().catch((error) => {
  writeResult('FAILED');
  console.error(error.message);
  process.exitCode = 1;
});
