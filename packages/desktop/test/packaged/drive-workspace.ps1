param(
  [Parameter(Mandatory)][string]$Bundle,
  [string]$ProfileParent = [IO.Path]::GetTempPath(),
  [switch]$GitHub
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$bin = Join-Path $Bundle 'bin'
$scratch = [IO.Directory]::CreateDirectory((Join-Path $ProfileParent ("hodges-workspace-" + [guid]::NewGuid().ToString('N'))))
# Unlike LocalAppData, TEMP may grant its owner access only to immediate children.
# Propagate the test user's rights before WebView2 creates its nested cache.
$acl = $scratch.GetAccessControl()
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'))
$scratch.SetAccessControl($acl)
$appData = $env:LOCALAPPDATA
$launcher = $null
$windowProcess = $null
$provider = $null
$testConfig = Join-Path $bin 'bunfig.toml'
$ownsConfig = $false

function Wait-For($description, [scriptblock]$probe) {
  $until = [DateTime]::UtcNow.AddSeconds(65)
  do {
    $result = & $probe
    if ($result) { return $result }
    Start-Sleep -Milliseconds 100
  } while ([DateTime]::UtcNow -lt $until)
  throw "Timed out waiting for $description."
}

function Find-Element([string]$name) {
  $condition = [Windows.Automation.PropertyCondition]::new(
    [Windows.Automation.AutomationElement]::NameProperty, $name)
  $root.FindFirst([Windows.Automation.TreeScope]::Descendants, $condition)
}

function Click-Button([string]$name) {
  $label = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, $name)
  $type = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty, [Windows.Automation.ControlType]::Button)
  $condition = [Windows.Automation.AndCondition]::new($label, $type)
  $button = Wait-For $name {
    $element = $root.FindFirst([Windows.Automation.TreeScope]::Descendants, $condition)
    if ($element -and $element.Current.IsEnabled) { $element }
  }
  $pattern = $null
  if ($button.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) { $pattern.Invoke() }
  elseif ($button.TryGetCurrentPattern([Windows.Automation.TogglePattern]::Pattern, [ref]$pattern)) { $pattern.Toggle() }
  elseif ($button.TryGetCurrentPattern([Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$pattern)) {
    if ($pattern.Current.ExpandCollapseState -eq 'Expanded') { $pattern.Collapse() } else { $pattern.Expand() }
  } else { throw "Button does not expose a supported automation pattern: $name" }
}

function Set-Field([string]$name, [string]$value) {
  $label = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, $name)
  $edit = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty, [Windows.Automation.ControlType]::Edit)
  $condition = [Windows.Automation.AndCondition]::new($label, $edit)
  $field = Wait-For $name { $root.FindFirst([Windows.Automation.TreeScope]::Descendants, $condition) }
  $field.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue($value)
}

function Read-ProviderLine {
  $line = $provider.StandardOutput.ReadLineAsync()
  if (!$line.Wait(60000)) { throw 'Timed out waiting for fixture provider.' }
  if (!$line.Result) { throw 'Fixture provider stopped.' }
  return $line.Result
}

function Get-WorkspaceRuntime {
  $prefix = (Resolve-Path -LiteralPath $Bundle).Path + '\Resources\app\bun\node_modules\@microsoft\copilot-sdk-win32-x64\'
  foreach ($child in (Get-CimInstance Win32_Process -Filter "Name = 'copilot-runtime.exe' OR Name = 'copilot-launcher.exe'")) {
    if (!$child.ExecutablePath) { continue }
    $path = $child.ExecutablePath -replace '^\\\\\?\\', ''
    if ($path.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { Get-Process -Id $child.ProcessId -ErrorAction SilentlyContinue }
  }
}

function Open-Workspace {
  $launch = [Diagnostics.ProcessStartInfo]::new()
  $launch.FileName = Join-Path $Bundle 'hodges.exe'
  $launch.WorkingDirectory = $Bundle
  if (!(Test-Path -LiteralPath $launch.FileName)) {
    $launch.FileName = Join-Path $bin 'launcher.exe'
    $launch.WorkingDirectory = $bin
  }
  $launch.UseShellExecute = $false
  $launch.RedirectStandardOutput = $true
  $launch.RedirectStandardError = $true
  $launch.EnvironmentVariables['HODGES_FIXTURE_ORIGIN'] = ([Uri]$fixture.endpoint).GetLeftPart('Authority')
  $launch.EnvironmentVariables['HODGES_FIXTURE_AUTH_HASH'] = $fixture.authHash
  $launch.EnvironmentVariables['WEBVIEW2_USER_DATA_FOLDER'] = Join-Path $scratch.FullName 'browser'
  if ($GitHub) {
    $launch.EnvironmentVariables['GITHUB_CLIENT_ID'] = 'hodges-offline-test'
    $launch.EnvironmentVariables['HODGES_FIXTURE_GITHUB'] = '1'
    $launch.EnvironmentVariables['HODGES_FIXTURE_MODEL'] = $fixture.model
    $launch.EnvironmentVariables['HODGES_FIXTURE_PATH'] = $fixture.path
    [IO.File]::Delete((Join-Path $scratch.FullName 'offline-sdk-ready'))
  }
  $launch.EnvironmentVariables['HTTPS_PROXY'] = 'http://127.0.0.1:1'
  $launch.EnvironmentVariables['NO_PROXY'] = '127.0.0.1,localhost'
  $ready = Join-Path $scratch.FullName 'fixture-ready'
  [IO.File]::Delete($ready)
  $script:launcher = [Diagnostics.Process]::Start($launch)
  $script:stdout = $launcher.StandardOutput.ReadToEndAsync()
  $script:stderr = $launcher.StandardError.ReadToEndAsync()
  $script:windowProcess = Wait-For 'workspace window' {
    if ($launcher.HasExited) { throw 'Hodges exited before its window was ready.' }
    $children = Get-CimInstance Win32_Process -Filter "ParentProcessId = $($launcher.Id)"
    foreach ($id in @($launcher.Id) + @($children.ProcessId)) {
      if (!$id) { continue }
      $candidate = Get-Process -Id $id -ErrorAction SilentlyContinue
      if ($candidate.MainWindowTitle -eq 'Hodges') { return $candidate }
    }
  }
  $script:root = [Windows.Automation.AutomationElement]::FromHandle($windowProcess.MainWindowHandle)
  $null = Wait-For 'isolated repository transport before any read' { Test-Path -LiteralPath $ready }
  if ($GitHub) { $null = Wait-For 'offline SDK boundary before sign-in' { Test-Path -LiteralPath (Join-Path $scratch.FullName 'offline-sdk-ready') } }
}

function Close-Workspace([switch]$UsingCaption) {
  if ($UsingCaption) { Click-Button 'Close' }
  elseif (!$windowProcess.CloseMainWindow()) { throw 'Could not close the workspace window.' }
  if (!$launcher.WaitForExit(15000)) { throw 'Window close did not stop the host.' }
  foreach ($pipe in @($stdout, $stderr)) {
    if (!$pipe.Wait(5000)) { throw 'Launcher output pipe did not close.' }
    foreach ($private in @($fixture.key,$fixture.token,$fixture.device,$fixture.refresh,$fixture.userCode,$fixture.path,'Allow slower reads')) {
      if ($pipe.Result.Contains($private)) { throw 'Private fixture data appeared in native process output.' }
    }
  }
  $script:windowProcess = $null
  $script:launcher = $null
}

try {
  $env:LOCALAPPDATA = $scratch.FullName
  $info = [Diagnostics.ProcessStartInfo]::new()
  $info.FileName = Join-Path $bin 'bun.exe'
  $info.Arguments = '"' + (Join-Path $PSScriptRoot 'fixture-provider.mjs') + '"'
  $info.UseShellExecute = $false
  $info.RedirectStandardOutput = $true
  $info.CreateNoWindow = $true
  $provider = [Diagnostics.Process]::Start($info)
  $fixture = (Read-ProviderLine) | ConvertFrom-Json
  $config = [IO.File]::Open($testConfig, 'CreateNew', 'Write', 'None')
  $ownsConfig = $true
  try {
    $module = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot 'fixture-transport.mjs')).Path
    $bytes = [Text.Encoding]::UTF8.GetBytes('preload = [' + (ConvertTo-Json -Compress $module) + ']')
    $config.Write($bytes, 0, $bytes.Length)
  } finally { $config.Dispose() }
  Open-Workspace
  . (Join-Path $PSScriptRoot 'check-workspace.ps1')
} finally {
  $env:LOCALAPPDATA = $appData
  try {
    if ($windowProcess -and !$windowProcess.HasExited) { $null = $windowProcess.CloseMainWindow() }
    if ($launcher -and !$launcher.WaitForExit(5000)) {
      if ($windowProcess -and !$windowProcess.HasExited) { Stop-Process -Id $windowProcess.Id -Force }
      if (!$launcher.HasExited) { Stop-Process -Id $launcher.Id -Force }
      throw 'Workspace did not shut down cleanly.'
    }
  } finally {
    if ($provider -and !$provider.HasExited) { Stop-Process -Id $provider.Id -Force }
    if ($ownsConfig) { [IO.File]::Delete($testConfig) }
    # WebView2 releases its profile locks shortly after its owner exits.
    $null = Wait-For 'disposable browser profile to close' {
      try { $scratch.Delete($true); $true } catch [IO.IOException] { $false }
    }
  }
}
