#!/usr/bin/env bash
# Run after kcadm login and provisioning the illamhelp realm and API client.
set -euo pipefail
kc=/opt/keycloak/bin/kcadm.sh
configure_member_client() {
  local client_name="$1" callback="$2" is_public="$3" client_secret="${4:-}"
  local client_id mapper_id mapper_path
  client_id=$("$kc" get clients -r illamhelp -q "clientId=$client_name" --fields id --format csv --noquotes | tail -n 1)
  local -a client_settings=(
    -s enabled=true -s protocol=openid-connect -s "publicClient=$is_public"
    -s standardFlowEnabled=true -s directAccessGrantsEnabled=false
    -s implicitFlowEnabled=false -s serviceAccountsEnabled=false
    -s "redirectUris=[\"$callback\"]"
    -s 'attributes={"pkce.code.challenge.method":"S256"}'
  )
  if [[ -n "$client_secret" ]]; then
    client_settings+=(-s "secret=$client_secret")
  fi
  if [[ -z "$client_id" ]]; then
    client_id=$("$kc" create clients -r illamhelp -i -s "clientId=$client_name" "${client_settings[@]}")
  else
    "$kc" update "clients/$client_id" -r illamhelp "${client_settings[@]}"
  fi
  mapper_path="clients/$client_id/protocol-mappers/models"
  mapper_id=$("$kc" get "$mapper_path" -r illamhelp --fields id,name --format csv --noquotes |
    sed -n 's/,illamhelp-api-audience$//p')
  local -a mapper_settings=(
    -s name=illamhelp-api-audience -s protocol=openid-connect -s protocolMapper=oidc-audience-mapper
    -s 'config={"included.client.audience":"illamhelp-api","access.token.claim":"true","id.token.claim":"false"}'
  )
  if [[ -z "$mapper_id" ]]; then
    "$kc" create "$mapper_path" -r illamhelp "${mapper_settings[@]}"
  else
    "$kc" update "$mapper_path/$mapper_id" -r illamhelp "${mapper_settings[@]}"
  fi
}

if [[ -n "${WEB_AUTH_ORIGIN:-}" && -n "${WEB_AUTH_CLIENT_SECRET:-}" ]]; then
  configure_member_client illamhelp-member-web "${WEB_AUTH_ORIGIN%/}/auth/oidc/callback" false "$WEB_AUTH_CLIENT_SECRET"
fi
if [[ -n "${KEYCLOAK_SMTP_CONFIG:-}" ]]; then
  mail_settings=(-s "smtpServer=$KEYCLOAK_SMTP_CONFIG")
  if [[ -n "${WEB_AUTH_ORIGIN:-}" && -n "${WEB_AUTH_CLIENT_SECRET:-}" ]]; then
    mail_settings+=(-s resetPasswordAllowed=true)
  fi
  "$kc" update realms/illamhelp "${mail_settings[@]}"
fi
if [[ -n "${ANDROID_AUTH_REDIRECT_URI:-}" ]]; then
  configure_member_client illamhelp-member-android "$ANDROID_AUTH_REDIRECT_URI" true
fi
