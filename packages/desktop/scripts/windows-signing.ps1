param(
  [Parameter(Mandatory, ParameterSetName='Local')][string]$Product,
  [Parameter(Mandatory, ParameterSetName='Release')][switch]$Certum,
  [Parameter(ParameterSetName='Release')][switch]$VerifyOnly,
  [Parameter(Mandatory, ValueFromRemainingArguments)][string[]]$Files
)
$ErrorActionPreference = 'Stop'

$bin = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\bin'
$hostArch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
$signTool = Get-ChildItem -LiteralPath $bin -Directory -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -match '^\d+\.\d+\.\d+\.\d+$' } |
  Sort-Object { [version]$_.Name } -Descending |
  ForEach-Object { Join-Path $_.FullName "$hostArch\signtool.exe" } |
  Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } |
  Select-Object -First 1
if (-not $signTool) { throw 'Install the Windows 10/11 SDK Signing Tools to build the Windows packages.' }

$now = Get-Date
$certs = Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert |
  Where-Object { $_.HasPrivateKey -and $_.NotBefore -le $now -and $_.NotAfter -gt $now }
if ($Certum) {
  $thumbprint = $env:HODGES_SIGNING_THUMBPRINT
  $cert = $certs | Where-Object {
    $_.Thumbprint -eq $thumbprint -and $_.Issuer -like 'CN=Certum Code Signing *'
  }
  if (!$cert) {
    throw 'No valid matching Certum code-signing certificate with a private key in CurrentUser\My.'
  }
} else {
  $subject = "CN=$Product Local"
  $cert = $certs |
    Where-Object { $_.Subject -eq $subject -and $_.Issuer -eq $subject } |
    Sort-Object NotAfter -Descending | Select-Object -First 1
  if (!$cert) {
    $cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject $subject `
      -CertStoreLocation Cert:\CurrentUser\My -KeyExportPolicy NonExportable `
      -KeyAlgorithm RSA -KeyLength 2048 -HashAlgorithm SHA256 -NotAfter $now.AddYears(3)
  }
}

if (!$VerifyOnly) {
  $options = @('sign', '/fd', 'SHA256', '/s', 'My', '/sha1', $cert.Thumbprint)
  if ($Certum) {
    $options += @('/tr', 'http://time.certum.pl/', '/td', 'SHA256')
  }
  & $signTool @options @Files
  if ($LASTEXITCODE -ne 0) { throw 'SignTool signing or timestamping failed.' }
}

if ($Certum) {
  & $signTool verify /pa /tw /q @Files
  if ($LASTEXITCODE -ne 0) { throw 'SignTool signature or timestamp verification failed.' }
  foreach ($file in $Files) {
    $signature = Get-AuthenticodeSignature -LiteralPath $file
    if ($signature.Status -ne 'Valid' -or !$signature.TimeStamperCertificate -or
        $signature.SignerCertificate.Thumbprint -ne $cert.Thumbprint) {
      throw "Expected a valid timestamped signature from the selected certificate on $file."
    }
  }
}
