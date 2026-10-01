#!/usr/bin/env bash
# ستاك «uplink-retail-public» (بوابة Tailscale Funnel) في Portainer عبر الـ API.
#   deploy/public/portainer.sh create | update | status | remove
# Token: $PORTAINER_TOKEN or /root/.portainer_token (never printed).
set -euo pipefail
cd "$(dirname "$0")"
PORTAINER_URL="${PORTAINER_URL:-https://portainer.uplink}"
STACK_NAME="uplink-retail-public"
TOKEN="${PORTAINER_TOKEN:-$(cat /root/.portainer_token)}"
papi() { curl -sk --fail-with-body -H "X-API-Key: $TOKEN" "$@"; }
endpoint_id() { papi "$PORTAINER_URL/api/endpoints" | jq -r ".[] | select(.Type==1) | .Id" | head -1; }
stack_id() { papi "$PORTAINER_URL/api/stacks" | jq -r --arg n "$STACK_NAME" ".[] | select(.Name==\$n) | .Id" | head -1; }
content() { python3 -c 'import json,sys; print(json.dumps(open("stack.yml").read()))'; }

case "${1:-status}" in
  create)
    EP=$(endpoint_id); [ -z "$(stack_id)" ] || { echo "stack $STACK_NAME already exists"; exit 1; }
    printf '{"name":"%s","stackFileContent":%s,"env":[],"fromAppTemplate":false}' "$STACK_NAME" "$(content)" |
      papi -X POST "$PORTAINER_URL/api/stacks/create/standalone/string?endpointId=$EP" -H "Content-Type: application/json" --data @- | jq "{Id, Name, Status}" ;;
  update)
    EP=$(endpoint_id); ID=$(stack_id); [ -n "$ID" ] || { echo "stack $STACK_NAME not found"; exit 1; }
    printf '{"stackFileContent":%s,"env":[],"prune":false,"pullImage":false}' "$(content)" |
      papi -X PUT "$PORTAINER_URL/api/stacks/$ID?endpointId=$EP" -H "Content-Type: application/json" --data @- | jq "{Id, Name, Status}" ;;
  remove)
    EP=$(endpoint_id); ID=$(stack_id); [ -n "$ID" ] || { echo "stack $STACK_NAME not found"; exit 1; }
    papi -X DELETE "$PORTAINER_URL/api/stacks/$ID?endpointId=$EP" && echo "removed $STACK_NAME (the Tailscale state volume is kept)" ;;
  status)
    papi "$PORTAINER_URL/api/stacks" | jq -r --arg n "$STACK_NAME" ".[] | select(.Name==\$n) | \"stack \(.Id) \(.Name) status=\(.Status)\""
    docker ps --filter name=uplink-retail-ts --filter name=uplink-retail-gateway --format "table {{.Names}}\t{{.Status}}" ;;
  *) echo "usage: $0 create|update|status|remove"; exit 1 ;;
esac
