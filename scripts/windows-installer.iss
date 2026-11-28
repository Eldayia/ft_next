; Inno Setup 6 source. Build on Windows after staging the official payload:
; ISCC /DPayloadDir="C:\payload\Ft_Next" /DOutputDir="C:\release" /DAppVersion="1.2.3" scripts\windows-installer.iss
; This setup extracts only to temporary storage; the shared fresh installer
; commits to the historical root. No destructive uninstall or legacy upgrade.
; Isolated smoke: setup.exe /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /DIR="C:\temp\Ft_Next" /NOSHORTCUTS
; /DIR is resolved explicitly because CreateAppDir=no makes {app} equal {win}.
#ifndef PayloadDir
  #error PayloadDir must point to the prebuilt Windows payload.
#endif
#ifndef OutputDir
  #define OutputDir "..\release"
#endif
#ifndef AppVersion
  #error AppVersion is required.
#endif

[Setup]
AppId={{DA8434DC-0CC6-4FF8-B840-870955655A32}
AppName=Ft_Next
AppVersion={#AppVersion}
DefaultDirName={localappdata}\Ft_Next
DisableDirPage=yes
DisableProgramGroupPage=yes
CreateAppDir=no
PrivilegesRequired=lowest
ArchitecturesAllowed=x64os
ArchitecturesInstallIn64BitMode=x64os
Uninstallable=no
CreateUninstallRegKey=no
OutputDir={#OutputDir}
OutputBaseFilename=Ft_Next-v{#AppVersion}-win32-x64-setup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern

[Files]
Source: "{#PayloadDir}\*"; DestDir: "{tmp}\Ft_Next-payload"; Excludes: ".local,.local\*,.git,.git\*,.github,.github\*,.env,.env.*,.npmrc"; Flags: ignoreversion recursesubdirs createallsubdirs deleteafterinstall

[Run]
Filename: "{code:EffectiveTarget}\launch-desktop.cmd"; Description: "Lancer Ft_Next (Podman et WSL2 doivent etre configures)"; Check: not NoShortcuts; Flags: shellexec runminimized nowait postinstall skipifsilent unchecked

[Code]
function NoShortcuts(): Boolean;
var
  I: Integer;
begin
  Result := False;
  for I := 1 to ParamCount do
    if CompareText(ParamStr(I), '/NOSHORTCUTS') = 0 then
      Result := True;
end;

function EffectiveTarget(Param: String): String;
begin
  { Parameters are available in InitializeSetup. The app constant refers to
    Windows itself when CreateAppDir=no, so it must not be used here. }
  Result := ExpandConstant('{param:DIR}');
  if Result = '' then
    Result := ExpandConstant('{localappdata}\Ft_Next');
  if (Pos('"', Result) > 0) or (Pos(#13, Result) > 0) or (Pos(#10, Result) > 0) then
    RaiseException('Chemin /DIR invalide.');
  Result := RemoveBackslashUnlessRoot(ExpandFileName(Result));
end;

function InitializeSetup(): Boolean;
var
  Target: String;
  I: Integer;
begin
  { Reject the old nonstandard switch rather than silently installing at HOME. }
  for I := 1 to ParamCount do
    if (CompareText(ParamStr(I), '/TARGET') = 0) or
      (CompareText(Copy(ParamStr(I), 1, 8), '/TARGET=') = 0) then
    begin
      SuppressibleMsgBox('Parametre /TARGET non pris en charge. Utiliser /DIR="CHEMIN".',
        mbError, MB_OK, IDOK);
      Result := False;
      Exit;
    end;
  Target := EffectiveTarget('');
  Result := not DirExists(Target) and not FileExists(Target);
  if not Result then
    SuppressibleMsgBox('Cible existante refusee : ' + Target + #13#10 +
      'Utiliser la mise a jour integree. Pour une ancienne installation, arreter ' +
      'Ft_Next, sauvegarder les donnees et attendre une procedure d''adoption en place. ' +
      'Ne pas deplacer la racine, supprimer .local ou les volumes Podman. Aucun fichier ne sera ecrase.',
      mbError, MB_OK, IDOK);
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Payload, Parameters, LogDirectory, LogFile: String;
  ExitCode: Integer;
begin
  if CurStep = ssPostInstall then
  begin
    Payload := ExpandConstant('{tmp}\Ft_Next-payload');
    if ExpandConstant('{param:DIR}') <> '' then
      LogDirectory := ExtractFileDir(EffectiveTarget('')) + '\Ft_Next-InstallerLogs'
    else
      LogDirectory := ExpandConstant('{localappdata}\Ft_Next-InstallerLogs');
    if not ForceDirectories(LogDirectory) then
      RaiseException('Impossible de creer le dossier de diagnostic : ' + LogDirectory);
    LogFile := GenerateUniqueName(LogDirectory, '.log');
    Parameters := '"' + Payload + '\scripts\install-managed.mjs" --source "' +
      Payload + '" --target "' + EffectiveTarget('') +
      '" --log-file "' + LogFile + '"';
    if NoShortcuts then
      Parameters := Parameters + ' --no-shortcuts';
    if not Exec(Payload + '\runtime\node.exe', Parameters, Payload,
      SW_SHOW, ewWaitUntilTerminated, ExitCode) then
    begin
      if not FileExists(LogFile) then
        SaveStringToFile(LogFile, 'Impossible de lancer le runtime Node embarque. Code systeme : ' +
          IntToStr(ExitCode) + #13#10, False);
      RaiseException('Impossible de lancer le runtime Node embarque. Diagnostic : ' + LogFile);
    end;
    if ExitCode <> 0 then
    begin
      if not FileExists(LogFile) then
        SaveStringToFile(LogFile, 'Le runtime ou le journal CLI n''a pas pu demarrer. Code de sortie : ' +
          IntToStr(ExitCode) + #13#10, False);
      RaiseException('Installation Ft_Next refusee/echouee. Consulter le diagnostic et les chemins de recuperation : ' + LogFile);
    end;
  end;
end;
