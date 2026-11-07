# UPLINKO Retail OS — first install and every update, run by the installer as administrator.
# The program is in -InstallDir (<place>\Retail OS) and the shop's data in -DataDir (<place>\Retail OS Data); the owner picked the
# place in the installer (the first versions used Program Files and ProgramData, which is still the default here).
# First install: the data folder (locked to SYSTEM/Administrators), the secrets, a private PostgreSQL cluster on 127.0.0.1:54320,
# the database and its non-superuser owner, and the two services.
# An update, or an install on data that is already there (Windows was installed again): the data and secrets stay exactly as they
# are, the services are registered again where they are missing or point at another place, and a backup is taken before the new
# server starts.
# -MoveFrom: the data of an install somewhere else. It is copied here and checked, config.env (the last file) is written only then,
# so a copy cut short is never mistaken for the shop's data, and the old folder is kept under another name, never deleted.
param(
  [Parameter(Mandatory = $true)][string]$InstallDir,
  [string]$DataDir = '',
  [string]$MoveFrom = ''
)
$ErrorActionPreference = 'Stop'
$InstallDir = $InstallDir.TrimEnd('\')
$Data = if ($DataDir) { $DataDir.TrimEnd('\') } else { Join-Path $env:ProgramData 'UPLINKO\RetailOS' }
$MoveFrom = $MoveFrom.TrimEnd('\')
$Cfg = Join-Path $Data 'config.env'
$PgBin = Join-Path $InstallDir 'pgsql\bin'
$PgData = Join-Path $Data 'pgdata'
$DbSvc = 'UPLINKO-RetailOS-DB'
$AppSvc = 'UPLINKO-RetailOS'
$WinSW = Join-Path $InstallDir 'winsw\RetailOS.exe'
# who may do what, by well-known SID: the names (Administrators, SYSTEM) are translated on a Windows in another language
$SYSTEM = '*S-1-5-18'; $ADMINS = '*S-1-5-32-544'; $USERS = '*S-1-5-32-545'; $NETSVC = '*S-1-5-20'; $APPS = '*S-1-15-2-1'; $RAPPS = '*S-1-15-2-2'
$Me = '*' + [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value

function New-Secret([int]$bytes) {
  $b = New-Object byte[] $bytes
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  return (($b | ForEach-Object { $_.ToString('x2') }) -join '')
}
function Read-Cfg { $h = @{}; foreach ($l in Get-Content $Cfg) { if ($l -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$') { $h[$Matches[1]] = $Matches[2] } }; return $h }
function Wait-Db($port) {
  for ($i = 0; $i -lt 60; $i++) { & "$PgBin\pg_isready.exe" -h 127.0.0.1 -p $port -q; if ($LASTEXITCODE -eq 0) { return }; Start-Sleep -Seconds 1 }
  throw "the database did not start"
}
function Has([string]$text, [string]$part) { return [bool]($text -and $text.Replace('/', '\').IndexOf($part, [StringComparison]::OrdinalIgnoreCase) -ge 0) }
# asked of Windows each time and never held: a service PowerShell still holds a handle on cannot be deleted and made again
function Test-Svc([string]$name) { & sc.exe query $name | Out-Null; return ($LASTEXITCODE -eq 0) }
function Get-SvcPath([string]$name) { $s = Get-CimInstance -ClassName Win32_Service -Filter "Name='$name'"; if ($s) { return [string]$s.PathName }; return $null }
function Stop-Svc([string]$name) {
  if (-not (Test-Svc $name)) { return }
  & sc.exe stop $name | Out-Null
  for ($i = 0; $i -lt 60; $i++) {
    $st = (Get-CimInstance -ClassName Win32_Service -Filter "Name='$name'").State
    if (-not $st -or $st -eq 'Stopped') { return }
    Start-Sleep -Seconds 1
  }
  throw "the service $name did not stop"
}
function Remove-Svc([string]$name) {
  Stop-Svc $name
  & sc.exe delete $name | Out-Null
  [System.GC]::Collect(); [System.GC]::WaitForPendingFinalizers()
  for ($i = 0; $i -lt 30 -and (Test-Svc $name); $i++) { Start-Sleep -Seconds 1 }
  if (Test-Svc $name) { throw "the old service $name could not be removed: close the Services window if it is open and run the installer again" }
}
function Measure-Tree([string]$path) {
  $f = @(Get-ChildItem -LiteralPath $path -Recurse -Force -File)
  return '{0} files, {1} bytes' -f $f.Count, (($f | Measure-Object -Property Length -Sum).Sum + 0)
}

# the shop's data, from an earlier place to this one
function Move-ShopData([string]$From) {
  Write-Output "moving the shop's data: $From -> $Data"
  # nothing may write into it while it is copied: the program's window, the server, the database
  Get-Process -Name 'UPLINKO' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  Stop-Svc $AppSvc
  Stop-Svc $DbSvc
  # an exact copy (/MIR also clears what a run cut short left behind) with every date; not the waiting update, not this run's log,
  # and not config.env, which is written last, below
  & robocopy $From $Data /MIR /COPY:DAT /DCOPY:DAT /R:2 /W:2 /XJ /NP /NFL /NDL /XD (Join-Path $From 'updates') /XF install.log config.env | Out-Null
  $rc = $LASTEXITCODE
  if ($rc -ge 8) { throw "copying the shop's data failed (robocopy $rc). Nothing was changed: the data is still in $From" }
  $a = Measure-Tree (Join-Path $From 'pgdata'); $b = Measure-Tree (Join-Path $Data 'pgdata')
  if ($a -ne $b -or -not (Test-Path (Join-Path $Data 'pgdata\PG_VERSION'))) { throw "the copied database is not the same ($b, the original $a). Nothing was changed: the data is still in $From" }
  Write-Output "database copied and checked: $b"
  # the folders named in config.env follow the data
  $lines = foreach ($l in (Get-Content -LiteralPath (Join-Path $From 'config.env'))) {
    if ($l -match '^(MEDIA_DIR|BACKUP_DIR|UPDATES_DIR)=(.*)$' -and $Matches[2].StartsWith($From, [StringComparison]::OrdinalIgnoreCase)) {
      $Matches[1] + '=' + $Data + $Matches[2].Substring($From.Length)
    } else { $l }
  }
  Set-Content -LiteralPath "$Cfg.new" -Value $lines -Encoding ASCII
  Move-Item -LiteralPath "$Cfg.new" -Destination $Cfg -Force
  # where it came from: an install that stops after this point and is run again carries on with this copy
  Set-Content -LiteralPath (Join-Path $Data 'moved-from.txt') -Value $From -Encoding ASCII
}

$moved = $false
$code = 0
try {
  # 1. the place: outside Program Files nothing else stops a plain user from changing the program the system runs, or from
  #    renaming its folder. The place is the system's and the administrators'; everyone may read it and run the program.
  $Place = Split-Path -Parent $InstallDir
  # ProgramW6432: the real Program Files even when the installer started the 32-bit PowerShell
  $protected = @($env:ProgramW6432, $env:ProgramFiles, ${env:ProgramFiles(x86)}) | Where-Object { $_ }
  if ($Place -and -not ($protected | Where-Object { $Place.StartsWith($_, [StringComparison]::OrdinalIgnoreCase) })) {
    & icacls $Place /inheritance:r /grant:r "$($SYSTEM):(OI)(CI)F" "$($ADMINS):(OI)(CI)F" "$($USERS):(OI)(CI)RX" "$($APPS):(OI)(CI)RX" /Q | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "could not lock the program's place $Place" }
  }
  # the window's own engine (WebView2, carried with the program): its sandboxed processes must be able to read it, wherever it is
  $Engine = Join-Path $InstallDir 'webview2'
  if (Test-Path (Join-Path $Engine 'msedgewebview2.exe')) {
    & icacls $Engine /grant "$($APPS):(OI)(CI)RX" "$($RAPPS):(OI)(CI)RX" /Q | Out-Null
    Write-Output "the window's engine: WebView2 $((Get-Item (Join-Path $Engine 'msedgewebview2.exe')).VersionInfo.FileVersion), carried with the program"
  }
  # 2. the data: the system and administrators only (the database service gets its own folder, below)
  foreach ($d in @($Data, "$Data\media", "$Data\backups", "$Data\logs")) { New-Item -ItemType Directory -Force -Path $d | Out-Null }
  & icacls $Data /inheritance:r /grant:r "$($SYSTEM):(OI)(CI)F" "$($ADMINS):(OI)(CI)F" /Q | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "could not lock the data folder $Data" }
  try { Start-Transcript -Path (Join-Path $Data 'logs\install.log') -Append | Out-Null } catch { Write-Warning "no install log: $($_.Exception.Message)" }
  Write-Output "UPLINKO Retail OS: program $InstallDir, data $Data"

  if ($MoveFrom -and -not (Test-Path $Cfg) -and (Test-Path (Join-Path $MoveFrom 'config.env'))) { Move-ShopData $MoveFrom; $moved = $true }

  $first = -not (Test-Path $Cfg)
  if ($first) {
    Write-Output 'first install: secrets, database cluster'
    $ramGB = [math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / 1GB)
    $ssd = $false; try { $ssd = @(Get-PhysicalDisk | Where-Object MediaType -eq 'SSD').Count -gt 0 } catch {}
    $perf = if ($ramGB -lt 6 -or -not $ssd) { 'light' } else { 'normal' }
    $dbPass = New-Secret 24; $suPass = New-Secret 24
    # initdb refuses administrator rights and runs itself again as this same user without them: for that minute the user may
    # write in the data folder, whatever the drive's own rules are
    # (not when the installer itself runs as the system: SYSTEM keeps its own access, and removing "mine" would remove it)
    $lend = $Me -ne $SYSTEM
    if ($lend) { & icacls $Data /grant "$($Me):(OI)(CI)F" /Q | Out-Null }
    $pw = Join-Path $env:TEMP "ros-pw-$(New-Secret 4).txt"
    Set-Content -Path $pw -Value $suPass -Encoding ASCII -NoNewline
    try {
      # a database folder with no settings beside it (a first install cut short): kept aside, never deleted
      if (Test-Path $PgData) { Rename-Item -LiteralPath $PgData -NewName ('pgdata-unused-' + (Get-Date -Format 'yyyyMMdd-HHmmss')) }
      & "$PgBin\initdb.exe" -D $PgData -U postgres "--pwfile=$pw" -A scram-sha-256 -E UTF8 --locale=C
      $rc = $LASTEXITCODE
    } finally {
      Remove-Item $pw -Force -ErrorAction SilentlyContinue
      if ($lend) { & icacls $Data /remove:g $Me /T /C /Q | Out-Null }
    }
    if ($rc -ne 0) { throw "initdb failed ($rc)" }
    $mem = if ($perf -eq 'light') { @('shared_buffers = 96MB', 'work_mem = 4MB', 'maintenance_work_mem = 32MB', 'effective_cache_size = 512MB') } else { @('shared_buffers = 256MB', 'work_mem = 8MB', 'maintenance_work_mem = 128MB', 'effective_cache_size = 2GB') }
    Add-Content -Path (Join-Path $PgData 'postgresql.conf') -Encoding ASCII -Value (@(
      '', '# UPLINKO Retail OS: this PC only, never the network', "listen_addresses = '127.0.0.1'", 'port = 54320', 'max_connections = 40',
      "logging_collector = on", "log_directory = 'log'", "log_filename = 'postgresql-%a.log'", 'log_truncate_on_rotation = on', 'log_rotation_age = 1d'
    ) + $mem)
  }
  & icacls $PgData /grant "$($NETSVC):(OI)(CI)F" /T /Q | Out-Null
  if ($first) {
    # written only now, into the locked folder
    @(
      '# UPLINKO Retail OS - this PC''s settings and secrets. Never share this file.',
      'EDITION=desktop', "PERF_PROFILE=$perf", 'NODE_ENV=production', 'PORT=7420', 'HOST=127.0.0.1',
      'PUBLIC_URL=http://127.0.0.1:7420', 'REDIS_URL=memory', 'DB_PORT=54320',
      "DATABASE_URL=postgres://retail:$dbPass@127.0.0.1:54320/retail_os",
      "PG_SUPER_PASSWORD=$suPass", "JWT_SECRET=$(New-Secret 32)", "SECRET_KEY=$(New-Secret 32)",
      "MEDIA_DIR=$Data\media", "BACKUP_DIR=$Data\backups",
      'BOOTSTRAP_PLATFORM_EMAIL=owner@shop.local', "BOOTSTRAP_PLATFORM_PASSWORD=$(New-Secret 8)"
    ) | Set-Content -Path $Cfg -Encoding ASCII
  }
  $cfg = Read-Cfg

  # 3. the services, pointing at this place (registered again when they point at the place the program or the data moved from)
  if (-not ((Has (Get-SvcPath $DbSvc) $PgBin) -and (Has (Get-SvcPath $DbSvc) $PgData)) -and (Test-Svc $DbSvc)) { Write-Output 'the database service pointed at another place'; Remove-Svc $DbSvc }
  if (-not (Has (Get-SvcPath $AppSvc) $WinSW) -and (Test-Svc $AppSvc)) { Write-Output 'the app service pointed at another place'; Remove-Svc $AppSvc }
  if (-not (Test-Svc $DbSvc)) {
    & "$PgBin\pg_ctl.exe" register -N $DbSvc -D $PgData -S auto -U 'NT AUTHORITY\NetworkService' -w
    if ($LASTEXITCODE -ne 0) { throw 'could not register the database service' }
  }
  # the database service starts again by itself if it ever stops, as the server's own service does (winsw\RetailOS.xml), and Windows
  # Defender leaves the database's own files alone: a scan holding a file PostgreSQL is writing can stop it. Neither may stop the install
  # (the server also sets both on its first start, for a PC that got a version through an automatic update: src/platform/windows-care.ts)
  & sc.exe failure $DbSvc reset= 3600 actions= restart/5000/restart/15000/restart/60000 | Out-Null
  if ($LASTEXITCODE -ne 0) { Write-Warning 'the database service will not restart by itself: sc.exe failure was refused' }
  # also when it stops "cleanly" with an error, as PostgreSQL does when it cannot start
  & sc.exe failureflag $DbSvc 1 | Out-Null
  # Defender skips the program's own files (thousands of small ones read at every start: what made opening slow) and the database's
  try { Add-MpPreference -ExclusionPath $InstallDir, $PgData -ErrorAction Stop; Write-Output 'Defender leaves the program and its database alone' }
  catch { Write-Warning "no Defender exclusion (another antivirus, or Defender is off): $($_.Exception.Message)" }
  Start-Service $DbSvc
  Wait-Db $cfg['DB_PORT']

  $env:PGPASSWORD = $cfg['PG_SUPER_PASSWORD']
  if ($first) {
    $dbPass = ([uri]$cfg['DATABASE_URL']).UserInfo.Split(':')[1]
    & "$PgBin\psql.exe" -h 127.0.0.1 -p $cfg['DB_PORT'] -U postgres -d postgres -v ON_ERROR_STOP=1 -c "CREATE ROLE retail LOGIN CREATEDB PASSWORD '$dbPass'" -c 'CREATE DATABASE retail_os OWNER retail ENCODING ''UTF8'' TEMPLATE template0'
    if ($LASTEXITCODE -ne 0) { throw 'could not create the database' }
    & "$PgBin\psql.exe" -h 127.0.0.1 -p $cfg['DB_PORT'] -U postgres -d retail_os -v ON_ERROR_STOP=1 -c 'CREATE EXTENSION IF NOT EXISTS btree_gist' -c 'CREATE EXTENSION IF NOT EXISTS pg_trgm'
    if ($LASTEXITCODE -ne 0) { throw 'could not create the extensions' }
  } else {
    # an update (or data found again): a copy of the database before the new server touches it, kept beside the daily ones
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    & "$PgBin\pg_dump.exe" -h 127.0.0.1 -p $cfg['DB_PORT'] -U postgres -Fc -f (Join-Path $Data "backups\before-update-$stamp.dump") retail_os
    if ($LASTEXITCODE -ne 0) { throw 'the backup before the update failed - nothing was changed' }
  }
  Remove-Item Env:PGPASSWORD

  # 4. the updater (app\dist\updater) runs from a folder of its own, never from inside the app folder it replaces; this installer is
  #    itself a full update, so whatever an earlier automatic update left half-way is cleared: the files just written are the truth.
  #    None of it may stop the install: a PC whose Task Scheduler refuses still sells, it only waits for the next installer
  try {
    $UpdDir = Join-Path $InstallDir 'updater'
    New-Item -ItemType Directory -Force -Path $UpdDir | Out-Null
    Copy-Item -Path (Join-Path $InstallDir 'app\dist\updater\*.js') -Destination $UpdDir -Force
    foreach ($f in @('pending.json', 'journal.json', 'apply.lock')) { Remove-Item (Join-Path $Data "updates\$f") -Force -ErrorAction SilentlyContinue }
    Remove-Item (Join-Path $InstallDir 'app.new') -Recurse -Force -ErrorAction SilentlyContinue
    # one scheduled task, as SYSTEM: at every start of the PC (a waiting update goes in before anyone sells), and whenever the program asks
    $node = Join-Path $InstallDir 'node\node.exe'
    $action = New-ScheduledTaskAction -Execute $node -Argument ('"' + (Join-Path $UpdDir 'apply.js') + '" --data-dir "' + $Data + '"') -WorkingDirectory $InstallDir
    $trigger = New-ScheduledTaskTrigger -AtStartup
    $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 45)
    Register-ScheduledTask -TaskPath '\UPLINKO\' -TaskName 'RetailOS Update' -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
    Write-Output 'automatic updates: ready'
  } catch {
    Write-Warning "automatic updates could not be set up on this PC (the program itself is fine): $($_.Exception.Message)"
  }

  # 5. the server: its service file names the data folder (where its settings, secrets and logs are)
  $xml = Join-Path $InstallDir 'winsw\RetailOS.xml'
  $text = [IO.File]::ReadAllText($xml)
  [IO.File]::WriteAllText($xml, $text.Replace('__DATA__', [Security.SecurityElement]::Escape($Data)), (New-Object Text.UTF8Encoding($false)))
  if (-not (Test-Svc $AppSvc)) { & $WinSW install; if ($LASTEXITCODE -ne 0) { throw 'could not register the app service' } }
  # the server no longer waits on the database's service (a database that failed once at boot used to leave the server never started):
  # it starts on its own, waits for the database and starts its service itself. It restarts after any failure, also a clean one.
  & sc.exe config $AppSvc depend= / | Out-Null
  & sc.exe failureflag $AppSvc 1 | Out-Null
  # the people signed in at this PC may start and stop the two services: the window's «حاول تاني» does it, no administrator needed
  foreach ($s in @($DbSvc, $AppSvc)) {
    $sd = ((& sc.exe sdshow $s) | Where-Object { $_ -like 'D:*' } | Select-Object -First 1)
    if ($sd -and -not ($sd -match '\(A;;[A-Z]*RP[A-Z]*;;;IU\)' -and $sd -match '\(A;;[A-Z]*WP[A-Z]*;;;IU\)')) {
      $i = $sd.IndexOf('S:')
      $new = if ($i -ge 0) { $sd.Insert($i, '(A;;RPWPCR;;;IU)') } else { $sd + '(A;;RPWPCR;;;IU)' }
      & sc.exe sdset $s $new | Out-Null
      if ($LASTEXITCODE -ne 0) { Write-Warning "the people at this PC cannot restart $s from the window (sc sdset refused)" }
    }
  }
  Start-Service $AppSvc
  $ok = $false
  for ($i = 0; $i -lt 90; $i++) {
    try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 "http://127.0.0.1:$($cfg['PORT'])/health"; if ($r.StatusCode -eq 200) { $ok = $true; break } } catch {}
    Start-Sleep -Seconds 2
  }
  if (-not $ok) { throw "the server did not answer on port $($cfg['PORT']) - see $Data\logs" }

  # 6. the data moved and the program runs on it: the old copy is kept, renamed, so nothing ever takes it for the shop's data again
  #    (also when the move was made by an earlier run that stopped half-way: this data says where it came from)
  $old = if ($moved) { $MoveFrom } elseif (Test-Path (Join-Path $Data 'moved-from.txt')) { ([string](Get-Content -LiteralPath (Join-Path $Data 'moved-from.txt') -TotalCount 1)).Trim() } else { '' }
  if ($old -and $old -ne $Data -and (Test-Path (Join-Path $old 'config.env'))) {
    $leaf = (Split-Path $old -Leaf) + '-moved-' + (Get-Date -Format 'yyyyMMdd-HHmm')
    try {
      Set-Content -LiteralPath (Join-Path $old 'MOVED.txt') -Encoding UTF8 -Value @(
        "The shop's data moved to $Data on $(Get-Date -Format 'yyyy-MM-dd HH:mm'). This is the old copy, kept untouched.",
        "بيانات المحل اتنقلت لـ $Data. ده النسخة القديمة زي ما كانت، وممكن تتمسح بعد ما تتأكد إن البرنامج شغال كويس من المكان الجديد.")
      Rename-Item -LiteralPath $old -NewName $leaf
      Write-Output "the old copy of the data is kept as $leaf"
    } catch { Write-Warning "the old copy of the data stays at $old ($($_.Exception.Message))" }
  }
  Write-Output 'installed and healthy'
} catch {
  Write-Output "FAILED: $($_.Exception.Message)"
  Write-Output $_.ScriptStackTrace
  # the shop keeps selling on whatever is registered (after a failed move: the old place, untouched)
  foreach ($s in @($DbSvc, $AppSvc)) { if (Test-Svc $s) { try { Start-Service $s -ErrorAction Stop } catch {} } }
  $code = 1
} finally {
  try { Stop-Transcript | Out-Null } catch {}
}
exit $code
