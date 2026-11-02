# Removes the two services and the update task. The shop's data (<place>\Retail OS Data, or ProgramData\UPLINKO\RetailOS on the
# first versions) is KEPT on purpose: removing the program must never remove a year of sales. Deleting that folder is a decision
# a person makes, and installing again on the same place carries on with it.
param([Parameter(Mandatory = $true)][string]$InstallDir)
& (Join-Path $InstallDir 'setup\stop.ps1')
Unregister-ScheduledTask -TaskPath '\UPLINKO\' -TaskName 'RetailOS Update' -Confirm:$false -ErrorAction SilentlyContinue
$w = Join-Path $InstallDir 'winsw\RetailOS.exe'
if (Get-Service 'UPLINKO-RetailOS' -ErrorAction SilentlyContinue) { & $w uninstall | Out-Null }
if (Get-Service 'UPLINKO-RetailOS-DB' -ErrorAction SilentlyContinue) { & (Join-Path $InstallDir 'pgsql\bin\pg_ctl.exe') unregister -N 'UPLINKO-RetailOS-DB' | Out-Null }
exit 0
