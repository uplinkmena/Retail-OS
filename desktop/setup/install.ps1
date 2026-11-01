# UPLINKO Retail OS — first install and every update, run by the installer as administrator.
# First install: makes the data folder (locked to SYSTEM/Administrators), the secrets, a private PostgreSQL
# cluster on 127.0.0.1:54320, the database and its non-superuser owner, and the two services.
# An update: the data and secrets are left exactly as they are; a backup is taken before the new server starts.
param([Parameter(Mandatory = $true)][string]$InstallDir)
$ErrorActionPreference = 'Stop'
$Data = Join-Path $env:ProgramData 'UPLINKO\RetailOS'
$Cfg = Join-Path $Data 'config.env'
$PgBin = Join-Path $InstallDir 'pgsql\bin'
$PgData = Join-Path $Data 'pgdata'
$DbSvc = 'UPLINKO-RetailOS-DB'
$AppSvc = 'UPLINKO-RetailOS'
$WinSW = Join-Path $InstallDir 'winsw\RetailOS.exe'
foreach ($d in @($Data, "$Data\media", "$Data\backups", "$Data\logs")) { New-Item -ItemType Directory -Force -Path $d | Out-Null }
Start-Transcript -Path (Join-Path $Data 'logs\install.log') -Append | Out-Null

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

$first = -not (Test-Path $Cfg)
if ($first) {
  Write-Output 'first install: secrets, database cluster'
  $ramGB = [math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / 1GB)
  $ssd = $false; try { $ssd = @(Get-PhysicalDisk | Where-Object MediaType -eq 'SSD').Count -gt 0 } catch {}
  $perf = if ($ramGB -lt 6 -or -not $ssd) { 'light' } else { 'normal' }
  $dbPass = New-Secret 24; $suPass = New-Secret 24
  # initdb refuses administrator rights and re-runs itself with a restricted token, so it must run while the data
  # folder still lets a plain user create things in it (ProgramData's own rule); the folder is locked right after
  $pw = Join-Path $env:TEMP "ros-pw-$(New-Secret 4).txt"
  Set-Content -Path $pw -Value $suPass -Encoding ASCII -NoNewline
  & "$PgBin\initdb.exe" -D $PgData -U postgres "--pwfile=$pw" -A scram-sha-256 -E UTF8 --locale=C
  $code = $LASTEXITCODE; Remove-Item $pw -Force
  if ($code -ne 0) { throw "initdb failed ($code)" }
  $mem = if ($perf -eq 'light') { @('shared_buffers = 96MB', 'work_mem = 4MB', 'maintenance_work_mem = 32MB', 'effective_cache_size = 512MB') } else { @('shared_buffers = 256MB', 'work_mem = 8MB', 'maintenance_work_mem = 128MB', 'effective_cache_size = 2GB') }
  Add-Content -Path (Join-Path $PgData 'postgresql.conf') -Encoding ASCII -Value (@(
    '', '# UPLINKO Retail OS: this PC only, never the network', "listen_addresses = '127.0.0.1'", 'port = 54320', 'max_connections = 40',
    "logging_collector = on", "log_directory = 'log'", "log_filename = 'postgresql-%a.log'", 'log_truncate_on_rotation = on', 'log_rotation_age = 1d'
  ) + $mem)
}
# only the system and administrators may read the secrets, the database files and the backups;
# the database service (NETWORK SERVICE) gets its own folder and nothing else
& icacls $Data /inheritance:r /grant:r 'SYSTEM:(OI)(CI)F' 'Administrators:(OI)(CI)F' | Out-Null
& icacls $PgData /grant 'NETWORK SERVICE:(OI)(CI)F' /T /Q | Out-Null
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
if (-not (Get-Service $DbSvc -ErrorAction SilentlyContinue)) {
  & "$PgBin\pg_ctl.exe" register -N $DbSvc -D $PgData -S auto -U 'NT AUTHORITY\NetworkService' -w
  if ($LASTEXITCODE -ne 0) { throw 'could not register the database service' }
}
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
  # an update: a copy of the database before the new server touches it, kept beside the daily ones
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  & "$PgBin\pg_dump.exe" -h 127.0.0.1 -p $cfg['DB_PORT'] -U postgres -Fc -f (Join-Path $Data "backups\before-update-$stamp.dump") retail_os
  if ($LASTEXITCODE -ne 0) { throw 'the backup before the update failed - nothing was changed' }
}
Remove-Item Env:PGPASSWORD

# the updater (app\dist\updater) runs from a folder of its own, never from inside the app folder it replaces; this installer is
# itself a full update, so whatever an earlier automatic update left half-way is cleared: the files just written are the truth
# none of it may stop the install: a PC whose Task Scheduler refuses still sells, it only waits for the next installer
try {
  $UpdDir = Join-Path $InstallDir 'updater'
  New-Item -ItemType Directory -Force -Path $UpdDir | Out-Null
  Copy-Item -Path (Join-Path $InstallDir 'app\dist\updater\*.js') -Destination $UpdDir -Force
  foreach ($f in @('pending.json', 'journal.json', 'apply.lock')) { Remove-Item (Join-Path $Data "updates\$f") -Force -ErrorAction SilentlyContinue }
  Remove-Item (Join-Path $InstallDir 'app.new') -Recurse -Force -ErrorAction SilentlyContinue
  # one scheduled task, as SYSTEM: at every start of the PC (a waiting update goes in before anyone sells), and whenever the program asks
  $node = Join-Path $InstallDir 'node\node.exe'
  $action = New-ScheduledTaskAction -Execute $node -Argument ('"' + (Join-Path $UpdDir 'apply.js') + '"') -WorkingDirectory $InstallDir
  $trigger = New-ScheduledTaskTrigger -AtStartup
  $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 45)
  Register-ScheduledTask -TaskPath '\UPLINKO\' -TaskName 'RetailOS Update' -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
  Write-Output 'automatic updates: ready'
} catch {
  Write-Warning "automatic updates could not be set up on this PC (the program itself is fine): $($_.Exception.Message)"
}

if (-not (Get-Service $AppSvc -ErrorAction SilentlyContinue)) { & $WinSW install; if ($LASTEXITCODE -ne 0) { throw 'could not register the app service' } }
Start-Service $AppSvc
$ok = $false
for ($i = 0; $i -lt 90; $i++) {
  try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 "http://127.0.0.1:$($cfg['PORT'])/health"; if ($r.StatusCode -eq 200) { $ok = $true; break } } catch {}
  Start-Sleep -Seconds 2
}
if (-not $ok) { throw "the server did not answer on port $($cfg['PORT']) - see $Data\logs" }
Write-Output 'installed and healthy'
Stop-Transcript | Out-Null
exit 0
