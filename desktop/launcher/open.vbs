' Opens UPLINKO Retail OS in its own window (Edge app mode) once the local server answers.
' The Tauri window replaces this; until then it is the same app, without a browser's bars.
Option Explicit
Dim sh, http, ok, i, url, prof
Set sh = CreateObject("WScript.Shell")
url = "http://127.0.0.1:7420/"
ok = False
For i = 1 To 45
  On Error Resume Next
  Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
  http.setTimeouts 2000, 2000, 2000, 2000
  http.Open "GET", url & "health", False
  http.Send
  If Err.Number = 0 Then If http.Status = 200 Then ok = True
  On Error GoTo 0
  If ok Then Exit For
  If i = 1 Then sh.Run "sc start UPLINKO-RetailOS", 0, False
  WScript.Sleep 1000
Next
If Not ok Then
  MsgBox "النظام لسه بيبدأ أو واقف. استنى دقيقة وافتحه تاني، ولو فضل كده كلّم الدعم.", 48, "UPLINKO Retail OS"
  WScript.Quit 1
End If
prof = sh.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\UPLINKO\RetailOS\window"
On Error Resume Next
sh.Run "msedge --app=" & url & " --user-data-dir=""" & prof & """ --no-first-run --window-size=1366,800", 1, False
If Err.Number <> 0 Then
  Err.Clear
  sh.Run url, 1, False
End If
