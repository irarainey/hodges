param([Parameter(Mandatory)][string]$Zip)
$ErrorActionPreference = 'Stop'
$archive = (Resolve-Path -LiteralPath $Zip).Path
$scratch = [IO.Directory]::CreateDirectory((Join-Path ([IO.Path]::GetTempPath()) ('hodges-package-' + [guid]::NewGuid())))
try {
  & tar.exe -xf $archive -C $scratch.FullName
  if ($LASTEXITCODE) { throw 'Could not extract the portable package.' }
  if (Get-ChildItem -LiteralPath $scratch.FullName -Recurse -Filter 'MicrosoftEdgeWebview2Setup.exe') {
    throw 'Only Inno Setup should include the WebView2 bootstrapper.'
  }
  foreach ($old in 'Hodges.cmd', 'bin\launcher.exe', 'bin\hodges.exe') {
    if (Test-Path -LiteralPath (Join-Path $scratch.FullName $old)) {
      throw "Unexpected extra ZIP launcher: $old."
    }
  }
  Add-Type -Namespace HodgesSmoke -Name Icons -MemberDefinition @'
    [System.Runtime.InteropServices.DllImport("shell32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
    public static extern uint ExtractIconEx(string file, int index, IntPtr large, IntPtr small, uint count);
'@
  foreach ($file in 'hodges.exe', 'bin\bun.exe') {
    $path = Join-Path $scratch.FullName $file
    $info = [Diagnostics.FileVersionInfo]::GetVersionInfo($path)
    if ($info.FileDescription -ne 'Hodges' -or $info.ProductName -ne 'Hodges') {
      throw "Unexpected Windows taskbar name for $file."
    }
    $icons = [HodgesSmoke.Icons]::ExtractIconEx($path, -1, [IntPtr]::Zero, [IntPtr]::Zero, 0)
    if (($file -eq 'hodges.exe') -ne ($icons -gt 0)) {
      throw "Unexpected portable icon for $file."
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
