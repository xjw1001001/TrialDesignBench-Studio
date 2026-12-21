#!/bin/bash
# Invoked from the Studio checkout. No task text, R program or browser-supplied
# command enters this script. Each run has its own private exchange directory.
set -euo pipefail
umask 077
base=${STUDIO_HARBOR_HOME:-/opt/tdb-harbor-studio}
dir=$1
if [[ "$dir" != /* ]]; then dir=$(wslpath -a -u "$dir"); fi
id=$(basename "$dir")
[[ "$id" =~ ^[0-9a-f]{32}$ && -s "$dir/task.json" ]]
if [[ "$(basename "$(dirname "$dir")")" == harbor-single ]]; then
    mode=(--single)
else
    [[ -d "$dir/exchange" ]]
    mode=(--exchange "$dir/exchange")
fi
export PATH="$base/venv/bin:$base/tools/usr/bin:$base/tools/usr/sbin:/usr/local/bin:/usr/bin:/bin"
export DOCKER_CONFIG="$base/docker-config"
export DOCKER_HOST="unix://$base/docker.sock"
export HARBOR_TELEMETRY=0
export PYTHONDONTWRITEBYTECODE=1
export PYTHONUTF8=1
unset PYTHONHOME PYTHONPATH DOCKER_CONTEXT COMPOSE_FILE COMPOSE_PROJECT_NAME
if ! docker info >/dev/null 2>&1; then
    # Only the dedicated local daemon. Never modify Docker Desktop or a system daemon.
    [[ -x "$base/tools/usr/bin/dockerd" ]]
    LD_LIBRARY_PATH="$base/tools/usr/lib/x86_64-linux-gnu" nohup "$base/tools/usr/bin/dockerd" \
        --data-root="$base/state" --exec-root="$base/exec" --host="$DOCKER_HOST" \
        --group=root --pidfile="$base/daemon.pid" --iptables=false --ip6tables=false \
        --ip-forward=false --ip-masq=false --bridge=none --log-driver=local \
        </dev/null >>"$base/daemon.log" 2>&1 &
    for i in {1..35}; do
        if docker info >/dev/null 2>&1; then break; fi
        sleep 1
    done
fi
mkdir -p "$base/jobs"
exec "$base/venv/bin/python" -B -m scripts.harbor_pair \
    --input "$dir/task.json" --output "$dir/result.json" --image tdb-studio-r:2 \
    "${mode[@]}" --jobs-dir "$base/jobs/$id"
