# Records which version and release serve all production traffic once the rollout completes, kept
# with the release as the last known good.
set -eu
: "${LIVE:?LIVE is required}"
echo "release=${DELIVERY_RELEASE:-?} now serving 100%: $LIVE"
echo "{\"live\": \"$LIVE\"}" > "$DELIVERY_OUTPUTS"
