#!/bin/zsh
cd -- "${0:A:h}" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
# Open the running workspace on a second launch instead of trying to bind twice.
if /usr/bin/curl -fsS --noproxy '*' --max-time 3 http://127.0.0.1:8765/api/status 2>/dev/null | /usr/bin/grep -q '"codex".*"vision"'; then
  /usr/bin/open http://127.0.0.1:8765
else
  exec /usr/bin/python3 server.py --open
fi
