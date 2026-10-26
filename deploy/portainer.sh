#!/usr/bin/env bash
# Manage the UPLINK Retail OS stack in Portainer through its API.
#   deploy/portainer.sh create   - create stack "uplink-retail-os" from deploy/portainer-stack.yml + .env
#   deploy/portainer.sh update   - push current stack file + .env to the existing stack and redeploy
#   deploy/portainer.sh status   - show stack + containers
# Token: $PORTAINER_TOKEN or /root/.portainer_token (never printed).
set -euo pipefail
cd "$(dirname "$0")/.."
PORTAINER_URL="${PORTAINER_URL:-https://portainer.uplink}"
STACK_NAME="${STACK_NAME:-uplink-retail-os}"
TOKEN="${PORTAINER_TOKEN:-$(cat /root/.portainer_token)}"
[ -n "$TOKEN" ] || { echo "no Portainer token: save it with  read -rsp 'token: ' T && printf '%s' \"\$T\" > /root/.portainer_token && chmod 600 /root/.portainer_token"; exit 1; }
case "$TOKEN" in ptr_*) ;; *) echo "the saved token does not look like a Portainer access token (should start with ptr_). Re-save /root/.portainer_token."; exit 1 ;; esac
CODE=$(curl -sk -o /dev/null -w '%{http_code}' -H "X-API-Key: $TOKEN" "$PORTAINER_URL/api/endpoints" || true)
[ "$CODE" = "200" ] || { echo "Portainer rejected the token (HTTP $CODE). Create a new access token in Portainer > My account and re-save it."; exit 1; }
[ -f .env ] || { echo ".env missing"; exit 1; }

papi() { curl -sk --fail-with-body -H "X-API-Key: $TOKEN" "$@"; }
endpoint_id() { papi "$PORTAINER_URL/api/endpoints" | jq -r ".[] | select(.Type==1) | .Id" | head -1; }
stack_id() { papi "$PORTAINER_URL/api/stacks" | jq -r --arg n "$STACK_NAME" ".[] | select(.Name==\$n) | .Id" | head -1; }

payload() {  # $1 = create|update
  python3 - "$1" <<'PY'
import json, sys
mode = sys.argv[1]
env = []
for line in open(".env"):
    line = line.strip()
    if not line or line.startswith("#") or "=" not in line: continue
    k, v = line.split("=", 1)
    env.append({"name": k, "value": v})
# the secret UPLINKO Control signs trial provisioning with lives in a root-only file, not in .env: read it here
try:
    sec = open("/root/.uplinko-trial-keys/retail-provision.secret").read().strip()
    if sec and not any(e["name"] == "TRIAL_PROVISION_SECRET" for e in env):
        env.append({"name": "TRIAL_PROVISION_SECRET", "value": sec})
except OSError:
    pass
content = open("deploy/portainer-stack.yml").read()
if mode == "create":
    print(json.dumps({"name": "uplink-retail-os", "stackFileContent": content, "env": env, "fromAppTemplate": False}))
else:
    print(json.dumps({"stackFileContent": content, "env": env, "prune": False, "pullImage": False}))
PY
}

TMP=$(mktemp /root/.uplink-stack.XXXXXX); chmod 600 "$TMP"; trap "rm -f $TMP" EXIT
case "${1:-status}" in
  create)
    EP=$(endpoint_id); [ -z "$(stack_id)" ] || { echo "stack $STACK_NAME already exists"; exit 1; }
    payload create > "$TMP"
    papi -X POST "$PORTAINER_URL/api/stacks/create/standalone/string?endpointId=$EP" -H "Content-Type: application/json" --data @"$TMP" | jq "{Id, Name, Status}" ;;
  update)
    EP=$(endpoint_id); ID=$(stack_id); [ -n "$ID" ] || { echo "stack $STACK_NAME not found"; exit 1; }
    payload update > "$TMP"
    papi -X PUT "$PORTAINER_URL/api/stacks/$ID?endpointId=$EP" -H "Content-Type: application/json" --data @"$TMP" | jq "{Id, Name, Status}" ;;
  status)
    papi "$PORTAINER_URL/api/stacks" | jq -r --arg n "$STACK_NAME" ".[] | select(.Name==\$n) | \"stack \(.Id) \(.Name) status=\(.Status)\""
    docker ps --filter name=retail-os --format "table {{.Names}}\t{{.Status}}" ;;
  *) echo "usage: $0 create|update|status"; exit 1 ;;
esac
