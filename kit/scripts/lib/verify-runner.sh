# Managed by agent-kit; change it there, not in the project.
#
# Sourced by scripts/verify after it sets STEPS, an array of "name|command".
# Steps run from the project root (the parent of scripts/). Runs every step,
# keeps each step's output in .agent/verify/<name>.log, prints the tail of any
# failure and one summary line, and appends the result to .agent/verify.jsonl
# so scripts/cost can report verify runs per branch.

cd "$(dirname "$0")/.." || exit 1

logs=.agent/verify
mkdir -p "$logs"

failed=()
summary=()
for step in "${STEPS[@]}"; do
	name=${step%%|*}
	cmd=${step#*|}
	start=$SECONDS
	if bash -c "$cmd" >"$logs/$name.log" 2>&1; then
		summary+=("$name ok $((SECONDS - start))s")
	else
		failed+=("$name")
		summary+=("$name FAIL $((SECONDS - start))s")
		echo "--- $name failed; last 40 lines of $logs/$name.log ---"
		tail -n 40 "$logs/$name.log"
	fi
done

branch=$(git symbolic-ref --short -q HEAD 2>/dev/null || git rev-parse --short HEAD 2>/dev/null || echo "-")
commit=$(git rev-parse --short -q --verify HEAD 2>/dev/null || echo "-")
dirty=false
[[ -n $(git status --porcelain 2>/dev/null) ]] && dirty=true
ok=true
result=PASS
if ((${#failed[@]})); then
	ok=false
	result=FAIL
fi
failed_json=""
((${#failed[@]})) && failed_json=$(printf '"%s",' "${failed[@]}")
printf '{"v":1,"ts":"%s","branch":"%s","commit":"%s","dirty":%s,"ok":%s,"failed":[%s]}\n' \
	"$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$branch" "$commit" "$dirty" "$ok" "${failed_json%,}" \
	>>.agent/verify.jsonl

summary_text=$(printf '%s, ' "${summary[@]}")
echo "verify: $result (${summary_text%, }) on $branch@$commit$([[ $dirty == true ]] && echo ' +uncommitted')"
[[ $ok == true ]]
