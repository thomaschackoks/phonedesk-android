; Let phones on the home network find and reach PhoneDesk (private networks only),
; so Windows doesn't block the phone app or ask on first run.
!macro customInstall
  nsExec::Exec 'netsh advfirewall firewall delete rule name="PhoneDesk"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="PhoneDesk" dir=in action=allow program="$INSTDIR\PhoneDesk.exe" enable=yes profile=private'
!macroend

!macro customUnInstall
  nsExec::Exec 'netsh advfirewall firewall delete rule name="PhoneDesk"'
!macroend
