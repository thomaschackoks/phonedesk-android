// Windows blocks phones from finding the PC unless the firewall allows PhoneDesk on the current network.
// The installer adds the rule; this checks it (older installs allowed "Private" networks only, but home Wi-Fi is
// often labelled "Public") and, with the person's OK, repairs it.
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { app, dialog } = require('electron');

function run(cmd, args) {
  return new Promise((resolve) => execFile(cmd, args, { windowsHide: true, timeout: 60000 }, (err, out) => resolve({ err, out: String(out || '') })));
}

async function ruleIsGood() {
  const { err, out } = await run('netsh', ['advfirewall', 'firewall', 'show', 'rule', 'name=PhoneDesk', 'verbose']);
  if (err || /No rules match/i.test(out)) return false;
  const profiles = (/^\s*Profiles:\s*(.+)$/mi.exec(out) || [])[1] || '';
  return /public|any|all/i.test(profiles);
}

async function ensure(win) {
  // The MSIX manifest installs the private-network discovery rules.
  if (process.platform !== 'win32' || !app.isPackaged || process.windowsStore) return;
  const flag = path.join(app.getPath('userData'), 'firewall-asked.json');
  let asked = {};
  try { asked = JSON.parse(fs.readFileSync(flag, 'utf8')); } catch (e) {}
  if (asked.version === app.getVersion()) return;
  if (await ruleIsGood()) return;
  const r = await dialog.showMessageBox(win || undefined, {
    type: 'question', buttons: ['Allow', 'Not now'], defaultId: 0, cancelId: 1,
    title: 'PhoneDesk',
    message: 'Let your phone find this PC?',
    detail: 'Windows may be blocking PhoneDesk on this Wi-Fi. Allow it for devices on your own network. Windows will ask for permission.'
  });
  try { fs.writeFileSync(flag, JSON.stringify({ version: app.getVersion() })); } catch (e) {}
  if (r.response !== 0) return;
  // A small script run once with administrator rights (Windows shows its own permission prompt).
  const bat = path.join(app.getPath('temp'), 'phonedesk-firewall.cmd');
  const exe = process.execPath.replace(/"/g, '');
  fs.writeFileSync(bat, '@echo off\r\nnetsh advfirewall firewall delete rule name="PhoneDesk"\r\nnetsh advfirewall firewall add rule name="PhoneDesk" dir=in action=allow program="' + exe + '" enable=yes profile=any remoteip=localsubnet\r\n');
  await run('powershell', ['-NoProfile', '-Command', "Start-Process -FilePath '" + bat.replace(/'/g, "''") + "' -Verb RunAs -Wait -WindowStyle Hidden"]);
  try { fs.unlinkSync(bat); } catch (e) {}
}

module.exports = { ensure, ruleIsGood };
