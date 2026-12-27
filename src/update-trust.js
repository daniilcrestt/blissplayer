'use strict';
const {execFile}=require('node:child_process');
const path=require('node:path');
const {promisify}=require('node:util');
const crypto=require('node:crypto');
const fs=require('node:fs');
async function verifyUpdate(file,expected,sha512) {
  if (!/^[a-f0-9]{64}$/.test(expected) || !path.isAbsolute(file)||path.extname(file).toLowerCase()!=='.exe'||!sha512)
    throw Error('Missing update trust configuration');
  const digest=crypto.createHash('sha512');
  for await (const chunk of fs.createReadStream(file)) digest.update(chunk);
  if (digest.digest('base64')!==sha512) throw Error('Update checksum mismatch');
  const command=`$ErrorActionPreference='Stop'
    $s=Get-AuthenticodeSignature -LiteralPath $env:BLISS_UPDATE_PATH
    if($s.Status -ne 'Valid' -or !$s.TimeStamperCertificate){exit 1}
    [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($s.SignerCertificate.RawData)).Replace('-','')`;
  const {stdout}=await promisify(execFile)(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile','-NonInteractive','-Command',command],
    {env:{SystemRoot:process.env.SystemRoot,BLISS_UPDATE_PATH:file},timeout:30000,windowsHide:true});
  if(stdout.trim().toLowerCase()!==expected) throw Error('Update signer mismatch');
}
module.exports={verifyUpdate};
