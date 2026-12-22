#!/bin/bash
# Keeps chess.ruari.dev level with main on GitHub. Cron runs this every five minutes (see deploy/README.md).
# Most runs find nothing new and say nothing. When main has moved, it pulls, tests and builds off to the side,
# then switches the site over in one step. Until that moment, and if anything fails, the old version is served.
#
#   releases/<commit>/   one finished build each, the last few kept
#   releases/current     link to the one being served
#   releases/assets/     hashed files from every recent build, so a tab opened before a deploy still finds its own
#
# A build that fails is tried again on the next two runs, then left until the next commit.
set -u
umask 022

main() {
  cd "$(dirname "$0")/.." || exit 1
  mkdir -p releases/assets
  local site=${SITE_URL:-http://127.0.0.1/} host=${SITE_HOST:-chess.ruari.dev} tries=3 keep=5
  local complaint=releases/.complaint failures=releases/.failures

  exec 9>>releases/.lock
  flock -n 9 || quiet "another run is still going"

  export GIT_SSH_COMMAND='ssh -o BatchMode=yes -o ConnectTimeout=20 -o ServerAliveInterval=15 -o ServerAliveCountMax=4'
  local out new live short failed
  out=$(timeout -k 10s 2m git fetch --quiet origin main 2>&1) || complain "could not fetch main from GitHub: $out"
  new=$(git rev-parse origin/main)
  short=${new:0:7}
  live=$(basename "$(readlink releases/current)")
  if [ "$new" = "$live" ]; then
    rm -f "$complaint" "$failures"
    quiet "already serving main at $short"
  fi

  # The file holds "<commit> <failed tries>".
  failed=$(awk -v commit="$new" '$1 == commit { print $2 }' "$failures" 2>/dev/null)
  failed=${failed:-0}
  [ "$failed" -lt "$tries" ] || quiet "$short failed $tries times; waiting for the next commit"

  [ "$(git symbolic-ref --short -q HEAD)" = main ] || complain "not deploying $short: this copy is not on main"
  [ -z "$(git status --porcelain --untracked-files=no)" ] || complain "not deploying $short: this copy has uncommitted changes"
  out=$(git merge --quiet --ff-only "$new" 2>&1) || complain "not deploying $short: git would not fast-forward: $out"

  say "deploying $short: $(git log -1 --format=%s)"
  if out=$(build "releases/$new" 2>&1) && out=$(switch_to "$new" "$live" 2>&1); then
    rm -f "$complaint" "$failures"
    say "serving $short"
    clean_up "$new"
  else
    printf '%s %s\n' "$new" $((failed + 1)) > "$failures"
    say "$short DID NOT DEPLOY (try $((failed + 1)) of $tries). Still serving ${live:0:7}."
    printf '%s\n' "$out" | tail -25
    exit 1
  fi
}

say() { echo "$(date -u +%FT%TZ)  $*"; }
quiet() { [ -t 1 ] && say "$*"; exit 0; } # silent under cron, one line when run by hand

# Logged once under cron, until it changes or goes away. Always shown when run by hand.
complain() {
  { [ ! -t 1 ] && [ "$(cat "$complaint" 2>/dev/null)" = "$*" ]; } || say "$*"
  printf '%s\n' "$*" > "$complaint"
  exit 1
}

# Chained with && because bash ignores `set -e` in a function called from an `if`.
build() {
  set +u # nvm trips over it
  local to=$1 run="nice -n 10 timeout -k 30s 10m"
  . "$HOME/.nvm/nvm.sh" &&
    $run npm ci --include=dev --no-audit --no-fund &&
    $run npm test &&
    rm -rf "$to" &&
    $run npm run build -- --outDir "$to" --emptyOutDir &&
    [ -s "$to/index.html" ] &&
    ls "$to"/assets/index-*.js
}

switch_to() {
  local new=$1 old=$2
  # In place before the page that asks for them. Files already being served are left alone.
  cp -R --update=none "releases/$new/assets/." releases/assets/ || return 1
  # Counts the 30 days from when a version was last served, not from when it was built.
  (cd "releases/$new/assets" && find . -type f) | (cd releases/assets && xargs touch -c)
  if [ -d "releases/$old/assets" ]; then (cd "releases/$old/assets" && find . -type f) | (cd releases/assets && xargs touch -c); fi

  point_at "$new" || return 1
  if ! works "$new"; then
    echo "the site did not serve the new version, so it went back to the old one"
    [ -z "$old" ] || point_at "$old"
    return 1
  fi
}

# Renaming over the old link is one step, so there's no moment without a site.
point_at() { ln -sfn "$1" releases/.next && mv -T releases/.next releases/current; }

# The page is the new one, and the script it starts with is there.
works() {
  local page script
  page=$(curl -fsS -m 10 -H "Host: $host" "$site") || return 1
  [ "$page" = "$(cat "releases/$1/index.html")" ] || return 1
  script=$(grep -o 'assets/index-[^"]*\.js' <<< "$page" | head -1)
  [ -n "$script" ] && curl -fsS -m 10 -o /dev/null -H "Host: $host" "$site$script"
}

clean_up() {
  find releases/assets -type f -mtime +30 -delete
  ls -1dt releases/*/ | grep -E '/[0-9a-f]{40}/$' | grep -v "$1" | tail -n +"$keep" | xargs -r rm -rf
}

main "$@"
exit
