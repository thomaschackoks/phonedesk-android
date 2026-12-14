#!/bin/sh
# If Ubuntu's firewall (ufw) is on, let phones on the local network reach PhoneDesk.
if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
  ufw allow from 10.0.0.0/8 to any port 7777 proto tcp comment PhoneDesk >/dev/null 2>&1 || true
  ufw allow from 172.16.0.0/12 to any port 7777 proto tcp comment PhoneDesk >/dev/null 2>&1 || true
  ufw allow from 192.168.0.0/16 to any port 7777 proto tcp comment PhoneDesk >/dev/null 2>&1 || true
  ufw allow from 10.0.0.0/8 to any port 47823 proto udp comment PhoneDesk >/dev/null 2>&1 || true
  ufw allow from 172.16.0.0/12 to any port 47823 proto udp comment PhoneDesk >/dev/null 2>&1 || true
  ufw allow from 192.168.0.0/16 to any port 47823 proto udp comment PhoneDesk >/dev/null 2>&1 || true
fi
exit 0
