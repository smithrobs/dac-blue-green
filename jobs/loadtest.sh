# Sends load through the live URL, which splits traffic between the live and the new version, and
# fails on any error. A real job would run k6, hey or a load-test service against its thresholds.
set -eu
: "${LIVE_URL:?LIVE_URL is required}"
: "${PERCENT:?PERCENT is required}"
echo "stage=${DELIVERY_STAGE:-?} release=${DELIVERY_RELEASE:-?} percent=$PERCENT"
new=0
for i in $(seq 1 50); do
    body=$(curl -fsS "$LIVE_URL")
    case "$body" in *"\"commit\":\"${DELIVERY_COMMIT:-}\""*) new=$((new + 1)) ;; esac
done
echo "50 requests, 0 errors, $new served by the new release"
echo "{\"servedByNew\": \"$new\"}" > "$DELIVERY_OUTPUTS"
