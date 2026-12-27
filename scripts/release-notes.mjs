import fs from 'node:fs';
import assert from 'node:assert/strict';
import {releaseTitles,releaseNotes} from '../renderer/release.mjs';

const {version}=JSON.parse(fs.readFileSync('package.json','utf8'));
const entry=fs.readFileSync('CHANGELOG.md','utf8').replaceAll('\r\n','\n').split('\n# ')[0];
const [heading,...lines]=entry.trim().split('\n');
const title=releaseTitles[version];
assert(title?.startsWith(`Bliss ${version} — `),'Give this release a name');
assert.equal(heading,`# ${title}`);
const body=lines.join('\n').trim();
const plain=body.replace(/^### (.+)\n\n/gm,'$1\n').replace(/^- /gm,'• ')
  .replace(/^---\n\n/m,'').replaceAll('**','').replaceAll('` `',' · ').replaceAll('`','');
assert.equal(plain,releaseNotes[version],'Check the in-app release notes');
if(process.argv.includes('--write')){
  fs.writeFileSync('dist/release-notes.txt',body);
}
console.log(title);
