[Setup]
AppId={#WindowsAppId}
AppName={#Product}
AppVersion={#ProductVersion}
AppPublisher={#Product}
VersionInfoVersion={#GetVersionNumbersString(AppSource + "\" + Product + ".exe")}
DefaultDirName={userpf}\{#Product}
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
SetupIconFile=..\resources\icon.ico
UninstallDisplayName={#Product}
UninstallDisplayIcon={app}\{#Product}.exe
SolidCompression=yes

[Files]
Source: "{#AppSource}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{userprograms}\{#Product}"; Filename: "{app}\{#Product}.exe"; AppUserModelID: "{#WindowsAppId}"
