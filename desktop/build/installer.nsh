; Let phones on the same Wi-Fi find and reach PhoneDesk. Windows often labels a home Wi-Fi "Public",
; so the rule covers every network type but only accepts devices on the local subnet.
!macro customInstall
  nsExec::Exec 'netsh advfirewall firewall delete rule name="PhoneDesk"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="PhoneDesk" dir=in action=allow program="$INSTDIR\PhoneDesk.exe" enable=yes profile=any remoteip=localsubnet'
!macroend

!macro customUnInstall
  nsExec::Exec 'netsh advfirewall firewall delete rule name="PhoneDesk"'
!macroend
