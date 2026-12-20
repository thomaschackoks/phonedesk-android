// Locates, downloads and runs scrcpy + adb.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, execFile } = require('child_process');

const IS_WIN = process.platform === 'win32';
const EXE = IS_WIN ? '.exe' : '';

class Tools {
  constructor(userDataDir) {
    this.toolsDir = path.join(userDataDir, 'tools');
    fs.mkdirSync(this.toolsDir, { recursive: true });
    this.scrcpy = null;
    this.adb = null;
    this.version = null;
  }

  // Find scrcpy/adb in our tools folder first, then on PATH.
  async locate() {
    const found = findFile(this.toolsDir, 'scrcpy' + EXE, 3);
    if (found) {
      this.scrcpy = found;
      const adbBeside = path.join(path.dirname(found), 'adb' + EXE);
      this.adb = fs.existsSync(adbBeside) ? adbBeside : await which('adb');
    } else {
      this.scrcpy = await which('scrcpy');
      this.adb = await which('adb');
    }
    this.version = null;
    if (this.scrcpy) {
      try {
        const out = await this.run(this.scrcpy, ['--version'], 8000);
        const m = out.match(/scrcpy\s+v?([\d.]+)/i);
        this.version = m ? m[1] : 'unknown';
      } catch (e) { this.version = 'unknown'; }
    }
    return this.status();
  }

  status() {
    return { scrcpy: this.scrcpy, adb: this.adb, version: this.version, ready: !!(this.scrcpy && this.adb) };
  }

  // Download the latest scrcpy release for Windows from GitHub and unzip it.
  async install(onProgress) {
    if (!IS_WIN) throw new Error(process.platform === 'darwin' ? 'On a Mac, install scrcpy with Homebrew: open Terminal and run “brew install scrcpy”, then click check again.' : 'Install scrcpy with your package manager (for example “sudo apt install scrcpy”), then click check again.');
    onProgress({ stage: 'Checking latest scrcpy release…', pct: 0 });
    const rel = await (await fetch('https://api.github.com/repos/Genymobile/scrcpy/releases/latest', {
      headers: { 'User-Agent': 'PhoneDesk', Accept: 'application/vnd.github+json' }
    })).json();
    const want = process.arch === 'arm64' ? /win.*arm64.*\.zip$/i : /win64.*\.zip$/i;
    const asset = (rel.assets || []).find(a => want.test(a.name)) || (rel.assets || []).find(a => /win64.*\.zip$/i.test(a.name));
    if (!asset) throw new Error('Could not find a Windows build in the latest scrcpy release.');

    const zipPath = path.join(this.toolsDir, asset.name);
    const res = await fetch(asset.browser_download_url, { headers: { 'User-Agent': 'PhoneDesk' } });
    if (!res.ok) throw new Error('Download failed: HTTP ' + res.status);
    const total = Number(res.headers.get('content-length')) || asset.size || 0;
    const file = fs.createWriteStream(zipPath);
    let got = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      got += value.length;
      file.write(Buffer.from(value));
      if (total) onProgress({ stage: `Downloading ${rel.tag_name}…`, pct: Math.round((got / total) * 90) });
    }
    await new Promise(r => file.end(r));

    onProgress({ stage: 'Unpacking…', pct: 92 });
    const dest = path.join(this.toolsDir, rel.tag_name || 'scrcpy');
    await this.run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${dest.replace(/'/g, "''")}' -Force`], 120000);
    try { fs.unlinkSync(zipPath); } catch (e) {}
    onProgress({ stage: 'Done', pct: 100 });
    return this.locate();
  }

  env() {
    // scrcpy uses the ADB variable to pick which adb to run, so both use the same server.
    // ADB_MDNS_OPENSCREEN: use adb's built-in network discovery (needed for QR pairing, no Bonjour required).
    return Object.assign({}, process.env, { ADB_MDNS_OPENSCREEN: '1' }, this.adb ? { ADB: this.adb } : {});
  }

  run(cmd, args, timeout = 20000) {
    return new Promise((resolve, reject) => {
      execFile(cmd, args, { timeout, env: this.env(), windowsHide: true, maxBuffer: 32 * 1024 * 1024 },
        (err, stdout, stderr) => {
          const out = (stdout || '') + (stderr || '');
          if (err && !out) return reject(err);
          if (err && err.killed) return reject(new Error('Timed out: ' + path.basename(cmd) + ' ' + args.join(' ')));
          resolve(out);
        });
    });
  }

  adbRun(args, timeout) {
    if (!this.adb) return Promise.reject(new Error('adb not found. Run setup first.'));
    return this.run(this.adb, args, timeout);
  }

  adbBuffer(args, timeout = 20000) {
    return new Promise((resolve, reject) => {
      execFile(this.adb, args, { timeout, env: this.env(), windowsHide: true, encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 },
        (err, stdout) => err ? reject(err) : resolve(stdout));
    });
  }

  spawnScrcpy(args) {
    if (!this.scrcpy) throw new Error('scrcpy not found. Run setup first.');
    return spawn(this.scrcpy, args, { env: this.env(), windowsHide: true, cwd: path.dirname(this.scrcpy) });
  }
}

function findFile(dir, name, depth) {
  if (depth < 0 || !fs.existsSync(dir)) return null;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return null; }
  for (const e of entries) if (e.isFile() && e.name.toLowerCase() === name.toLowerCase()) return path.join(dir, e.name);
  // Prefer the newest version folder.
  const dirs = entries.filter(e => e.isDirectory()).map(e => e.name).sort().reverse();
  for (const d of dirs) {
    const f = findFile(path.join(dir, d), name, depth - 1);
    if (f) return f;
  }
  return null;
}

function which(bin) {
  return new Promise(resolve => {
    execFile(IS_WIN ? 'where' : 'which', [bin], { windowsHide: true }, (err, stdout) => {
      if (err) return resolve(null);
      const first = String(stdout).split(/\r?\n/).map(s => s.trim()).find(Boolean);
      resolve(first || null);
    });
  });
}

// True when version a (like "1.2.48") is newer than b.
function isNewer(a, b) {
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

module.exports = { Tools, isNewer };
