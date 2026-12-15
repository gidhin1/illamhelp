#!/bin/sh
set -eu
: "${MEDIA_ACCESS_KEY:?Missing media access key}" "${MEDIA_SECRET_KEY:?Missing media secret}" "${MINIO_ROOT_USER:?}" "${MINIO_ROOT_PASSWORD:?}"
[ "$MEDIA_ACCESS_KEY" != "$MINIO_ROOT_USER" ] || { echo "Use a dedicated media account." >&2; exit 1; }
quarantine=${MINIO_BUCKET_QUARANTINE:-illamhelp-quarantine}
approved=${MINIO_BUCKET_APPROVED:-illamhelp-approved}
private=${MINIO_BUCKET_PRIVATE:-illamhelp-private}
until mc alias set local "$MINIO_ENDPOINT" "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null; do sleep 2; done
for bucket in "$quarantine" "$approved" "$private"; do
  case "$bucket" in ''|*[!a-z0-9.-]*) echo "Invalid media bucket name." >&2; exit 1;; esac
  mc mb --ignore-existing "local/$bucket" >/dev/null
done
for bucket in "$approved" "$private"; do
  mc version enable "local/$bucket" >/dev/null
done
# A PUT begun before ticket expiry can finish after its database record is swept.
# Expire those unconfirmed bytes using a storage-side rule on the signed tag.
rules=$(mc ilm rule list --json "local/$quarantine" || true)
# Match one complete rule in the pinned mc JSON output. Other tags or a disabled
# rule must not suppress provisioning. Preserve unrelated lifecycle rules.
has_upload_expiry() {
  remaining=$1
  while [ -n "$remaining" ]; do
    rule=${remaining%%'},{'*}
    case "$rule" in
      *'"Expiration":{"Days":2},"ID":"'*'","Filter":{"Tag":{"Key":"illamhelp-upload","Value":"unconfirmed"}},"Status":"Enabled"'*) return 0 ;;
    esac
    [ "$rule" != "$remaining" ] || break
    remaining=${remaining#*'},{'}
  done
  return 1
}
if ! has_upload_expiry "$rules"; then
  mc ilm rule add --tags "illamhelp-upload=unconfirmed" --expire-days 2 "local/$quarantine" >/dev/null
fi
umask 077
policy=$(mktemp)
trap 'rm -f "$policy"' EXIT
cat >"$policy" <<POLICY
{"Version":"2012-10-17","Statement":[
  {"Effect":"Allow","Action":["s3:PutObject","s3:PutObjectTagging","s3:DeleteObjectTagging"],"Resource":["arn:aws:s3:::$quarantine/*"]},
  {"Effect":"Allow","Action":["s3:GetObject","s3:DeleteObject","s3:DeleteObjectVersion"],"Resource":["arn:aws:s3:::$quarantine/*","arn:aws:s3:::$approved/*","arn:aws:s3:::$private/*"]},
  {"Effect":"Allow","Action":["s3:PutObject","s3:GetObjectVersion"],"Resource":["arn:aws:s3:::$approved/review/*","arn:aws:s3:::$private/review/*"]},
  {"Effect":"Allow","Action":["s3:ListBucketVersions"],"Resource":["arn:aws:s3:::$quarantine","arn:aws:s3:::$approved","arn:aws:s3:::$private"]}
]}
POLICY
mc admin policy create local illamhelp-media "$policy" >/dev/null
mc admin user add local "$MEDIA_ACCESS_KEY" "$MEDIA_SECRET_KEY" >/dev/null
mc admin policy attach local illamhelp-media --user "$MEDIA_ACCESS_KEY" >/dev/null
