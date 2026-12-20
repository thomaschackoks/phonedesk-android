// Builds scrcpy command lines for each mode and tracks running windows.
const EventEmitter = require('events');

const SHAPES = {
  phone: '1080x2160/440',
  tablet: '1600x2560/320',
  wide: '1920x1080/240',
  desktop1080: '1920x1080/200',
  desktop1440: '2560x1440/260'
};

function common(o) {
  const a = [];
  if (o.maxSize) a.push(`--max-size=${o.maxSize}`);
  if (o.fps) a.push(`--max-fps=${o.fps}`);
  if (o.bitrate) a.push(`--video-bit-rate=${o.bitrate}M`);
  if (o.codec && o.codec !== 'h264') a.push(`--video-codec=${o.codec}`);
  if (o.alwaysOnTop) a.push('--always-on-top');
  if (o.hidKeyboard) a.push('--keyboard=uhid');
  if (o.record) a.push(`--record=${o.record}`);
  if (o.lowLatency) a.push('--video-buffer=0', '--audio-buffer=40');
  return a;
}

function buildArgs(kind, serial, o = {}) {
  const a = ['-s', serial];
  switch (kind) {
    case 'mirror':
      a.push(...common(o));
      if (!o.audio) a.push('--no-audio');
      else if (o.audioBoth) a.push('--audio-source=playback', '--audio-dup');
      if (o.screenOff) a.push('--turn-screen-off');
      if (o.stayAwake) a.push('--stay-awake');
      a.push(`--window-title=${o.title || 'Phone'}`);
      break;
    case 'desktop':
      a.push(`--new-display=${SHAPES[o.shape] || o.shape || SHAPES.desktop1080}`);
      a.push(...common(o));
      if (!o.audio) a.push('--no-audio');
      a.push(`--window-title=${o.title || 'Phone Desktop'}`);
      break;
    case 'app':
      a.push(`--new-display=${SHAPES[o.shape] || SHAPES.phone}`);
      a.push(`--start-app=${o.pkg}`);
      a.push(...common(o));
      if (!o.audio) a.push('--no-audio');
      a.push(`--window-title=${o.title || o.pkg}`);
      break;
    case 'camera':
      a.push('--video-source=camera', `--camera-facing=${o.facing || 'back'}`);
      if (o.cameraSize) a.push(`--camera-size=${o.cameraSize}`);
      a.push(...common(Object.assign({}, o, { maxSize: o.maxSize || 1920 })));
      if (!o.audio) a.push('--no-audio');
      a.push('--no-control', `--window-title=${o.title || 'Phone Camera'}`);
      break;
    case 'audio':
      a.push('--no-video', '--no-window');
      if (o.audioBoth) a.push('--audio-source=playback', '--audio-dup');
      break;
    case 'hid':
      // Type and point on the phone with the PC's keyboard and mouse, no video.
      a.push('--no-video', '--no-audio', '--keyboard=uhid', '--mouse=uhid', `--window-title=${o.title || 'PC keyboard & mouse → Phone'}`);
      break;
    default:
      throw new Error('Unknown mode ' + kind);
  }
  return a;
}

class Sessions extends EventEmitter {
  constructor(tools) { super(); this.tools = tools; this.map = new Map(); this.virtual = new Map(); this.paused = []; this.nextId = 1; }

  start(kind, serial, opts) {
    const args = buildArgs(kind, serial, opts);
    const child = this.tools.spawnScrcpy(args);
    const id = this.nextId++;
    const s = { id, kind, serial, title: opts.title || kind, startedAt: Date.now(), args, log: [], child, opts };
    this.map.set(id, s);
    const onData = (buf) => {
      for (const line of String(buf).split(/\r?\n/)) {
        if (!line.trim()) continue;
        s.log.push(line);
        if (s.log.length > 200) s.log.shift();
        this.emit('log', { id, line });
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', (err) => { s.log.push(String(err.message)); });
    child.on('exit', (code) => {
      this.map.delete(id);
      const errors = s.log.filter(l => /ERROR|error:|Unknown option|unrecognized|not supported|requires/i.test(l)).slice(-4);
      this.emit('exit', { id, code: s.quiet ? 0 : code, errors, ranMs: Date.now() - s.startedAt });
    });
    this.emit('start', this.public(s));
    return this.public(s);
  }

  stop(id) {
    const v = this.virtual.get(id);
    if (v) { try { v.stop(); } catch (e) {} return; }
    const s = this.map.get(id);
    if (s) s.child.kill();
  }

  // Sessions that aren't scrcpy windows (the phone app's mirror window and sound), so tiles show them as running.
  addVirtual(kind, serial, title, stop) {
    const id = this.nextId++;
    const s = { id, kind, serial, title, startedAt: Date.now(), stop, cmd: 'PhoneDesk app' };
    this.virtual.set(id, s);
    const pub = { id, kind, serial, title, startedAt: s.startedAt, cmd: s.cmd };
    this.emit('start', pub);
    return pub;
  }

  endVirtual(id) {
    if (!this.virtual.delete(id)) return;
    this.emit('exit', { id, code: 0, errors: [], ranMs: 0 });
  }

  // scrcpy can't switch sound mid-stream, so windows restart with the new setting.
  // Sound-only sessions stop when sound goes off and come back when it goes on.
  setAudio(on) {
    for (const s of [...this.map.values()]) {
      const restart = ['mirror', 'desktop', 'app'].includes(s.kind) && !!s.opts.audio !== on;
      if (!restart && !(s.kind === 'audio' && !on)) continue;
      s.quiet = true; s.child.kill();
      if (s.kind === 'audio') { this.paused.push(s); continue; }
      // A new file per restart, so the recording so far isn't overwritten.
      const record = s.opts.record && s.opts.record.replace(/\.mp4$/, `-${Date.now()}.mp4`);
      this.start(s.kind, s.serial, Object.assign({}, s.opts, { audio: on, record }));
    }
    if (on) for (const s of this.paused.splice(0)) this.start(s.kind, s.serial, s.opts);
  }

  stopAll() { for (const s of this.map.values()) try { s.child.kill(); } catch (e) {} }

  list() { return [...this.map.values()].map(s => this.public(s)).concat([...this.virtual.values()].map(s => ({ id: s.id, kind: s.kind, serial: s.serial, title: s.title, startedAt: s.startedAt, cmd: s.cmd }))); }

  public(s) { return { id: s.id, kind: s.kind, serial: s.serial, title: s.title, startedAt: s.startedAt, cmd: 'scrcpy ' + s.args.join(' ') }; }
}

module.exports = { Sessions, buildArgs, SHAPES };
