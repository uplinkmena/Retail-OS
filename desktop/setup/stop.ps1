# Closes the program's window and stops both services before the installer replaces their files (an update), or before they are removed.
Get-Process -Name 'UPLINKO' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
foreach ($s in @('UPLINKO-RetailOS', 'UPLINKO-RetailOS-DB')) {
  $svc = Get-Service $s -ErrorAction SilentlyContinue
  if ($svc -and $svc.Status -ne 'Stopped') { Stop-Service $s -Force -ErrorAction SilentlyContinue; $svc.WaitForStatus('Stopped', '00:00:40') }
}
exit 0
