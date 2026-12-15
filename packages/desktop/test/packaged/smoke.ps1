param([Parameter(Mandatory)][string]$Zip)
$ErrorActionPreference = 'Stop'
$archive = (Resolve-Path -LiteralPath $Zip).Path
$scratch = [IO.Directory]::CreateDirectory((Join-Path ([IO.Path]::GetTempPath()) ('hodges-package-' + [guid]::NewGuid())))
try {
  & tar.exe -xf $archive -C $scratch.FullName
  if ($LASTEXITCODE) { throw 'Could not extract the portable package.' }
  foreach ($file in 'launcher.exe', 'bun.exe') {
    $info = [Diagnostics.FileVersionInfo]::GetVersionInfo((Join-Path $scratch.FullName "bin\$file"))
    if ($info.FileDescription -ne 'Hodges' -or $info.ProductName -ne 'Hodges') {
      throw "Unexpected Windows taskbar name for $file."
    }
  }
  & (Join-Path $PSScriptRoot 'drive-workspace.ps1') -Bundle $scratch.FullName
  # Never start an authenticated SDK against GitHub: replace it only in this disposable copy.
  $sdk = Join-Path $scratch.FullName 'Resources\app\bun\node_modules\@microsoft\copilot-sdk'
  [IO.Directory]::Move($sdk, (Join-Path $scratch.FullName 'real-sdk'))
  $null = [IO.Directory]::CreateDirectory($sdk)
  [IO.File]::WriteAllText((Join-Path $sdk 'package.json'), '{"type":"module","exports":"./index.mjs"}')
  [IO.File]::Copy((Join-Path $PSScriptRoot 'fixture-github-sdk.mjs'), (Join-Path $sdk 'index.mjs'))
  & (Join-Path $PSScriptRoot 'drive-workspace.ps1') -Bundle $scratch.FullName -GitHub
} finally {
  $scratch.Delete($true)
}
