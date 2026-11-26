param(
    [Parameter(Mandatory)][string]$Product,
    [Parameter(Mandatory)][string]$OutputDirectory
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
if (-not $signTool) { throw 'Install the Windows 10/11 SDK Signing Tools to build the local APPX or portable ZIP.' }

$subject = "CN=$Product Local"
$now = Get-Date
$cert = Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert |
    Where-Object { $_.Subject -eq $subject -and $_.Issuer -eq $subject -and $_.HasPrivateKey -and $_.NotBefore -le $now -and $_.NotAfter -gt $now } |
    Sort-Object NotAfter -Descending | Select-Object -First 1
if (-not $cert) {
    $cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject $subject `
        -CertStoreLocation Cert:\CurrentUser\My -KeyExportPolicy NonExportable `
        -KeyAlgorithm RSA -KeyLength 2048 -HashAlgorithm SHA256 -NotAfter $now.AddYears(3)
}

[void][IO.Directory]::CreateDirectory($OutputDirectory)
$publicCert = Join-Path $OutputDirectory "$Product-Local.cer"
Export-Certificate -Cert $cert -FilePath $publicCert -Type CERT -Force | Out-Null
@{ thumbprint = $cert.Thumbprint; publisher = $cert.Subject; signTool = $signTool } | ConvertTo-Json -Compress
