#!/usr/bin/env bash
# Installs agent-kit into a git repository, or updates it.
#
#   ./install.sh <project-dir> [--preset typescript] [--no-hooks]
#
# Kit-owned files are always overwritten; rerunning is how a project updates.
# Project-owned files (AGENTS.md, CLAUDE.md, scripts/verify) are created only
# when missing, so a project's edits to them survive.
set -euo pipefail

kit=$(cd "$(dirname "$0")" && pwd)
target=""
preset=typescript
hooks=true
while (($#)); do
	case $1 in
	--preset) preset=${2:?--preset needs a name}; shift 2 ;;
	--no-hooks) hooks=false; shift ;;
	-h | --help) sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
	*) target=$1; shift ;;
	esac
done
[[ -n $target ]] || { echo "usage: install.sh <project-dir> [--preset name] [--no-hooks]" >&2; exit 2; }
[[ -f $kit/presets/$preset/verify ]] || { echo "unknown preset: $preset (have: $(ls "$kit/presets"))" >&2; exit 2; }
cd "$target"
git rev-parse --git-dir >/dev/null 2>&1 || { echo "$target is not a git repository" >&2; exit 1; }

owned=(
	scripts/cost
	scripts/lib/cost.mjs
	scripts/lib/ledger.mjs
	scripts/lib/verify-runner.sh
	.githooks/pre-push
	.pi/extensions/ledger.ts
)
for f in "${owned[@]}"; do
	mkdir -p "$(dirname "$f")"
	cp "$kit/kit/$f" "$f"
	echo "updated  $f"
done

copy_if_missing() {
	if [[ -e $2 ]]; then
		echo "kept     $2"
	else
		mkdir -p "$(dirname "$2")"
		cp "$1" "$2"
		echo "created  $2"
	fi
}
copy_if_missing "$kit/kit/AGENTS.md" AGENTS.md
copy_if_missing "$kit/kit/CLAUDE.md" CLAUDE.md
copy_if_missing "$kit/presets/$preset/verify" scripts/verify
chmod +x scripts/verify scripts/cost .githooks/pre-push

touch .gitignore
if ! grep -qxF '.agent/' .gitignore; then
	printf '\n# agent-kit: cost ledger and verify logs, local to this machine\n.agent/\n' >>.gitignore
	echo "updated  .gitignore"
fi

if [[ $hooks == true ]]; then
	git config core.hooksPath .githooks
	echo "set      core.hooksPath=.githooks"
fi

cat <<EOF

Next:
  1. Fill in the Project section of AGENTS.md.
  2. Set the STEPS in scripts/verify, then run it until it passes.
  3. Start Pi here and accept project trust so .pi/extensions/ledger.ts loads.
EOF
