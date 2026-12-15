#if Ver < 0x06060000
  #error The Hodges installer requires Inno Setup 6.6 or later.
#endif

[Setup]
AppId={#WindowsAppId}
AppName={#Product}
AppVersion={#ProductVersion}
AppPublisher={#Product}
VersionInfoVersion={#ProductVersion}
DefaultDirName={userpf}\{#Product}
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
SetupIconFile=..\resources\icon.ico
DisableWelcomePage=no
WizardStyle=modern dynamic polar
WizardImageFile=..\resources\wizard-welcome.png
WizardSmallImageFile=..\resources\wizard-header.png
WizardImageBackColor=#eaf2f8
WizardImageBackColorDynamicDark=#203043
UninstallDisplayName={#Product}
UninstallDisplayIcon={app}\bin\launcher.exe
SolidCompression=yes

[Files]
Source: "{#WebView2Setup}"; Flags: dontcopy
Source: "{#AppSource}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{userprograms}\{#Product}"; Filename: "{app}\bin\launcher.exe"; WorkingDir: "{app}\bin"; AppUserModelID: "{#WindowsAppId}"

[Code]
const
  UninstallKey = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{#WindowsAppId}_is1';
  ElevatedSetupMessage = '{#Product} installs for your Windows account. Close Setup and open it again without using "Run as administrator".';
  WebView2Key = 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';
  WebView2Required = 'Hodges needs the Microsoft Edge WebView2 Runtime. Install the Evergreen Runtime, then try again. For offline PCs, use Microsoft''s Evergreen Standalone Installer.';

var
  MaintenancePage: TInputOptionWizardPage;
  InstalledDir: String;
  UninstallerStarted: Boolean;

function HasWebView2Version(Root: Integer): Boolean;
var
  Value: String;
  Version: Int64;
begin
  Result := RegQueryStringValue(Root, WebView2Key, 'pv', Value) and
    StrToVersion(Value, Version) and (Version > 0);
end;

function HasWebView2: Boolean;
begin
  Result := HasWebView2Version(HKCU64) or HasWebView2Version(HKLM32);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ExitCode: Integer;
  Progress: TOutputMarqueeProgressWizardPage;
begin
  Result := '';
  if HasWebView2 then Exit;
  Result := WebView2Required;
  if WizardSilent then begin
    Log(Result);
    Exit;
  end;
  if SuppressibleMsgBox('Hodges needs the Microsoft Edge WebView2 Runtime to display its window.' + #13#10#13#10 +
    'Run Microsoft''s Evergreen installer now? It needs an internet connection to download the runtime.',
    mbConfirmation, MB_YESNO or MB_DEFBUTTON2, IDNO) <> IDYES then Exit;

  Progress := CreateOutputMarqueeProgressPage('Installing WebView2',
    'Microsoft is downloading and installing the Evergreen Runtime.');
  Progress.Show;
  try
    Progress.Animate;
    ExtractTemporaryFile('MicrosoftEdgeWebview2Setup.exe');
    if not Exec(ExpandConstant('{tmp}\MicrosoftEdgeWebview2Setup.exe'), '/silent /install', '',
      SW_SHOWNORMAL, ewWaitUntilTerminated, ExitCode) then begin
      Result := 'Could not start Microsoft''s installer. ' + WebView2Required;
      Exit;
    end;
  finally
    Progress.Hide;
  end;
  if HasWebView2 then Result := ''
  else Result := 'WebView2 installation did not finish. ' + WebView2Required;
end;

function InitializeSetup: Boolean;
var
  Version: String;
begin
  { Per-user install paths and the registered uninstaller must not be used with an elevated token. }
  Result := not IsAdmin;
  if not Result then begin
    Log(ElevatedSetupMessage);
    if not WizardSilent then
      SuppressibleMsgBox(ElevatedSetupMessage, mbError, MB_OK, IDOK);
  end else if RegQueryStringValue(HKCU64, UninstallKey, 'DisplayVersion', Version) and
    (Copy(Version, 1, 2) = '1.') then begin
    Result := False;
    SuppressibleMsgBox('Uninstall Hodges 1.x first, then run Setup again. Your saved data is not removed.', mbError, MB_OK, IDOK);
  end;
end;

function FindSameVersionInstall(var Dir: String): Boolean;
var
  Version: String;
begin
  Result :=
    RegQueryStringValue(HKCU64, UninstallKey, 'DisplayVersion', Version) and
    (Version = '{#ProductVersion}') and
    RegQueryStringValue(HKCU64, UninstallKey, 'Inno Setup: App Path', Dir) and
    (Dir <> '');
end;

procedure InitializeWizard;
begin
  if WizardSilent or not FindSameVersionInstall(InstalledDir) then
    Exit;
  MaintenancePage := CreateInputOptionPage(wpWelcome,
    'Repair or remove {#Product}',
    '{#Product} {#ProductVersion} is already installed for this Windows account.',
    'Repair restores missing or damaged application files. Remove opens the uninstaller for confirmation. ' +
    'Both options keep your settings, credentials and saved reviews.', True, False);
  MaintenancePage.Add('&Repair {#Product}');
  MaintenancePage.Add('Re&move {#Product}');
  MaintenancePage.SelectedValueIndex := 0;
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := (MaintenancePage <> nil) and (PageID = wpSelectDir);
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  Dir, Uninstaller: String;
  ErrorCode: Integer;
begin
  Result := True;
  if MaintenancePage = nil then Exit;
  if CurPageID <> MaintenancePage.ID then Exit;
  Result := False;
  if not FindSameVersionInstall(Dir) or (CompareText(Dir, InstalledDir) <> 0) then begin
    MsgBox('The installed copy has changed. Close Setup and run it again.', mbError, MB_OK);
    Exit;
  end;
  if MaintenancePage.SelectedValueIndex = 0 then begin
    WizardForm.DirEdit.Text := InstalledDir;
    Result := True;
    Exit;
  end;

  { Use only the registered Inno uninstaller in this installation, without command-line arguments. }
  RegQueryStringValue(HKCU64, UninstallKey, 'UninstallString', Uninstaller);
  Uninstaller := RemoveQuotes(Uninstaller);
  if (CompareText(ExtractFileDir(Uninstaller), InstalledDir) <> 0) or
     not WildcardMatch(Lowercase(ExtractFileName(Uninstaller)), 'unins???.exe') or
     not FileExists(Uninstaller) then begin
    MsgBox('The uninstaller could not be found. Choose Repair first, then run Setup again to remove {#Product}.', mbError, MB_OK);
    Exit;
  end;
  if not Exec(Uninstaller, '', InstalledDir, SW_SHOWNORMAL, ewNoWait, ErrorCode) then begin
    MsgBox('Could not open the uninstaller: ' + SysErrorMessage(ErrorCode), mbError, MB_OK);
    Exit;
  end;
  UninstallerStarted := True;
  WizardForm.Close;
end;

procedure CancelButtonClick(CurPageID: Integer; var Cancel, Confirm: Boolean);
begin
  if UninstallerStarted then Confirm := False;
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if (MaintenancePage <> nil) and (CurPageID = wpReady) then begin
    WizardForm.PageNameLabel.Caption := 'Ready to repair';
    WizardForm.PageDescriptionLabel.Caption := 'Setup will restore the {#Product} application files.';
    WizardForm.ReadyLabel.Caption := 'Choose Repair to reinstall {#Product} in its existing folder.';
    WizardForm.NextButton.Caption := '&Repair';
  end;
end;
