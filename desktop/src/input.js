// Moves the PC mouse and types on the PC keyboard (Windows).
// Uses one long-running PowerShell process with a small C# helper, so there are
// no native Node modules to compile. Commands are sent one per line on stdin.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CSHARP = String.raw`
using System;
using System.Runtime.InteropServices;
public static class PD {
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public uint data, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort vk, scan; public uint flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public UNION u; }
  [DllImport("user32.dll", SetLastError=true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  static void Send(INPUT i) { SendInput(1, new INPUT[]{ i }, Marshal.SizeOf(typeof(INPUT))); }
  static INPUT M(int dx, int dy, uint data, uint flags) { var i = new INPUT(); i.type = 0; i.u.mi.dx = dx; i.u.mi.dy = dy; i.u.mi.data = data; i.u.mi.flags = flags; return i; }
  static INPUT K(ushort vk, ushort scan, uint flags) { var i = new INPUT(); i.type = 1; i.u.ki.vk = vk; i.u.ki.scan = scan; i.u.ki.flags = flags; return i; }
  public static void Move(int dx, int dy) { Send(M(dx, dy, 0, 0x0001)); }
  // x, y in 0..65535 across the primary screen
  public static void MoveAbs(int x, int y) { Send(M(x, y, 0, 0x0001 | 0x8000)); }
  public static void Down(string b) { Send(M(0, 0, 0, b == "r" ? 0x0008u : b == "m" ? 0x0020u : 0x0002u)); }
  public static void Up(string b) { Send(M(0, 0, 0, b == "r" ? 0x0010u : b == "m" ? 0x0040u : 0x0004u)); }
  public static void Click(string b) { Down(b); Up(b); }
  public static void Wheel(int dy) { Send(M(0, 0, (uint)dy, 0x0800)); }
  public static void HWheel(int dx) { Send(M(0, 0, (uint)dx, 0x1000)); }
  public static void Text(string s) {
    foreach (char c in s) { Send(K(0, (ushort)c, 0x0004)); Send(K(0, (ushort)c, 0x0004 | 0x0002)); }
  }
  public static void Key(ushort vk, bool down) { Send(K(vk, 0, (uint)(down ? 0 : 0x0002) | (IsExt(vk) ? 0x0001u : 0u))); }
  static bool IsExt(ushort vk) { return (vk >= 0x21 && vk <= 0x2E) || vk == 0x5B || vk == 0x5C; }
  public static void Tap(ushort vk) { Key(vk, true); Key(vk, false); }
}
`;

const SCRIPT = `
$ErrorActionPreference = 'Continue'
Add-Type -TypeDefinition @'
${CSHARP}
'@
[Console]::Out.WriteLine('ready')
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($line -eq $null) { break }
  try {
    $p = $line.Split(' ', 2)
    $c = $p[0]; $arg = if ($p.Length -gt 1) { $p[1] } else { '' }
    switch ($c) {
      'm'  { $xy = $arg.Split(' '); [PD]::Move([int]$xy[0], [int]$xy[1]) }
      'a'  { $xy = $arg.Split(' '); [PD]::MoveAbs([int]$xy[0], [int]$xy[1]) }
      'c'  { [PD]::Click($arg) }
      'dc' { [PD]::Click('l'); [PD]::Click('l') }
      'd'  { [PD]::Down($arg) }
      'u'  { [PD]::Up($arg) }
      'w'  { [PD]::Wheel([int]$arg) }
      'hw' { [PD]::HWheel([int]$arg) }
      't'  { [PD]::Text([System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($arg))) }
      'k'  { [PD]::Tap([uint16]$arg) }
      'kd' { [PD]::Key([uint16]$arg, $true) }
      'ku' { [PD]::Key([uint16]$arg, $false) }
      'combo' { $vks = $arg.Split('+') | ForEach-Object { [uint16]$_ }; foreach ($v in $vks) { [PD]::Key($v, $true) }; [array]::Reverse($vks); foreach ($v in $vks) { [PD]::Key($v, $false) } }
    }
  } catch { [Console]::Error.WriteLine($_.Exception.Message) }
}
`;

// Virtual-key codes the phone remote can send by name.
const VK = {
  enter: 0x0D, backspace: 0x08, tab: 0x09, esc: 0x1B, space: 0x20, del: 0x2E,
  left: 0x25, up: 0x26, right: 0x27, down: 0x28, home: 0x24, end: 0x23, pgup: 0x21, pgdn: 0x22,
  win: 0x5B, ctrl: 0x11, alt: 0x12, shift: 0x10,
  volup: 0xAF, voldown: 0xAE, mute: 0xAD, playpause: 0xB3, next: 0xB0, prev: 0xB1,
  f5: 0x74, f11: 0x79, c: 0x43, v: 0x56, z: 0x5A, x: 0x58, a: 0x41, d: 0x44, l: 0x4C
};
const COMBOS = {
  copy: [VK.ctrl, VK.c], paste: [VK.ctrl, VK.v], undo: [VK.ctrl, VK.z], cut: [VK.ctrl, VK.x], selectall: [VK.ctrl, VK.a],
  alttab: [VK.alt, VK.tab], desktop: [VK.win, VK.d], lock: [VK.win, VK.l], taskview: [VK.win, VK.tab], close: [VK.alt, 0x73]
};

class InputInjector {
  constructor() { this.proc = null; this.ready = false; this.supported = process.platform === 'win32'; }

  start() {
    if (!this.supported || this.proc) return;
    // Run the helper from a script file so stdin stays free for commands.
    const file = path.join(os.tmpdir(), 'phonedesk-input.ps1');
    fs.writeFileSync(file, SCRIPT.replace(/\r?\n/g, '\r\n'), 'utf8');
    this.proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc.stdout.on('data', d => { if (String(d).includes('ready')) this.ready = true; });
    this.proc.stderr.on('data', d => console.error('[input]', String(d).trim()));
    this.proc.on('exit', () => { this.proc = null; this.ready = false; });
  }

  stop() { if (this.proc) { try { this.proc.stdin.end(); this.proc.kill(); } catch (e) {} this.proc = null; } }

  send(line) { if (this.proc) this.proc.stdin.write(line + '\r\n'); }

  // Messages from the phone page.
  handle(msg) {
    if (!this.supported) return;
    if (!this.proc) this.start();
    const n = (v) => Math.round(Number(v) || 0);
    switch (msg.t) {
      case 'move': if (msg.dx || msg.dy) this.send(`m ${n(msg.dx)} ${n(msg.dy)}`); break;
      case 'abs': this.send(`a ${clamp(n(msg.x * 65535), 0, 65535)} ${clamp(n(msg.y * 65535), 0, 65535)}`); break;
      case 'click': this.send(`c ${btn(msg.b)}`); break;
      case 'dbl': this.send('dc'); break;
      case 'down': this.send(`d ${btn(msg.b)}`); break;
      case 'up': this.send(`u ${btn(msg.b)}`); break;
      case 'scroll':
        if (msg.dy) this.send(`w ${n(msg.dy)}`);
        if (msg.dx) this.send(`hw ${n(msg.dx)}`);
        break;
      case 'text': if (msg.s) this.send('t ' + Buffer.from(String(msg.s).slice(0, 2000), 'utf8').toString('base64')); break;
      case 'key': if (has(VK, msg.k)) this.send(`k ${VK[msg.k]}`); break;
      case 'combo': if (has(COMBOS, msg.k)) this.send('combo ' + COMBOS[msg.k].join('+')); break;
    }
  }
}

function has(o, k) { return typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k); }
function btn(b) { return b === 'r' ? 'r' : b === 'm' ? 'm' : 'l'; }
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

module.exports = { InputInjector, VK, COMBOS, SCRIPT };
