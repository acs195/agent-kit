#!/usr/bin/env bash
# Installs agent-kit for this user, into a git repository, or both.
#
#   ./install.sh --user
#   ./install.sh <project-dir> [--preset typescript] [--no-hooks]
#                [--ci gitlab|github|none]
#
# --user, once per machine: the Pi cost ledger extension for every directory
# (~/.pi/agent/extensions/agent-kit-ledger.ts), the Claude Code ledger hooks
# (in ~/.claude/settings.json, if ~/.claude exists) and agent-cost in
# ~/.local/bin, all running from this checkout. The ledger is
# ~/.agent-kit/ledger.jsonl.
# In a project: kit-owned files are always overwritten; rerunning is how a
# project updates. Project-owned files (AGENTS.md, CLAUDE.md, scripts/verify,
# the CI config) are created only when missing, so a project's edits to them
# survive. --ci picks the CI config; by default it follows the origin remote.
set -euo pipefail

kit=$(cd "$(dirname "$0")" && pwd)
target=""
preset=typescript
hooks=true
ci=auto
user=false
while (($#)); do
	case $1 in
	--preset) preset=${2:?--preset needs a name}; shift 2 ;;
	--no-hooks) hooks=false; shift ;;
	--user) user=true; shift ;;
	--ci) ci=${2:?--ci needs gitlab, github or none}; shift 2 ;;
	-h | --help) sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
	*) target=$1; shift ;;
	esac
done
extension=$HOME/.pi/agent/extensions/agent-kit-ledger.ts
if [[ $user == true ]]; then
	mkdir -p "$(dirname "$extension")" "$HOME/.local/bin" "$HOME/.agent-kit"
	printf '// Written by agent-kit install.sh --user: the cost ledger, loaded from the kit checkout.\nexport { default } from "%s";\n' \
		"$kit/user/pi/ledger.ts" >"$extension"
	echo "updated  $extension"
	ln -sfn "$kit/user/bin/agent-cost" "$HOME/.local/bin/agent-cost"
	echo "linked   $HOME/.local/bin/agent-cost"
	if [[ -d $HOME/.claude ]]; then
		node "$kit/user/claude/settings.mjs" "$HOME/.claude/settings.json" "node \"$kit/user/claude/ledger.mjs\""
		echo "updated  $HOME/.claude/settings.json (Stop, SubagentStop and SessionEnd ledger hooks)"
	else
		echo "skipped  Claude Code hooks (no ~/.claude)"
	fi
	case ":$PATH:" in
	*":$HOME/.local/bin:"*) ;;
	*) echo "note     $HOME/.local/bin is not on PATH; add it to run agent-cost" ;;
	esac
	echo "ledger   ${AGENT_LEDGER:-$HOME/.agent-kit/ledger.jsonl}"
	[[ -n $target ]] || exit 0
	echo
fi
[[ -n $target ]] || { echo "usage: install.sh --user | <project-dir> [--preset name] [--no-hooks] [--ci gitlab|github|none]" >&2; exit 2; }
[[ $ci =~ ^(auto|gitlab|github|none)$ ]] || { echo "unknown --ci: $ci (have: gitlab, github, none)" >&2; exit 2; }
[[ -f $kit/presets/$preset/verify ]] || { echo "unknown preset: $preset (have: $(ls "$kit/presets"))" >&2; exit 2; }
cd "$target"
git rev-parse --git-dir >/dev/null 2>&1 || { echo "$target is not a git repository" >&2; exit 1; }

owned=(
	scripts/lib/verify-runner.sh
	.githooks/pre-push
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
chmod +x scripts/verify .githooks/pre-push

touch .gitignore
if ! grep -qxF '.agent/' .gitignore; then
	printf '\n# agent-kit: verify logs, local to this machine\n.agent/\n' >>.gitignore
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
EOF
[[ -f $extension ]] || echo "  4. Run $kit/install.sh --user once, so Pi records what sessions cost."
