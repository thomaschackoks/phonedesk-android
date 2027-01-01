const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Devices } = require('../src/devices');
const { LinkHub } = require('../src/link');
const { RemoteServer } = require('../src/remote-server');

test('opens the adb route only on phones that are ready, and survives one failing', async () => {
  const calls = [];
  const d = new Devices({ adbRun: async (a) => {
    if (a[0] === 'devices') return 'List of devices attached\r\nUSB1\tdevice\r\n10.0.0.5:5555\tdevice\r\nX\tunauthorized\r\nY\toffline\r\n';
    calls.push(a.join(' ')); if (a[1] === 'USB1') throw new Error('gone'); return '';
  } });
  await d.openBridges(7778);
  assert.deepStrictEqual(calls, ['-s USB1 reverse tcp:47824 tcp:7778', '-s 10.0.0.5:5555 reverse tcp:47824 tcp:7778']);
});

test('the PC proves it knows a paired phone, and tells strangers nothing secret', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-'));
  const link = new LinkHub({ dataDir: dir, downloadsDir: dir });
  link.data.phones['phone-1'] = { token: 'secret' };
  const remote = new RemoteServer({ port: 17777 });
  remote.bridgeReply = (id, n) => link.bridgeReply(id, n);
  await remote.listen();
  try {
    const ask = (q) => fetch(`http://127.0.0.1:${remote.port}/bridge?${q}`).then(r => r.json());
    const nonce = 'ab'.repeat(16);
    const ok = await ask(`id=phone-1&n=${nonce}`);
    assert.strictEqual(ok.pcId, link.data.pcId);
    assert.strictEqual(ok.proof, crypto.createHmac('sha256', 'secret').update('bridge:' + nonce).digest('hex'));
    for (const q of [`id=other&n=${nonce}`, `id=__proto__&n=${nonce}`, 'id=phone-1&n=short', '']) {
      const r = await ask(q);
      assert.strictEqual(r.proof, undefined);
      assert.ok(!JSON.stringify(r).includes('secret'));
    }
  } finally { remote.shutdown(); fs.rmSync(dir, { recursive: true, force: true }); }
});
