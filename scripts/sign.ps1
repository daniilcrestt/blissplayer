param([Parameter(Mandatory)][string]$File)
$ErrorActionPreference='Stop'
$cert=[System.Security.Cryptography.X509Certificates.X509Certificate2]::new(
  [Convert]::FromBase64String($env:BLISS_PFX_BASE64),$env:BLISS_PFX_PASSWORD,
  [System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]::UserKeySet)
try {
  $fp=[BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($cert.RawData)).Replace('-','')
  if ($fp -ne $env:BLISS_SIGNER_SHA256) {throw 'Signer mismatch'}
  $sig=Set-AuthenticodeSignature -LiteralPath $File -Certificate $cert -HashAlgorithm SHA256 -TimestampServer 'http://timestamp.digicert.com'
  if ($sig.Status -ne 'Valid' -or !$sig.TimeStamperCertificate) {throw 'Signature or timestamp missing'}
} finally { $cert.Dispose() }
