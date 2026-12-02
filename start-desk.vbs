' Starts the JARVIS server with no window, so desk.html is ready whenever
' Chrome opens. Put a shortcut to this file in your Startup folder
' (Win+R, shell:startup) to run it at every login.
'
' If the server is already running, the second copy exits on "port in use";
' nothing breaks. Output goes to desk-server.log next to this file.
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = fso.GetParentFolderName(WScript.ScriptFullName)
sh.Run "cmd /c node server.js > desk-server.log 2>&1", 0, False
