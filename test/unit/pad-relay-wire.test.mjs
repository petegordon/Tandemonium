// lab #188 · the pad relay's wire, pinned: one whole session through the real
// Worker and Durable Object code (worker/pad-relay.js) with stand-ins for the
// runtime, every frame compared with what is written here. The names on the
// wire are the model's ("phone controller"); the names in Durable Object
// storage are the ones first written there, because stored data outlives a
// deploy.
import test from 'node:test';
import assert from 'node:assert/strict';
import relay, { PadRoom } from '../../worker/pad-relay.js';
import { sha256hex, encodeFrame, padSocketUrl, PAD_PROTOCOL } from '../../js/phone-controller/pad-protocol.js';

/** One end of a fake WebSocketPair: what the room sends lands in `client.got`. */
function fakeSocket(log, name) {
  const s = {
    name, got: [], closed: null, attachment: null,
    send(d) { const v = typeof d === 'string' ? JSON.parse(d) : [...d]; s.got.push(v); log.push([name, v]); },
    close(code, reason) { if (!s.closed) { s.closed = [code, reason]; log.push([name, 'closed', code, reason || '']); } },
    serializeAttachment(a) { s.attachment = structuredClone(a); },
    deserializeAttachment() { return s.attachment; },
  };
  return s;
}

/** A Durable Object state: storage, tagged hibernating sockets, an alarm. */
function fakeState(stored = {}) {
  const store = new Map(Object.entries(stored));
  const sockets = [];
  return {
    store,
    sockets,
    storage: {
      get: async (k) => store.get(k),
      put: async (k, v) => { store.set(k, v); },
      delete: async (k) => { store.delete(k); },
      deleteAll: async () => { store.clear(); },
      setAlarm: async () => {},
    },
    setWebSocketAutoResponse() {},
    acceptWebSocket(ws, tags) { sockets.push({ ws, tags }); },
    getWebSockets(tag) { return sockets.filter((s) => !s.ws.closed && (!tag || s.tags.includes(tag))).map((s) => s.ws); },
    getTags(ws) { return sockets.find((s) => s.ws === ws).tags; },
  };
}

/** Run `fn` with the Workers globals the room uses. Node's Response refuses status 101. */
async function withRuntime(log, fn) {
  const saved = { Response: globalThis.Response, WebSocketPair: globalThis.WebSocketPair, WebSocketRequestResponsePair: globalThis.WebSocketRequestResponsePair };
  let n = 0;
  const names = [];
  globalThis.WebSocketPair = class { constructor() { const name = names.shift() || 'socket' + (++n); this[0] = { name }; this[1] = fakeSocket(log, name); } };
  globalThis.WebSocketRequestResponsePair = class {};
  globalThis.Response = class extends saved.Response {
    constructor(body, init = {}) {
      if (init.status === 101) { super(null, { status: 200 }); Object.defineProperty(this, 'status', { value: 101 }); this.webSocket = init.webSocket; } else super(body, init);
    }
  };
  try { return await fn((name) => names.push(name)); } finally { Object.assign(globalThis, saved); }
}

const upgrade = (role, key) => new Request(padSocketUrl('https://relay.test', 'ABCDEF', role, key).replace('wss:', 'https:'), { headers: { Upgrade: 'websocket' } });

test('a whole session, frame by frame, in the names of lab #188', async () => {
  const log = [];
  const hostKey = '1'.repeat(32), qrKey = '2'.repeat(32), ownKey = '3'.repeat(32), nextQrKey = '4'.repeat(32);
  const [qrKeyHash, ownHash, nextQrKeyHash] = await Promise.all([sha256hex(qrKey), sha256hex(ownKey), sha256hex(nextQrKey)]);
  const state = fakeState();
  const room = new PadRoom(state, {});
  const env = { PAD_ROOM: { idFromName: (c) => c, get: () => room } };
  const sock = (name) => state.sockets.find((s) => s.ws.name === name).ws;

  await withRuntime(log, async (nameNext) => {
    // The game takes the room.
    nameNext('host');
    assert.equal((await relay.fetch(upgrade('host', hostKey), env)).status, 101);
    // A phone can't get in before the game registered a key for it.
    assert.equal((await relay.fetch(upgrade('phone-controller-2', qrKey), env)).status, 403);
    // The game registers the QR's key for phone controller 2 (no own key yet).
    await room.webSocketMessage(sock('host'), JSON.stringify({ type: 'phone-controller-key', phoneController: 2, qrKeyHash, phoneControllerKeyHash: null }));
    // The phone scans the QR.
    nameNext('phone');
    assert.equal((await relay.fetch(upgrade('phone-controller-2', qrKey), env)).status, 101);
    // The phone says hello and sends an input frame; the game answers, labels it and gives it a key.
    await room.webSocketMessage(sock('phone'), JSON.stringify({ type: 'phone-controller-hello', v: PAD_PROTOCOL }));
    await room.webSocketMessage(sock('phone'), encodeFrame({ seq: 1, tilt: 1.5, left: true, right: false, tapsL: 1, tapsR: 0, nav: 0 }));
    for (const msg of [
      { type: 'hello', v: PAD_PROTOCOL },
      { type: 'phone-controller-label', phoneController: 2, label: 'Player 2', color: '#ff4560' },
      { type: 'rekey', k: ownKey },
    ]) await room.webSocketMessage(sock('host'), JSON.stringify({ type: 'to-phone-controller', phoneController: 2, msg }));
    await room.webSocketMessage(sock('phone'), JSON.stringify({ type: 'rekeyed', k: ownKey }));
    // The game registers the phone's own key and moves the QR to a new one. The phone stays.
    await room.webSocketMessage(sock('host'), JSON.stringify({ type: 'phone-controller-key', phoneController: 2, qrKeyHash: nextQrKeyHash, phoneControllerKeyHash: ownHash }));
    assert.equal(sock('phone').closed, null, 'setting keys never drops the phone');
    // The old QR no longer works; a message to every phone reaches this one.
    assert.equal((await relay.fetch(upgrade('phone-controller-2', qrKey), env)).status, 403);
    await room.webSocketMessage(sock('host'), JSON.stringify({ type: 'to-phone-controller', msg: { type: 'cue', cue: 'go' } }));
    // The phone reloads: its own key lets it back in, and the old socket is replaced.
    nameNext('phone again');
    assert.equal((await relay.fetch(upgrade('phone-controller-2', ownKey), env)).status, 101);
    await room.webSocketClose(sock('phone'));
    // The game's socket drops and comes back: it is told who is here.
    sock('host').closed = [1006, ''];
    await room.webSocketClose(sock('host'));
    nameNext('host again');
    assert.equal((await relay.fetch(upgrade('host', hostKey), env)).status, 101);
    // The phone leaves.
    sock('phone again').closed = [1001, ''];
    await room.webSocketClose(sock('phone again'));
    // Someone who only knows the code can't be the host.
    assert.equal((await relay.fetch(upgrade('host', '9'.repeat(32)), env)).status, 403);
  });

  const frame = [2, 0x50, 1, 150, 0, 5, 1, 0, 0];   // phone controller 2, then the 8-byte input frame
  assert.deepEqual(log, [
    ['host', { type: 'relay', v: 3 }],
    ['phone', { type: 'host-ready' }],
    ['host', { type: 'phone-controller-joined', phoneController: 2, via: 'qr-key' }],
    ['host', { type: 'from-phone-controller', phoneController: 2, msg: { type: 'phone-controller-hello', v: 3 } }],
    ['host', frame],
    ['phone', { type: 'hello', v: 3 }],
    ['phone', { type: 'phone-controller-label', phoneController: 2, label: 'Player 2', color: '#ff4560' }],
    ['phone', { type: 'rekey', k: ownKey }],
    ['host', { type: 'from-phone-controller', phoneController: 2, msg: { type: 'rekeyed', k: ownKey } }],
    ['phone', { type: 'cue', cue: 'go' }],
    ['phone', 'closed', 1000, 'replaced'],
    ['phone again', { type: 'host-ready' }],
    ['host', { type: 'phone-controller-joined', phoneController: 2, via: 'phone-controller-key' }],
    ['phone again', { type: 'host-left' }],
    ['host again', { type: 'relay', v: 3 }],
    ['host again', { type: 'phone-controller-joined', phoneController: 2, via: 'phone-controller-key' }],
    ['phone again', { type: 'host-ready' }],
    ['host again', { type: 'phone-controller-left', phoneController: 2 }],
  ]);

  // What the room stored keeps the names it was first written with.
  assert.deepEqual(Object.fromEntries(state.store), {
    hostkey: await sha256hex(hostKey),
    'allow:2': nextQrKeyHash,
    'phone:2': ownHash,
  });
});

test('a room stored by the version before this one is read as it is', async () => {
  // Rooms live for 30 minutes without a socket, so one written before a deploy can still be there.
  const hostKey = 'a'.repeat(32), qrKey = 'b'.repeat(32), ownKey = 'c'.repeat(32);
  const state = fakeState({ hostkey: await sha256hex(hostKey), 'allow:1': await sha256hex(qrKey), 'phone:1': await sha256hex(ownKey), 'allow:3': await sha256hex(qrKey) });
  const room = new PadRoom(state, {});
  const env = { PAD_ROOM: { idFromName: (c) => c, get: () => room } };
  const log = [];
  await withRuntime(log, async (nameNext) => {
    nameNext('host');
    assert.equal((await relay.fetch(upgrade('host', hostKey), env)).status, 101, 'the same game keeps its room');
    nameNext('one');
    assert.equal((await relay.fetch(upgrade('phone-controller-1', ownKey), env)).status, 101, "the phone's own key still lets it in");
    nameNext('three');
    assert.equal((await relay.fetch(upgrade('phone-controller-3', qrKey), env)).status, 101, 'and so does a QR key');
    assert.equal((await relay.fetch(upgrade('phone-controller-2', qrKey), env)).status, 403);
  });
  assert.deepEqual(log.filter(([who]) => who === 'host').map(([, m]) => m), [
    { type: 'relay', v: 3 },
    { type: 'phone-controller-joined', phoneController: 1, via: 'phone-controller-key' },
    { type: 'phone-controller-joined', phoneController: 3, via: 'qr-key' },
  ]);
});

test('a page or game from before the deploy: its role and its messages are refused, and nothing reaches a phone', async () => {
  const log = [];
  const hostKey = '1'.repeat(32), qrKey = '2'.repeat(32);
  const state = fakeState();
  const room = new PadRoom(state, {});
  let reached = 0;
  const env = { PAD_ROOM: { idFromName: (c) => c, get: () => ({ fetch: (r) => { reached++; return room.fetch(r); } }) } };
  await withRuntime(log, async (nameNext) => {
    // An older phone page dials with the role it knows.
    for (const role of ['pad-1', 'pad-2', 'pad-3', 'pad-4']) {
      assert.equal((await relay.fetch(upgrade(role, qrKey), env)).status, 400, role);
    }
    assert.equal(reached, 0, 'refused before the Durable Object');
    assert.equal((await room.fetch(upgrade('pad-1', qrKey))).status, 400, 'and by the room itself');
    // An older game still connects (its role and the address did not change), but its
    // messages are in names this relay does not know: they register nothing.
    nameNext('old host');
    assert.equal((await relay.fetch(upgrade('host', hostKey), env)).status, 101);
    const old = state.sockets[0].ws;
    const hash = await sha256hex(qrKey);
    await room.webSocketMessage(old, JSON.stringify({ type: 'allow', seat: 1, hash }));
    await room.webSocketMessage(old, JSON.stringify({ type: 'pair', seat: 1, qr: hash, phone: null }));
    await room.webSocketMessage(old, JSON.stringify({ type: 'to-pad', seat: 1, msg: { type: 'seat', seat: 1, label: 'Player 1' } }));
    assert.deepEqual([...state.store.keys()], ['hostkey'], 'no key was registered');
    assert.equal((await relay.fetch(upgrade('phone-controller-1', qrKey), env)).status, 403, 'so no phone gets in');
  });
  assert.deepEqual(log, [['old host', { type: 'relay', v: 3 }]]);
});
