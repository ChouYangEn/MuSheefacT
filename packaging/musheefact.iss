; MuSheefacT Windows installer (Inno Setup 6.7). Built by packaging\build.ps1, which stages the files:
;   {#StageDir}\python\                  CPython 3.11 (python-build-standalone; *.pdb, include\, libs\ removed)
;                                        + the runtime packages (Flask, Pillow, jsonschema ...) in Lib\site-packages
;   {#StageDir}\app\                     app.py, launcher.pyw, mst\, static\ (+ vendor\: VexFlow, jsPDF), data\,
;                                        schemas\, docs\MST-SPEC.md, config.default.json, packaging\musheefact.ico
;   {#StageDir}\THIRD-PARTY-NOTICES.txt
; Per-user install without administrator rights ({localappdata}\Programs\MuSheefacT by default).
; Uninstalling removes the program and what MuSheefacT wrote to %LOCALAPPDATA%\MuSheefacT (settings, cache,
; logs ...); the library (Documents\MuSheefacT\library) is kept unless the user says otherwise.
; MUSHEEFACT_LOCAL / MST_DOCUMENTS_DIR (mst/config.py) are honoured here too, so a test install never touches
; the real folders. /NOSHORTCUTS (or /NOICONS) creates no Start menu / desktop shortcut.

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif
#ifndef NumVersion
  #define NumVersion "0.0.0"
#endif
#ifndef StageDir
  #define StageDir "_build\stage"
#endif
#ifndef OutDir
  #define OutDir "dist"
#endif
#ifndef IslDir
  #define IslDir "_build\isl"
#endif
#ifndef IconFile
  #define IconFile "musheefact.ico"
#endif

[Setup]
AppId={{ECDCC1D8-47D8-4890-A5CC-6397C9C2DBD7}
AppName=MuSheefacT
AppVersion={#AppVersion}
AppVerName=MuSheefacT {#AppVersion}
AppPublisher=ChouYangEn
AppPublisherURL=https://github.com/ChouYangEn/MuSheefacT
AppSupportURL=https://github.com/ChouYangEn/MuSheefacT/issues
AppUpdatesURL=https://github.com/ChouYangEn/MuSheefacT/releases
VersionInfoVersion={#NumVersion}
VersionInfoDescription=MuSheefacT 安裝程式
DefaultDirName={autopf}\MuSheefacT
DefaultGroupName=MuSheefacT
DisableProgramGroupPage=yes
UsePreviousAppDir=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputDir={#OutDir}
OutputBaseFilename=MuSheefacT-Setup-{#AppVersion}
SetupIconFile={#IconFile}
UninstallDisplayIcon={app}\app\packaging\musheefact.ico
UninstallDisplayName=MuSheefacT {#AppVersion}
Compression=lzma2/ultra64
SolidCompression=yes
LZMAUseSeparateProcess=yes
WizardStyle=modern
ShowLanguageDialog=no
; running copies are stopped in PrepareToInstall / InitializeUninstall (launcher.pyw --stop)
CloseApplications=no
RestartApplications=no

[Languages]
Name: "zhtw"; MessagesFile: "{#IslDir}\ChineseTraditional.isl"

[Messages]
; messages newer than the unofficial Traditional Chinese translation
zhtw.RetryCancelSelectAction=選擇要怎麼做
zhtw.RetryCancelRetry=重試(&T)
zhtw.RetryCancelCancel=取消
zhtw.FinishedLabel=MuSheefacT 已安裝完成，不需要網路就能使用（編輯、驗證、五線譜／簡譜／吉他譜、播放練習、匯出）。%n%n曲庫在「文件\MuSheefacT\library」。%n%n「讀圖」（用 AI 把樂譜照片轉成文字）需要另外安裝 Claude Code 並登入，安裝版沒有內建這個元件；做法見 GitHub 上的 README「下載安裝」。

[CustomMessages]
zhtw.LaunchApp=啟動 MuSheefacT
zhtw.ShortcutComment=MuSheefacT：樂譜工作台（五線譜、簡譜、吉他譜）
zhtw.AskDeleteLibrary=要一併刪除曲庫（你存的樂譜）嗎？%n%n%1%n%n建議選「否」保留，日後重新安裝可以直接使用。
zhtw.LibraryKept=你的樂譜仍保留在：%n%1

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[InstallDelete]
; an upgrade replaces the program files completely (settings and the library are elsewhere)
Type: filesandordirs; Name: "{app}\app"
Type: filesandordirs; Name: "{app}\python"

[Files]
Source: "{#StageDir}\python\*"; DestDir: "{app}\python"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#StageDir}\app\*"; DestDir: "{app}\app"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#StageDir}\THIRD-PARTY-NOTICES.txt"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\MuSheefacT"; Filename: "{app}\python\pythonw.exe"; Parameters: """{app}\app\launcher.pyw"""; \
  WorkingDir: "{app}\app"; IconFilename: "{app}\app\packaging\musheefact.ico"; Comment: "{cm:ShortcutComment}"; \
  Check: WantShortcuts
Name: "{autodesktop}\MuSheefacT"; Filename: "{app}\python\pythonw.exe"; Parameters: """{app}\app\launcher.pyw"""; \
  WorkingDir: "{app}\app"; IconFilename: "{app}\app\packaging\musheefact.ico"; Comment: "{cm:ShortcutComment}"; \
  Tasks: desktopicon; Check: WantShortcuts

[Run]
Filename: "{app}\python\pythonw.exe"; Parameters: """{app}\app\launcher.pyw"""; WorkingDir: "{app}\app"; \
  Description: "{cm:LaunchApp}"; Flags: postinstall nowait skipifsilent

[UninstallDelete]
; files Python writes at run time (__pycache__ ...)
Type: filesandordirs; Name: "{app}\app"
Type: filesandordirs; Name: "{app}\python"
Type: dirifempty; Name: "{app}"

[Code]
{ /NOSHORTCUTS or /NOICONS on the command line: no Start menu / desktop shortcut (test installs). }
function WantShortcuts(): Boolean;
var
  I: Integer;
begin
  Result := True;
  for I := 1 to ParamCount do
    if (CompareText(ParamStr(I), '/NOSHORTCUTS') = 0) or (CompareText(ParamStr(I), '/NOICONS') = 0) then
      Result := False;
end;

{ %LOCALAPPDATA%\MuSheefacT, or MUSHEEFACT_LOCAL (mst/config.py local_dir()) }
function LocalDir(): String;
begin
  Result := Trim(GetEnv('MUSHEEFACT_LOCAL'));
  if Result = '' then
    Result := ExpandConstant('{localappdata}') + '\MuSheefacT';
end;

{ Documents\MuSheefacT\library (Documents: MST_DOCUMENTS_DIR in tests); a custom paths.library in
  config.local.json is not asked about - it is the user's own folder. }
function DefaultLibraryDir(): String;
var
  Docs: String;
begin
  Docs := Trim(GetEnv('MST_DOCUMENTS_DIR'));
  if Docs = '' then
    Docs := ExpandConstant('{userdocs}');
  Result := Docs + '\MuSheefacT\library';
end;

{ Ask a running MuSheefacT (launcher.pyw writes its port, token and PIDs into LocalDir\run) to quit. }
procedure StopApp(AppDir: String);
var
  Py, Launcher: String;
  Code: Integer;
begin
  Py := AppDir + '\python\python.exe';
  Launcher := AppDir + '\app\launcher.pyw';
  if FileExists(Py) and FileExists(Launcher) and FileExists(LocalDir() + '\run\launcher.json') then begin
    if not Exec(Py, '-I "' + Launcher + '" --stop', AppDir + '\app', SW_HIDE, ewWaitUntilTerminated, Code) then
      Log('launcher --stop could not start');
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  StopApp(ExpandConstant('{app}'));
end;

function InitializeUninstall(): Boolean;
begin
  Result := True;
  StopApp(ExpandConstant('{app}'));
end;

procedure RemoveTree(P: String);
var
  Code: Integer;
begin
  if (P = '') or not DirExists(P) then
    exit;
  Exec(ExpandConstant('{cmd}'), '/c rd /s /q "\\?\' + P + '"', '', SW_HIDE, ewWaitUntilTerminated, Code);
  if DirExists(P) then
    DelTree(P, True, True, True);
end;

{ Only what MuSheefacT itself creates in LocalDir, and only when that folder is named MuSheefacT.
  The adjuster's backups (cache\backups: earlier copies of the library index / config) go only together
  with the library. }
procedure DeleteLocalData(KeepBackups: Boolean);
var
  D: String;
  FindRec: TFindRec;
begin
  D := LocalDir();
  if CompareText(ExtractFileName(RemoveBackslashUnlessRoot(D)), 'MuSheefacT') <> 0 then begin
    Log('not removing ' + D + ': the folder is not named MuSheefacT');
    exit;
  end;
  if KeepBackups then begin
    if FindFirst(D + '\cache\*', FindRec) then begin
      try
        repeat
          if (FindRec.Name <> '.') and (FindRec.Name <> '..') and (CompareText(FindRec.Name, 'backups') <> 0) then begin
            if FindRec.Attributes and FILE_ATTRIBUTE_DIRECTORY <> 0 then
              RemoveTree(D + '\cache\' + FindRec.Name)
            else
              DeleteFile(D + '\cache\' + FindRec.Name);
          end;
        until not FindNext(FindRec);
      finally
        FindClose(FindRec);
      end;
    end;
    RemoveDir(D + '\cache');
  end else
    RemoveTree(D + '\cache');
  RemoveTree(D + '\logs');
  RemoveTree(D + '\run');
  RemoveTree(D + '\ai-packages');
  RemoveDir(D + '\exports');  { only when empty: exported files are the user's }
  DeleteFile(D + '\config.local.json');
  DeleteFile(D + '\config.local.json.tmp');
  RemoveDir(D);
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  Lib: String;
  DeleteLib: Boolean;
begin
  if CurUninstallStep = usPostUninstall then begin
    Lib := DefaultLibraryDir();
    DeleteLib := False;
    if DirExists(Lib) and not UninstallSilent() then begin
      if SuppressibleMsgBox(FmtMessage(CustomMessage('AskDeleteLibrary'), [Lib]), mbConfirmation,
                            MB_YESNO or MB_DEFBUTTON2, IDNO) = IDYES then
        DeleteLib := True
      else
        MsgBox(FmtMessage(CustomMessage('LibraryKept'), [Lib]), mbInformation, MB_OK);
    end;
    DeleteLocalData(not DeleteLib);
    if DeleteLib then begin
      DelTree(Lib, True, True, True);
      RemoveDir(ExtractFileDir(Lib));
    end;
  end;
end;
