' Starts only the Send Master receiver, hidden (used at Windows startup).
' Open the desk window any time with the "Send Master" shortcut.
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = dir
sh.Run "cmd /c node """ & dir & "\server.js"" >> """ & dir & "\server.log"" 2>&1", 0, False
