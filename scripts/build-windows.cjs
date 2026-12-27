const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { version, build } = require('../package.json');
const csc = path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
const run = (exe, args) => execFileSync(exe, args, {stdio:'inherit', windowsHide:true});
const app = 'dist/win-unpacked';
function sign(file) {
  if(!process.env.BLISS_SIGNER_SHA256) {
    if(process.env.GITHUB_ACTIONS==='true' && process.env.BLISS_RELEASE==='true') throw Error('Missing signing configuration');
    return;
  }
  run(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile','-NonInteractive','-File',path.resolve('scripts/sign.ps1'),path.resolve(file)]);
}
const name = 'Bliss-Setup-' + version + '.exe';
const zip = 'dist/Bliss.zip';
// Reuse the multi-resolution Windows icon produced from the window's PNG.
const icon = path.resolve('dist/.icon-ico/icon.ico');
if (!fs.existsSync(icon)) throw Error('Missing Bliss Windows icon');
const { owner, repo } = build.publish;
fs.writeFileSync(app + '/resources/app-update.yml',
  `provider: github\nowner: ${owner}\nrepo: ${repo}\nupdaterCacheDirName: bliss-updater\n`);
function compile(output, ...options) {
  run(csc, ['/nologo','/optimize+','/platform:x64','/codepage:65001',
    '/r:System.IO.Compression.dll','/r:System.IO.Compression.FileSystem.dll',
    '/out:' + path.resolve(output), ...options, path.resolve('scripts/BlissSetup.cs')]);
}
compile(app + '/Uninstall.exe', '/target:winexe','/define:REMOVE','/win32icon:' + icon);
sign(app+'/Bliss.exe');
sign(app+'/Uninstall.exe');
compile('dist/pack.exe','/define:PACK');
fs.rmSync(zip, {force:true});
try {
  run('dist/pack.exe',[app,zip]);
  compile('dist/' + name,'/target:winexe','/win32icon:' + icon,'/resource:' + path.resolve(zip) + ',Bliss.zip');
} finally {
  fs.rmSync(zip, {force:true});
  fs.rmSync('dist/pack.exe', {force:true});
}
sign('dist/'+name);
const bytes = fs.readFileSync('dist/' + name);
const sha512 = crypto.createHash('sha512').update(bytes).digest('base64');
fs.writeFileSync('dist/latest.yml', `version: ${version}
files:
  - url: ${name}
    sha512: ${sha512}
    size: ${bytes.length}
path: ${name}
sha512: ${sha512}
releaseDate: '${new Date().toISOString()}'
`);
