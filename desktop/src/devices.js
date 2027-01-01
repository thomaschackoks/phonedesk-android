// Phone-side operations over adb.
const KEYS = {
  home: 'KEYCODE_HOME', back: 'KEYCODE_BACK', recents: 'KEYCODE_APP_SWITCH', power: 'KEYCODE_POWER',
  volup: 'KEYCODE_VOLUME_UP', voldown: 'KEYCODE_VOLUME_DOWN', mute: 'KEYCODE_VOLUME_MUTE',
  playpause: 'KEYCODE_MEDIA_PLAY_PAUSE', next: 'KEYCODE_MEDIA_NEXT', prev: 'KEYCODE_MEDIA_PREVIOUS',
  wake: 'KEYCODE_WAKEUP', sleep: 'KEYCODE_SLEEP', camera: 'KEYCODE_CAMERA', assist: 'KEYCODE_ASSIST'
};

const BRIDGE_PORT = 47824; // must match Discovery.BRIDGE_PORT in the phone app

class Devices {
  constructor(tools) { this.tools = tools; }

  async list() {
    const out = await this.tools.adbRun(['devices', '-l'], 15000);
    const devices = [];
    for (const line of out.split(/\r?\n/)) {
      const m = line.match(/^(\S+)\s+(device|unauthorized|offline|authorizing|no permissions)\b(.*)$/);
      if (!m || line.startsWith('List of')) continue;
      const [, serial, state, rest] = m;
      const model = (rest.match(/model:(\S+)/) || [])[1];
      const d = {
        serial, state,
        model: model ? model.replace(/_/g, ' ') : serial,
        wireless: /:\d+$/.test(serial) || serial.includes('._adb-tls-connect.')
      };
      if (state === 'device') Object.assign(d, await this.info(serial).catch(() => ({})));
      devices.push(d);
    }
    return devices;
  }

  async info(serial) {
    const sh = (cmd) => this.tools.adbRun(['-s', serial, 'shell', cmd], 8000).then(s => s.trim());
    const [props, battery] = await Promise.all([
      sh('getprop ro.product.manufacturer; getprop ro.product.model; getprop ro.build.version.release; getprop ro.build.version.sdk'),
      sh('dumpsys battery | grep -E "level|AC powered|USB powered"').catch(() => '')
    ]);
    const [maker, model, android, sdk] = props.split(/\r?\n/).map(s => s.trim());
    const level = (battery.match(/level:\s*(\d+)/) || [])[1];
    const charging = /powered:\s*true/.test(battery);
    return {
      maker: cap(maker), model: model || serial, android, sdk: Number(sdk) || 0,
      battery: level ? Number(level) : null, charging
    };
  }

  async ip(serial) {
    const out = await this.tools.adbRun(['-s', serial, 'shell', 'ip -f inet addr show wlan0'], 8000);
    return (out.match(/inet\s+(\d+\.\d+\.\d+\.\d+)/) || [])[1] || null;
  }

  // USB device -> Wi-Fi (classic tcpip method, works on any Android version).
  async toWifi(serial) {
    const ip = await this.ip(serial);
    if (!ip) throw new Error('Phone is not on Wi-Fi. Connect it to the same Wi-Fi as this PC.');
    await this.tools.adbRun(['-s', serial, 'tcpip', '5555'], 15000);
    await sleep(1500);
    const out = await this.tools.adbRun(['connect', `${ip}:5555`], 15000);
    if (!/connected/i.test(out)) throw new Error(out.trim());
    return `${ip}:5555`;
  }

  // Android 11+ wireless debugging: pair with code, then connect.
  async pair(hostPort, code) {
    const out = await this.tools.adbRun(['pair', hostPort.trim(), String(code).trim()], 20000);
    if (!/success/i.test(out)) throw new Error(out.trim() || 'Pairing failed');
    return out.trim();
  }

  async connect(hostPort) {
    const hp = hostPort.trim().includes(':') ? hostPort.trim() : hostPort.trim() + ':5555';
    const out = await this.tools.adbRun(['connect', hp], 20000);
    if (!/connected to|already connected/i.test(out)) throw new Error(out.trim() || 'Could not connect');
    return out.trim();
  }

  /**
   * A way to the PC that a phone VPN can't cut off: every phone with debugging on gets a door at
   * 127.0.0.1:BRIDGE_PORT that leads through adb (cable or Wireless debugging) to PhoneDesk on this PC.
   * Safe to repeat; adb forgets the door whenever the phone disconnects.
   */
  async openBridges(port) {
    const out = await this.tools.adbRun(['devices'], 15000);
    const ready = out.split(/\r?\n/).map(l => (l.match(/^(\S+)\s+device\b/) || [])[1]).filter(Boolean);
    await Promise.all(ready.map(s => this.tools.adbRun(['-s', s, 'reverse', `tcp:${BRIDGE_PORT}`, `tcp:${port}`], 8000).catch(() => {})));
    return ready;
  }

  disconnect(serial) { return this.tools.adbRun(['disconnect', serial], 10000); }

  key(serial, name) {
    const code = KEYS[name] || name;
    return this.tools.adbRun(['-s', serial, 'shell', 'input', 'keyevent', code], 8000);
  }

  shell(serial, cmd) { return this.tools.adbRun(['-s', serial, 'shell', cmd], 15000); }

  notifications(serial) { return this.shell(serial, 'cmd statusbar expand-notifications'); }
  quickSettings(serial) { return this.shell(serial, 'cmd statusbar expand-settings'); }
  collapse(serial) { return this.shell(serial, 'cmd statusbar collapse'); }

  async screenshot(serial) {
    return this.tools.adbBuffer(['-s', serial, 'exec-out', 'screencap', '-p'], 20000);
  }

  install(serial, apk) { return this.tools.adbRun(['-s', serial, 'install', '-r', apk], 300000); }

  push(serial, file) { return this.tools.adbRun(['-s', serial, 'push', file, '/sdcard/Download/'], 600000); }

  // Settings that make Android show a desktop (taskbar + windows) on extra displays.
  async prepareDesktop(serial) {
    const cmds = [
      'settings put global enable_freeform_support 1',
      'settings put global force_resizable_activities 1',
      'settings put global force_desktop_mode_on_external_displays 1',
      'settings put global enable_non_resizable_multi_window 1'
    ];
    for (const c of cmds) await this.shell(serial, c).catch(() => {});
    return true;
  }

  async apps(serial) {
    // scrcpy --list-apps gives real app names; fall back to package names.
    try {
      const out = await this.tools.run(this.tools.scrcpy, ['-s', serial, '--list-apps'], 30000);
      const apps = [];
      for (const line of out.split(/\r?\n/)) {
        const m = line.match(/^\s*([*-])\s+(.+?)\s{2,}([\w.]+)\s*$/);
        if (m) apps.push({ name: m[2].trim(), pkg: m[3], system: m[1] === '*' });
      }
      if (apps.length) return apps.sort((a, b) => a.system - b.system || a.name.localeCompare(b.name));
    } catch (e) {}
    const out = await this.shell(serial, 'pm list packages -3');
    return out.split(/\r?\n/).map(l => l.replace('package:', '').trim()).filter(Boolean)
      .map(pkg => ({ name: prettyPkg(pkg), pkg, system: false }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }
}

function prettyPkg(pkg) {
  const last = pkg.split('.').filter(p => !['com', 'org', 'android', 'app', 'apps', 'mobile'].includes(p)).pop() || pkg;
  return cap(last);
}
function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

module.exports = { Devices, KEYS };
