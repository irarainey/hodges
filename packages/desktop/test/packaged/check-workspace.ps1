# Runs inside the smoke driver's disposable profile and offline fixture.
function Select-Item([string]$name) {
  $element = Wait-For $name { Find-Element $name }
  $element.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern).Select()
}
$setupLink = Wait-For 'full signed-out welcome' { Find-Element 'Set up Hodges' }
$port = [int](Get-Content -LiteralPath (Join-Path $scratch.FullName 'HodgesElectrobun\workspace-port'))
$origin = "http://127.0.0.1:$port"
$asset = Invoke-WebRequest -UseBasicParsing -Uri "$origin/index.html"
if ($asset.Headers['Content-Security-Policy'] -ne 'frame-ancestors views://desktop') { throw 'Unexpected UI embedding policy.' }
foreach ($path in '/api/status','/credentials.bin','/workspace.sqlite') {
  try { $null = Invoke-WebRequest -UseBasicParsing -Uri "$origin$path"; throw 'A non-asset request succeeded.' }
  catch [Net.WebException] { if ([int]$_.Exception.Response.StatusCode -ne 404) { throw } }
}
$minimise = Find-Element 'Minimise'
if (!$minimise) { throw 'The Hodges title bar is missing.' }
$bounds = $minimise.Current.BoundingRectangle
if ($bounds.Top - $root.Current.BoundingRectangle.Top -ge $bounds.Height / 2) {
  throw 'A native caption occupies the space above the Hodges title bar.'
}
$state = $root.GetCurrentPattern([Windows.Automation.WindowPattern]::Pattern)
Click-Button 'Maximise or restore'
$null = Wait-For 'Hodges maximise button' { $state.Current.WindowVisualState -eq 'Maximized' }
Click-Button 'Maximise or restore'
$null = Wait-For 'Hodges restore button' { $state.Current.WindowVisualState -eq 'Normal' }
# A second host must not acquire the same profile until this window closes.
& (Join-Path $bin 'bun.exe') -e "const db=new (require('node:sqlite').DatabaseSync)(process.argv[1]); try {db.exec('BEGIN EXCLUSIVE'); process.exitCode=1} catch(e) {if(e.errcode!==5) throw e} finally {db.close()}" (Join-Path $scratch.FullName 'HodgesElectrobun\instance.sqlite')
if ($LASTEXITCODE -ne 0) { throw 'Profile writer lock did not exclude a second host.' }
Click-Button 'Minimise'
$null = Wait-For 'minimised workspace' { $state.Current.WindowVisualState -eq 'Minimized' }
$second = [Diagnostics.Process]::Start($launcher.StartInfo)
try {
  if (!$second.WaitForExit(15000) -or $second.ExitCode -ne 0) {
    throw 'Launching Hodges again did not exit cleanly.'
  }
  $null = Wait-For 'original workspace restored by a second launch' {
    !$windowProcess.HasExited -and $state.Current.WindowVisualState -eq 'Normal'
  }
} finally {
  if (!$second.HasExited) {
    foreach ($child in (Get-CimInstance Win32_Process -Filter "ParentProcessId = $($second.Id)")) {
      Stop-Process -Id $child.ProcessId -Force
    }
    if (!$second.HasExited) { Stop-Process -Id $second.Id -Force }
  }
  $second.Dispose()
}
$setupLink.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
if ($GitHub) {
  Select-Item 'Use GitHub Copilot'
  Click-Button 'Sign in'
  $null = Wait-For 'device challenge' { Find-Element $fixture.userCode }
  Click-Button 'Cancel'
  Select-Item 'Use GitHub Copilot'
  Click-Button 'Sign in'
  Click-Button 'Continue to repositories'
  Set-Field 'Repository URL' 'https://github.com/example/trial'
  Click-Button 'Connect repository'
  Click-Button 'Open workspace'
  $null = Wait-For 'open PRs using fresh device credentials' { Find-Element 'Allow slower reads' }
  Close-Workspace -UsingCaption
  Open-Workspace
  $null = Wait-For 'repository restored after device sign-in' { Find-Element 'Allow slower reads' }
  Close-Workspace
  Write-Output 'Full device sign-in, cancellation, repository access and restart passed offline.'
  return
}
Select-Item 'Use another model provider'
$combo = Wait-For 'provider selector' {
  $root.FindFirst([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.PropertyCondition]::new(
    [Windows.Automation.AutomationElement]::ControlTypeProperty, [Windows.Automation.ControlType]::ComboBox))
}
$choice = Wait-For 'OpenAI or compatible' {
  $expand = $combo.GetCurrentPattern([Windows.Automation.ExpandCollapsePattern]::Pattern)
  if ($expand.Current.ExpandCollapseState -eq 'Collapsed') { $expand.Expand() }
  Find-Element 'OpenAI or compatible'
}
$choice.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern).Select()
Set-Field 'Base URL' $fixture.endpoint
Set-Field 'Default model or deployment ID' $fixture.model
Set-Field 'API key (only if your endpoint requires one)' $fixture.key
Click-Button 'Connect provider'
Click-Button 'Continue to repositories'
Set-Field 'Repository URL' 'https://github.com/example/trial'
Set-Field 'GitHub fine-grained token' $fixture.token
Click-Button 'Connect repository'
Click-Button 'Open workspace'
Click-Button 'Allow slower reads'
if ((Read-ProviderLine) -ne 'authenticated review') { throw 'Expected an authenticated file assessment.' }
$children = @(Get-WorkspaceRuntime)
if (!$children.Count) { throw 'The packaged SDK did not start a review runtime.' }
Click-Button 'Cancel review: whole pull request'
$null = Wait-For 'cancelled SDK process to exit' { !@($children | Where-Object { !$_.HasExited }).Count }
Click-Button 'Review all files: whole pull request'
$null = Wait-For 'whole-PR overview from the packaged SDK' { Find-Element 'Repository reads now have thirty seconds to complete.' }
Close-Workspace
$vault = [IO.File]::ReadAllBytes((Join-Path $scratch.FullName 'HodgesElectrobun\credentials.bin'))
if (!$vault.Length -or [Text.Encoding]::UTF8.GetString($vault).Contains($fixture.key) -or [Text.Encoding]::UTF8.GetString($vault).Contains($fixture.token)) { throw 'Expected an encrypted desktop profile.' }
[IO.File]::WriteAllText((Join-Path $scratch.FullName 'deny-model'), '')
Open-Workspace
Click-Button 'Allow slower reads'
$null = Wait-For 'restored whole-PR review' { Find-Element 'Repository reads now have thirty seconds to complete.' }
Click-Button 'Rewrite overview: PR overview'
$null = Wait-For 'visible error on a denied model request' {
  Find-Element 'Could not generate the review. Retry or check your account connection.'
}
Close-Workspace
Write-Output 'Full setup, repository access, review cancellation, whole-PR review, restart and provider failure passed.'
