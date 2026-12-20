const test = require('node:test');
const assert = require('node:assert');
const EventEmitter = require('events');
const { Sessions } = require('../src/sessions');

function fakeTools(spawned) {
  return { spawnScrcpy(args) {
    const c = new EventEmitter(); c.stdout = new EventEmitter(); c.stderr = new EventEmitter();
    c.kill = () => setImmediate(() => c.emit('exit', 1));
    spawned.push(args); return c;
  } };
}

test('sound toggle restarts only mirror windows, quietly, without overwriting a recording', async () => {
  const spawned = [], exits = [];
  const s = new Sessions(fakeTools(spawned));
  s.on('exit', e => exits.push(e));
  s.start('mirror', 'X', { audio: true, record: 'C:/v/m.mp4' });
  s.start('desktop', 'X', { audio: true });
  s.setAudio(false);
  await new Promise(r => setImmediate(r));
  const restarted = spawned[2];
  assert.ok(restarted.includes('--no-audio'));
  assert.match(restarted.join(' '), /--record=C:\/v\/m-\d+\.mp4/);
  assert.deepStrictEqual([...s.map.values()].map(x => x.kind).sort(), ['desktop', 'mirror']);
  assert.ok(exits.every(e => e.code === 0));
  s.setAudio(false); // already off: nothing restarts
  assert.strictEqual(spawned.length, 3);
});

test('update check compares versions as numbers', () => {
  const { isNewer } = require('../src/tools');
  assert.ok(isNewer('1.2.48', '1.2.47'));
  assert.ok(isNewer('1.2.10', '1.2.9'));
  assert.ok(isNewer('1.2.4', '1.2'));
  assert.ok(!isNewer('1.2.47', '1.2.47'));
  assert.ok(!isNewer('1.2.4', '1.2.46'));
});
