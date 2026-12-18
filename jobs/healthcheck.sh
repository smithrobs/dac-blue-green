# Checks the new release at its own URL after each traffic step. Stands in for a team's own health
# check: anything that exits non-zero fails the step and stops the rollout there.
#
# To show a failed step, commit an empty `unhealthy` file next to this script. The release it starts
# stops at its first production step with the previous version still serving the rest of the
# traffic. Removing the file starts the next release.
set -eu
: "${CANDIDATE_URL:?CANDIDATE_URL is required}"
: "${PERCENT:?PERCENT is required}"
echo "stage=${DELIVERY_STAGE:-?} release=${DELIVERY_RELEASE:-?} commit=${DELIVERY_COMMIT:-?} percent=$PERCENT"
case "${DELIVERY_STAGE:-}" in
    prod-*) if [ -f unhealthy ]; then echo "the candidate fails its health check at ${PERCENT}% traffic" >&2; exit 1; fi ;;
esac
# At the 50% step, give the candidate a short soak under real traffic before checking it.
[ "${DELIVERY_STAGE:-}" = "prod-50" ] && { echo "soaking 30s at 50% before the health check"; sleep 30; }
for attempt in 1 2 3 4 5 6; do
    if body=$(curl -fsS "${CANDIDATE_URL%/}/health"); then
        case "$body" in
            *"\"commit\":\"${DELIVERY_COMMIT:-}\""*)
                echo "candidate healthy at ${PERCENT}% traffic: $body"
                echo "{\"percent\": \"$PERCENT\"}" > "$DELIVERY_OUTPUTS"
                exit 0 ;;
        esac
    fi
    sleep 10
done
echo "the candidate at $CANDIDATE_URL does not serve ${DELIVERY_COMMIT:-?}" >&2
exit 1
