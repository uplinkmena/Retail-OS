# Closes the program's window and stops both services before the installer replaces their files (an update), or before they are removed.
# an automatic update in the middle of its work finishes first (it never takes this long; the wait is a ceiling, not a delay)
$t = Get-ScheduledTask -TaskPath '\UPLINKO\' -TaskName 'RetailOS Update' -ErrorAction SilentlyContinue
for ($i = 0; $t -and $t.State -eq 'Running' -and $i -lt 300; $i++) { Start-Sleep -Seconds 1; $t = Get-ScheduledTask -TaskPath '\UPLINKO\' -TaskName 'RetailOS Update' -ErrorAction SilentlyContinue }
Get-Process -Name 'UPLINKO' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
foreach ($s in @('UPLINKO-RetailOS', 'UPLINKO-RetailOS-DB')) {
  $svc = Get-Service $s -ErrorAction SilentlyContinue
  if ($svc -and $svc.Status -ne 'Stopped') { Stop-Service $s -Force -ErrorAction SilentlyContinue; $svc.WaitForStatus('Stopped', '00:00:40') }
}
exit 0
