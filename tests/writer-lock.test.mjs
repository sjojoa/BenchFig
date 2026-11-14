import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WriterLock } from '../app/src/domain/storage/writerLock.ts';

// An in-memory Web Locks manager and BroadcastChannel shared by the "pages" of one test.
function browser() {
  const held = new Map(), waiting = new Map(), channels = new Set();
  const grant = name => {
    const queue = waiting.get(name) ?? [];
    const next = queue.shift();
    if (!next) return;
    run(name, next);
  };
  const run = (name, request) => {
    held.set(name, true);
    Promise.resolve(request.callback({ name })).then(value => {
      held.delete(name);
      request.resolve(value);
      grant(name);
    });
  };
  const locks = {
    request(name, options, callback) {
      return new Promise((resolve, reject) => {
        if (!held.has(name)) return run(name, { callback, resolve });
        if (options.ifAvailable) return Promise.resolve(callback(null)).then(resolve);
        const request = { callback, resolve };
        waiting.set(name, [...(waiting.get(name) ?? []), request]);
        options.signal?.addEventListener('abort', () => {
          waiting.set(name, (waiting.get(name) ?? []).filter(item => item !== request));
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });
    },
  };
  const channel = () => {
    const self = { onmessage: null, postMessage: message => { for (const other of channels) if (other !== self) queueMicrotask(() => other.onmessage?.({ data: structuredClone(message) })); }, close: () => channels.delete(self) };
    channels.add(self);
    return self;
  };
  const broadcast = message => { for (const other of channels) other.onmessage?.({ data: message }); };
  return { environment: { locks, channel }, broadcast, held };
}

const page = (environment, drain = async () => undefined, pageId) => {
  const states = [], events = [];
  const lock = new WriterLock(environment, { drain, onChange: state => { states.push(state); events.push('state:' + state); },
    onDraining: active => events.push('draining:' + active), pageId });
  return { lock, states, events };
};

test('a handover stops edits before draining, the holder still saves while draining, and nothing is granted early', async () => {
  const { environment } = browser();
  let finish, writesDuringDrain = [];
  const first = page(environment, () => new Promise(resolve => {
    // The page is read-only now; its own pending save still goes through.
    writesDuringDrain.push(first.lock.draining, first.lock.canWrite('fig'));
    finish = resolve;
  }), 'first');
  const second = page(environment, undefined, 'second');
  await first.lock.open('fig');
  await second.lock.open('fig');
  const takeover = second.lock.takeOver();
  await settle();
  assert.deepEqual(writesDuringDrain, [true, true]);
  assert.ok(first.events.includes('draining:true'));
  assert.equal(second.lock.canWrite('fig'), false, 'no write before the holder has drained and let go');
  assert.equal(second.lock.state, 'pending');
  finish();
  assert.equal(await takeover, true);
  // The holder never becomes editable between its drain and losing the figure.
  const tail = first.events.slice(first.events.indexOf('draining:true'));
  assert.deepEqual(tail, ['draining:true', 'state:refused', 'draining:false']);
  assert.equal(second.lock.canWrite('fig'), true);
});

test('a failed handover drain makes the holder editable again with its figure, and the successor never writes', async () => {
  const { environment } = browser();
  let reject;
  const first = page(environment, () => new Promise((_, fail) => { reject = fail; }), 'first');
  const second = page(environment, undefined, 'second');
  await first.lock.open('fig');
  await second.lock.open('fig');
  const takeover = second.lock.takeOver();
  await settle();
  assert.equal(first.lock.draining, true);
  reject(new Error('quota'));
  assert.equal(await takeover, false);
  assert.equal(first.lock.draining, false);
  assert.deepEqual(first.events.slice(-1), ['draining:false']);
  assert.equal(first.lock.canWrite('fig'), true);
  assert.equal(second.lock.canWrite('fig'), false);
});
const settle = () => new Promise(resolve => setTimeout(resolve, 5));

test('only one page writes a figure; another is read-only until the holder drains and lets go', async () => {
  const { environment } = browser();
  const order = [];
  const first = page(environment, async () => { order.push('drained'); }, 'first');
  const second = page(environment, undefined, 'second');
  assert.equal(await first.lock.open('fig'), 'owner');
  assert.equal(first.lock.canWrite('fig'), true);
  assert.equal(await second.lock.open('fig'), 'refused');
  assert.equal(second.lock.canWrite('fig'), false);
  assert.equal(await second.lock.takeOver(), true);
  order.push('granted');
  assert.deepEqual(order, ['drained', 'granted']);
  assert.equal(second.lock.canWrite('fig'), true);
  assert.equal(first.lock.canWrite('fig'), false);
  assert.equal(first.lock.state, 'refused');
});

test('a holder whose drain fails keeps the figure and the successor never writes', async () => {
  const { environment } = browser();
  const first = page(environment, async () => { throw new Error('disk full'); }, 'first');
  const second = page(environment, undefined, 'second');
  await first.lock.open('fig');
  await second.lock.open('fig');
  assert.equal(await second.lock.takeOver(), false);
  assert.equal(second.lock.state, 'refused');
  assert.equal(second.lock.canWrite('fig'), false);
  assert.equal(first.lock.canWrite('fig'), true);
});

test('switching figures drains first and releases the old figure only after a successful drain', async () => {
  const { environment } = browser();
  let fail = true;
  const first = page(environment, async () => { if (fail) throw new Error('offline'); }, 'first');
  const other = page(environment, undefined, 'other');
  await first.lock.open('a');
  await assert.rejects(first.lock.open('b'));
  assert.equal(await other.lock.open('a'), 'refused');
  fail = false;
  assert.equal(await first.lock.open('b'), 'owner');
  assert.equal(await other.lock.open('a'), 'owner');
});

test('malformed, foreign-document and stale messages never grant or release anything', async () => {
  const { environment, broadcast } = browser();
  const first = page(environment, undefined, 'first');
  await first.lock.open('fig');
  for (const data of [null, 'takeover', { type: 'takeover' }, { type: 'takeover', documentId: 'other', requestId: 'r', from: 'x' },
    { type: 'takeover', documentId: 'fig', requestId: 'r', from: 'x', extra: 1 }, { type: 'refused', documentId: 'fig', requestId: 'stale', to: 'first' }])
    broadcast(data);
  await settle();
  assert.equal(first.lock.canWrite('fig'), true);
});

test('releasing on page exit frees the figure, and without Web Locks saving works as before', async () => {
  const { environment } = browser();
  const first = page(environment, undefined, 'first');
  const second = page(environment, undefined, 'second');
  await first.lock.open('fig');
  first.lock.releaseOnExit();
  await settle();
  assert.equal(await second.lock.open('fig'), 'owner');
  const fallback = page({ locks: null, channel: null });
  assert.equal(await fallback.lock.open('fig'), 'fallback');
  assert.equal(fallback.lock.canWrite('fig'), true);
});
