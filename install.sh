#!/usr/bin/env bash
# Installs agent-kit into a git repository, or updates it.
#
#   ./install.sh <project-dir> [--preset typescript] [--no-hooks]
#                [--ci gitlab|github|none]
#
# Kit-owned files are always overwritten; rerunning is how a project updates.
# Project-owned files (AGENTS.md, CLAUDE.md, scripts/verify, the CI config) are
# created only when missing, so a project's edits to them survive. --ci picks
# the CI config; by default it follows the origin remote's host.
set -euo pipefail

kit=$(cd "$(dirname "$0")" && pwd)
target=""
preset=typescript
hooks=true
ci=auto
while (($#)); do
	case $1 in
	--preset) preset=${2:?--preset needs a name}; shift 2 ;;
	--no-hooks) hooks=false; shift ;;
	--ci) ci=${2:?--ci needs gitlab, github or none}; shift 2 ;;
	-h | --help) sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
	*) target=$1; shift ;;
	esac
done
[[ -n $target ]] || { echo "usage: install.sh <project-dir> [--preset name] [--no-hooks] [--ci gitlab|github|none]" >&2; exit 2; }
[[ $ci =~ ^(auto|gitlab|github|none)$ ]] || { echo "unknown --ci: $ci (have: gitlab, github, none)" >&2; exit 2; }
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

if [[ $ci == auto ]]; then
	case $(git remote get-url origin 2>/dev/null) in
	*github.com*) ci=github ;;
	*gitlab*) ci=gitlab ;;
	*) ci=none ;;
	esac
fi
case $ci in
gitlab) ci_file=.gitlab-ci.yml ;;
github) ci_file=.github/workflows/verify.yml ;;
none) ci_file="" ;;
esac
ci_template=$kit/presets/$preset/$ci-ci.yml
if [[ -z $ci_file ]]; then
	echo "skipped  CI config (--ci none, or origin is not on GitHub or GitLab)"
elif [[ ! -f $ci_template ]]; then
	echo "skipped  $ci_file (preset $preset has no $ci template)"
elif [[ -e $ci_file ]] && ! grep -q 'scripts/verify' "$ci_file"; then
	echo "kept     $ci_file (add a job that runs scripts/verify, as in $ci_template)"
else
	copy_if_missing "$ci_template" "$ci_file"
fi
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
  3. If no CI config was created, run scripts/verify in your CI (templates:
     $kit/presets/$preset/*-ci.yml).
  4. Start Pi here and accept project trust so .pi/extensions/ledger.ts loads.
EOF
