# Removes the two services. The shop's data under ProgramData\UPLINKO\RetailOS is KEPT on purpose:
# removing the program must never remove a year of sales. Deleting that folder is a decision a person makes.
param([Parameter(Mandatory = $true)][string]$InstallDir)
& (Join-Path $InstallDir 'setup\stop.ps1')
Unregister-ScheduledTask -TaskPath '\UPLINKO\' -TaskName 'RetailOS Update' -Confirm:$false -ErrorAction SilentlyContinue
$w = Join-Path $InstallDir 'winsw\RetailOS.exe'
if (Get-Service 'UPLINKO-RetailOS' -ErrorAction SilentlyContinue) { & $w uninstall | Out-Null }
if (Get-Service 'UPLINKO-RetailOS-DB' -ErrorAction SilentlyContinue) { & (Join-Path $InstallDir 'pgsql\bin\pg_ctl.exe') unregister -N 'UPLINKO-RetailOS-DB' | Out-Null }
exit 0
