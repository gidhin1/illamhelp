#!/usr/bin/env bash
set -euo pipefail
realm=${1:-illamhelp}
api_client=${2:-illamhelp-api}
kc=/opt/keycloak/bin/kcadm.sh
service=illamhelp-identity-service
: "${KEYCLOAK_SERVICE_SECRET:?Missing identity service secret}"
# Store security events at the identity provider without saving request representations or credentials.
"$kc" update "realms/$realm" -s eventsEnabled=true -s eventsExpiration=604800 \
  -s adminEventsEnabled=true -s adminEventsDetailsEnabled=false -s loginTheme=illamhelp
client_id() {
  "$kc" get clients -r "$realm" -q "clientId=$1" --fields id --format csv --noquotes
}
# New member accounts inherit the application role at creation. The runtime never provisions roles.
"$kc" add-roles -r "$realm" --rname "default-roles-${realm,,}" --cclientid "$api_client" --rolename both
id=$(client_id "$service")
settings=(-s enabled=true -s protocol=openid-connect -s publicClient=false -s serviceAccountsEnabled=true
  -s standardFlowEnabled=false -s implicitFlowEnabled=false -s directAccessGrantsEnabled=false
  -s fullScopeAllowed=false -s "secret=$KEYCLOAK_SERVICE_SECRET" -s 'attributes={"access.token.lifespan":"60"}')
if [[ -z "$id" ]]; then
  id=$("$kc" create clients -r "$realm" -i -s "clientId=$service" "${settings[@]}")
else
  "$kc" update "clients/$id" -r "$realm" "${settings[@]}"
fi
management=$(client_id realm-management)
account=$("$kc" get "clients/$id/service-account-user" -r "$realm" --fields id --format csv --noquotes)
role=$("$kc" get "clients/$management/roles/manage-users" -r "$realm" --fields id,name)
for path in "users/$account/role-mappings" "clients/$id/scope-mappings"; do
  printf '[%s]' "$role" | "$kc" create "$path/clients/$management" -r "$realm" -f - >/dev/null
done
# The pinned provider checks the Admin REST audience and scope in addition to realm permissions.
scope=$("$kc" get client-scopes -r "$realm" --fields name,id --format csv --noquotes | sed -n 's/^kc-admin-api,//p')
: "${scope:?Required kc-admin-api client scope is missing}"
"$kc" update "clients/$id/default-client-scopes/$scope" -r "$realm" -n
