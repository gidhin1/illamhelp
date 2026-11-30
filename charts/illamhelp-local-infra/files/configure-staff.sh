#!/usr/bin/env bash
# Run in the authenticated Keycloak bootstrap container. Only this client can issue staff sessions.
set -euo pipefail
realm=${1:-illamhelp}
kc=/opt/keycloak/bin/kcadm.sh
"$kc" update "realms/$realm" -s revokeRefreshToken=true -s refreshTokenMaxReuse=0
flow=illamhelp-staff-password-otp
flow_id=$("$kc" get authentication/flows -r "$realm" --fields alias,id --format csv --noquotes | sed -n "s/^$flow,//p")
if [[ -z "$flow_id" ]]; then
  flow_id=$("$kc" create authentication/flows -r "$realm" -i -s alias="$flow" -s providerId=basic-flow -s topLevel=true -s builtIn=false)
fi
for provider in direct-grant-validate-username direct-grant-validate-password direct-grant-validate-otp; do
  execution=$("$kc" get "authentication/flows/$flow/executions" -r "$realm" --fields providerId,requirement --format csv --noquotes | sed -n "s/^$provider,//p")
  if [[ -z "$execution" ]]; then
    "$kc" create authentication/executions -r "$realm" -s parentFlow="$flow_id" -s authenticator="$provider" -s requirement=REQUIRED
  elif [[ "$execution" != REQUIRED ]]; then
    echo "Staff authenticator must be REQUIRED: $provider" >&2
    exit 1
  fi
done
client=$("$kc" get clients -r "$realm" -q clientId=illamhelp-staff --fields id --format csv --noquotes)
settings=(-s publicClient=true -s enabled=true -s protocol=openid-connect -s standardFlowEnabled=false
  -s directAccessGrantsEnabled=true -s implicitFlowEnabled=false -s serviceAccountsEnabled=false
  -s "authenticationFlowBindingOverrides={\"direct_grant\":\"$flow_id\"}")
if [[ -z "$client" ]]; then
  "$kc" create clients -r "$realm" -s clientId=illamhelp-staff "${settings[@]}"
else
  "$kc" update "clients/$client" -r "$realm" "${settings[@]}"
fi
