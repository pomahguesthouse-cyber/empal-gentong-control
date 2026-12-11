; Installer server cabang MAREM FLOW (Windows 10/11 64-bit).
; Nama internal (AppId, folder EmpalGentong, service EmpalGentong*)
; sengaja tidak diganti supaya instalasi lama ter-upgrade di tempat.
; Dibangun oleh desktop/scripts/build-windows.ps1:
;   ISCC /DAppVersion=0.1.0 /DStageDir=desktop\build\stage desktop\installer\empal-gentong.iss

#ifndef AppVersion
  #define AppVersion "0.1.0"
#endif
#ifndef StageDir
  #define StageDir "..\build\stage"
#endif

#define AppName "MAREM FLOW Server Cabang"
#define DataDir "{commonappdata}\EmpalGentong"

[Setup]
AppId={{6E3B2C1A-4F7D-4E8B-9C2A-3D5F0E6A7B21}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher=MAREM FLOW
DefaultDirName={autopf}\EmpalGentong
DefaultGroupName=MAREM FLOW
UsePreviousGroup=no
DisableProgramGroupPage=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputBaseFilename=MaremFlow-ServerCabang-Setup-{#AppVersion}
SetupIconFile=marem.ico
WizardImageFile=wizard-besar.bmp
WizardSmallImageFile=wizard-kecil.bmp
UninstallDisplayIcon={app}\app\MaremFlow.exe
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
UninstallDisplayName={#AppName}
CloseApplications=force
CloseApplicationsFilter=MaremFlow.exe,EmpalGentong.exe
RestartApplications=no
SetupLogging=yes

[Languages]
; Indonesian.isl tidak ikut paket resmi Inno Setup; teks halaman buatan sendiri sudah berbahasa Indonesia.
Name: "en"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "lan"; Description: "Izinkan PC/tablet lain di jaringan WiFi cabang membuka aplikasi (buka port di firewall)"
Name: "desktopicon"; Description: "Buat ikon di desktop"
; Hanya saat pemasangan pertama. Menu bisa diubah/ditambah nanti dari aplikasi.
Name: "menu"; Description: "Isi daftar menu contoh Empal Gentong (128 menu, bisa diubah nanti)"; Flags: unchecked; Check: not SudahTerpasang

[Files]
Source: "{#StageDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[InstallDelete]
; Shortcut lama bernama "Empal Gentong" (sebelum ganti nama ke MAREM FLOW).
Type: filesandordirs; Name: "{commonprograms}\Empal Gentong"
Type: files; Name: "{autodesktop}\Empal Gentong.lnk"
Type: files; Name: "{commonstartup}\Empal Gentong (ikon tray).lnk"
Type: files; Name: "{app}\Buka Empal Gentong.url"
; Aplikasi jendela lama (sebelum bernama MaremFlow.exe).
Type: files; Name: "{app}\app\EmpalGentong.exe"

[INI]
Filename: "{app}\Buka MAREM FLOW.url"; Section: "InternetShortcut"; Key: "URL"; String: "http://localhost:{code:GetPort}/"

[Icons]
; Aplikasi jendela sendiri (Tauri + WebView2). Shortcut browser tetap ada sebagai cadangan.
Name: "{group}\MAREM FLOW"; Filename: "{app}\app\MaremFlow.exe"; WorkingDir: "{app}\app"
Name: "{group}\Buka di browser"; Filename: "{app}\Buka MAREM FLOW.url"
Name: "{group}\Folder backup"; Filename: "{#DataDir}\backups"
Name: "{autodesktop}\MAREM FLOW"; Filename: "{app}\app\MaremFlow.exe"; WorkingDir: "{app}\app"; Tasks: desktopicon
; Ikon tray (status server, backup, dll.) menyala otomatis saat pengguna Windows login.
Name: "{commonstartup}\MAREM FLOW (ikon tray)"; Filename: "{app}\app\MaremFlow.exe"; Parameters: "--tray"; WorkingDir: "{app}\app"; Check: AdaWebView2

[Run]
; Nyalakan ikon tray langsung (tanpa menunggu login berikutnya), sebagai pengguna yang login.
Filename: "{app}\app\MaremFlow.exe"; Parameters: "--tray"; WorkingDir: "{app}\app"; Flags: nowait runasoriginaluser; Check: AdaWebView2
Filename: "{app}\app\MaremFlow.exe"; WorkingDir: "{app}\app"; Description: "Buka aplikasi sekarang"; Flags: postinstall nowait skipifsilent runasoriginaluser; Check: AdaWebView2
Filename: "{app}\Buka MAREM FLOW.url"; Description: "Buka aplikasi di browser"; Flags: postinstall shellexec nowait skipifsilent runasoriginaluser; Check: not AdaWebView2

[UninstallRun]
Filename: "{sys}\taskkill.exe"; Parameters: "/F /IM MaremFlow.exe"; Flags: runhidden waituntilterminated; RunOnceId: "TutupAplikasi"
Filename: "{app}\egc-server.exe"; Parameters: "uninstall-services"; Flags: runhidden waituntilterminated; RunOnceId: "UninstallServices"

[UninstallDelete]
Type: files; Name: "{app}\Buka MAREM FLOW.url"
Type: files; Name: "{app}\winsw\EmpalGentongServer.xml"

[Code]
{ WebView2 Runtime bawaan Windows 11 dan sebagian besar Windows 10. }
function AdaWebView2(): Boolean;
var
  V: String;
  K: String;
begin
  K := 'SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';
  Result := (RegQueryStringValue(HKLM, K, 'pv', V) and (V <> '') and (V <> '0.0.0.0')) or
            (RegQueryStringValue(HKCU, 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', V) and (V <> '') and (V <> '0.0.0.0'));
end;

var
  CabangPage: TInputQueryWizardPage;
  OwnerPage: TInputQueryWizardPage;
  PortPage: TInputQueryWizardPage;

function DataDirPath(): String;
begin
  Result := ExpandConstant('{#DataDir}');
end;

function SudahTerpasang(): Boolean;
begin
  Result := FileExists(DataDirPath() + '\config.json');
end;

function GetPort(Param: String): String;
var
  S: String;
  A: AnsiString;
  P: Integer;
begin
  Result := '8080';
  if SudahTerpasang() then begin
    { Ambil port dari config.json yang sudah ada (cukup cari "port": angka). }
    if LoadStringFromFile(DataDirPath() + '\config.json', A) then begin
      S := String(A);
      P := Pos('"port": ', S);
      if P > 0 then begin
        S := Copy(S, P + 8, 6);
        P := Pos(',', S);
        if P > 0 then S := Copy(S, 1, P - 1);
        Result := Trim(S);
      end;
    end;
  end else if PortPage <> nil then
    Result := Trim(PortPage.Values[0]);
end;

procedure InitializeWizard();
begin
  CabangPage := CreateInputQueryPage(wpSelectTasks,
    'Data cabang', 'Cabang yang memakai server ini',
    'Isi kode dan nama cabang. Kode dipakai di nomor struk dan nama file backup.');
  CabangPage.Add('Kode cabang (contoh: PLR1):', False);
  CabangPage.Add('Nama cabang (contoh: Cabang Plered):', False);

  OwnerPage := CreateInputQueryPage(CabangPage.ID,
    'Akun pemilik', 'Akun login pertama dengan peran owner',
    'Akun ini dipakai untuk masuk ke aplikasi dan menambah pengguna lain.');
  OwnerPage.Add('Nama lengkap:', False);
  OwnerPage.Add('Username:', False);
  OwnerPage.Add('Password (minimal 6 karakter):', True);
  OwnerPage.Add('Ulangi password:', True);
  OwnerPage.Values[1] := 'owner';

  PortPage := CreateInputQueryPage(OwnerPage.ID,
    'Port aplikasi', 'Alamat untuk membuka aplikasi',
    'Aplikasi dibuka di http://localhost:PORT. Biarkan 8080 kecuali port itu sudah dipakai program lain.');
  PortPage.Add('Port:', False);
  PortPage.Values[0] := '8080';
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := SudahTerpasang() and
    ((PageID = CabangPage.ID) or (PageID = OwnerPage.ID) or (PageID = PortPage.ID));
end;

function AdaKarakterTerlarang(S: String): Boolean;
begin
  Result := (Pos('"', S) > 0) or (Pos('%', S) > 0) or (Pos('^', S) > 0) or
            (Pos('&', S) > 0) or (Pos('|', S) > 0) or (Pos('<', S) > 0) or (Pos('>', S) > 0);
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  P: Integer;
begin
  Result := True;
  if CurPageID = CabangPage.ID then begin
    if (Length(Trim(CabangPage.Values[0])) < 2) or (Trim(CabangPage.Values[1]) = '') then begin
      MsgBox('Kode cabang (minimal 2 karakter) dan nama cabang wajib diisi.', mbError, MB_OK);
      Result := False;
    end else if AdaKarakterTerlarang(CabangPage.Values[0] + CabangPage.Values[1]) then begin
      MsgBox('Kode dan nama cabang tidak boleh memuat tanda " % ^ & | < >', mbError, MB_OK);
      Result := False;
    end;
  end else if CurPageID = OwnerPage.ID then begin
    if (Trim(OwnerPage.Values[0]) = '') or (Trim(OwnerPage.Values[1]) = '') then begin
      MsgBox('Nama dan username wajib diisi.', mbError, MB_OK);
      Result := False;
    end else if AdaKarakterTerlarang(OwnerPage.Values[0] + OwnerPage.Values[1]) or (Pos(' ', Trim(OwnerPage.Values[1])) > 0) then begin
      MsgBox('Nama/username tidak boleh memuat tanda " % ^ & | < >, dan username tanpa spasi.', mbError, MB_OK);
      Result := False;
    end else if Length(OwnerPage.Values[2]) < 6 then begin
      MsgBox('Password minimal 6 karakter.', mbError, MB_OK);
      Result := False;
    end else if OwnerPage.Values[2] <> OwnerPage.Values[3] then begin
      MsgBox('Ulangi password tidak sama.', mbError, MB_OK);
      Result := False;
    end;
  end else if CurPageID = PortPage.ID then begin
    P := StrToIntDef(Trim(PortPage.Values[0]), 0);
    if (P < 1024) or (P > 65000) then begin
      MsgBox('Port harus angka antara 1024 dan 65000.', mbError, MB_OK);
      Result := False;
    end;
  end;
end;

{ Menjalankan egc-server.exe dengan keluaran dicatat ke file log. }
function JalankanServer(Args: String; Judul: String): Boolean;
var
  Kode: Integer;
  LogFile: String;
begin
  ForceDirectories(DataDirPath() + '\logs');
  LogFile := DataDirPath() + '\logs\installer.log';
  WizardForm.StatusLabel.Caption := Judul;
  Result := Exec(ExpandConstant('{cmd}'),
    '/c ""' + ExpandConstant('{app}\egc-server.exe') + '" ' + Args + ' >> "' + LogFile + '" 2>&1"',
    '', SW_HIDE, ewWaitUntilTerminated, Kode) and (Kode = 0);
  if not Result then
    MsgBox(Judul + ' gagal (kode ' + IntToStr(Kode) + ').' + #13#10 +
      'Lihat catatan di ' + LogFile, mbError, MB_OK);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Kode, I: Integer;
  PidFile: String;
begin
  Result := '';
  { Tutup aplikasi jendela/ikon tray (tombol X-nya hanya menyembunyikan ke tray). }
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /IM MaremFlow.exe', '', SW_HIDE, ewWaitUntilTerminated, Kode);
  Log('taskkill MaremFlow.exe: kode ' + IntToStr(Kode));
  { Nama lama aplikasi jendela (sebelum 0.7.0). }
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /IM EmpalGentong.exe', '', SW_HIDE, ewWaitUntilTerminated, Kode);
  Log('taskkill EmpalGentong.exe: kode ' + IntToStr(Kode));
  { Pembaruan: hentikan service lama supaya file bisa ditimpa. }
  if SudahTerpasang() and FileExists(ExpandConstant('{app}\egc-server.exe')) then begin
    Exec(ExpandConstant('{app}\egc-server.exe'), 'stop-services', '', SW_HIDE, ewWaitUntilTerminated, Kode);
    Log('egc-server stop-services: kode ' + IntToStr(Kode));
  end;
  { Jaga-jaga untuk egc-server versi lama (0.1.x/0.2.0) yang tidak menunggu
    database berhenti: net stop menunggu sampai service STOPPED, /y menghentikan
    juga service yang bergantung. }
  Exec(ExpandConstant('{sys}\net.exe'), 'stop EmpalGentongServer /y', '', SW_HIDE, ewWaitUntilTerminated, Kode);
  Log('net stop EmpalGentongServer: kode ' + IntToStr(Kode));
  Exec(ExpandConstant('{sys}\net.exe'), 'stop EmpalGentongDB /y', '', SW_HIDE, ewWaitUntilTerminated, Kode);
  Log('net stop EmpalGentongDB: kode ' + IntToStr(Kode));
  { postmaster.pid baru hilang setelah semua proses postgres keluar (dan
    melepas file di pgsql\bin). Tunggu maksimal 60 detik. }
  PidFile := DataDirPath() + '\pgdata\postmaster.pid';
  I := 0;
  while FileExists(PidFile) and (I < 120) do begin
    Sleep(500);
    I := I + 1;
  end;
  Log('postmaster.pid masih ada: ' + IntToStr(Ord(FileExists(PidFile))) + ' setelah ' + IntToStr(I * 500) + ' ms');
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  PwFile, LanFlag: String;
begin
  if CurStep <> ssPostInstall then Exit;
  if WizardIsTaskSelected('lan') then LanFlag := ' --lan' else LanFlag := '';

  if not SudahTerpasang() then begin
    { Password ditulis ke file sementara (dihapus setelah dibaca) agar tidak tampil di daftar proses. }
    PwFile := ExpandConstant('{tmp}\owner-pw.txt');
    SaveStringToFile(PwFile, OwnerPage.Values[2], False);
    if not JalankanServer('setup --branch-code "' + Trim(CabangPage.Values[0]) + '"' +
        ' --branch-name "' + Trim(CabangPage.Values[1]) + '"' +
        ' --owner-name "' + Trim(OwnerPage.Values[0]) + '"' +
        ' --owner-user "' + Trim(OwnerPage.Values[1]) + '"' +
        ' --owner-password-file "' + PwFile + '"' +
        ' --port ' + Trim(PortPage.Values[0]),
        'Menyiapkan database') then begin
      DeleteFile(PwFile);
      Exit;
    end;
    DeleteFile(PwFile);
  end else begin
    { migrate ikut menyalakan service database bila belum jalan. }
    if not JalankanServer('migrate', 'Memperbarui skema database') then begin
      { Jangan biarkan aplikasi mati: nyalakan lagi service yang lama. }
      JalankanServer('start-services', 'Menyalakan service');
      Exit;
    end;
  end;

  { install-services juga menyalakan database dan web server, lalu menunggu
    sampai /egc/health sehat; bila tidak, muncul pesan dengan lokasi log. }
  if not JalankanServer('install-services' + LanFlag, 'Memasang dan menyalakan service (database & web server)') then
    Exit;

  { Menu contoh hanya bila dicentang (tugas ini tidak muncul saat pembaruan). }
  if WizardIsTaskSelected('menu') then
    JalankanServer('isi-menu', 'Mengisi daftar menu contoh');
end;
