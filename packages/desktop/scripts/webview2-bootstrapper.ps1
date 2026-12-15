param([Parameter(Mandatory)][string]$Destination)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

Invoke-WebRequest -UseBasicParsing -Uri 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' `
  -OutFile $Destination -TimeoutSec 90
$signature = Get-AuthenticodeSignature -LiteralPath $Destination
if ($signature.Status -ne 'Valid' -or
    $signature.SignerCertificate.GetNameInfo('SimpleName', $false) -ne 'Microsoft Corporation') {
  throw 'The WebView2 bootstrapper does not have a valid Microsoft signature.'
}
