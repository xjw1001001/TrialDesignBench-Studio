#!/bin/bash
# One-time provisioning for a dedicated Ubuntu 24.04 WSL2 distribution.
set -euo pipefail
umask 077
base=/opt/tdb-harbor-studio
source /etc/os-release
if [[ $EUID != 0 || $ID != ubuntu || $VERSION_ID != 24.04 || $(uname -m) != x86_64 ]]; then
    echo "Use root on Ubuntu 24.04 x86-64." >&2
    exit 1
fi
command -v uv >/dev/null && [[ -x /usr/bin/python3.12 ]] || {
    echo "Install uv and Python 3.12 in the WSL distribution first." >&2
    exit 1
}
# Fail on an existing directory or symlink. No upgrades, cleanup or daemon restart.
mkdir -m 700 "$base"
cd "$base"
unset PYTHONHOME PYTHONPATH DOCKER_CONTEXT DOCKER_TLS_VERIFY DOCKER_CERT_PATH
export UV_CACHE_DIR="$base/uv-cache" UV_PYTHON_DOWNLOADS=never
uv venv --python /usr/bin/python3.12 "$base/venv"
uv pip install --python "$base/venv/bin/python" harbor==0.23.0

# Read the distro's signed sources, keeping package lists and downloads local.
mkdir -p apt/{empty,lists/partial,cache,log} deb tools docker-config/cli-plugins image-debs/partial
export APT_CONFIG="$base/apt/config"
cat >"$APT_CONFIG" <<EOF
Dir::Etc::parts "$base/apt/empty";
Dir::Etc::main "/dev/null";
Dir::State::lists "$base/apt/lists";
Dir::Cache "$base/apt/cache";
Dir::Log "$base/apt/log";
Acquire::Languages "none";
EOF
apt-get update
(
    cd deb
    apt-get download docker.io docker-compose-v2 containerd runc libnftnl11 libnftables1 libjansson4
    for file in *.deb; do dpkg-deb -x "$file" "$base/tools"; done
)
ln -s "$base/tools/usr/libexec/docker/cli-plugins/docker-compose" docker-config/cli-plugins/docker-compose

# Resolve from an empty dpkg status so the image includes its own dependencies.
apt-get -y --no-install-recommends --download-only -o Dir::State::status=/dev/null \
    -o "Dir::Cache::archives=$base/image-debs" install base-files base-passwd bash coreutils \
    findutils grep sed gawk tar gzip procps util-linux python3 r-base-core=4.3.3-2build2 dash debianutils
root="$base/rootfs"
(
    umask 022
    mkdir -p "$root"/{usr/bin,usr/sbin,usr/lib,usr/lib64,app,root,run,tmp,dev,proc,sys,etc,logs}
    for name in bin sbin lib lib64; do ln -s "usr/$name" "$root/$name"; done
    for file in image-debs/*.deb; do dpkg-deb -x "$file" "$root"; done
    cd "$root"
    chmod 1777 tmp
    for name in passwd group; do cp "usr/share/base-passwd/$name.master" "etc/$name"; done
    cp usr/lib/R/etc/Renviron.ucf etc/R/Renviron
    ln -sf dash usr/bin/sh
    ln -sf gawk usr/bin/awk
    ln -sf which.debianutils usr/bin/which
    for name in lapack blas; do
        ln -sf "$name/lib$name.so.3" "usr/lib/x86_64-linux-gnu/lib$name.so.3"
    done
    ldconfig -r "$root"
)

# Match harbor_runtime.sh. Do not connect to any existing Docker daemon.
export PATH="$base/tools/usr/bin:$base/tools/usr/sbin:/usr/local/bin:/usr/bin:/bin"
export DOCKER_CONFIG="$base/docker-config" DOCKER_HOST="unix://$base/docker.sock"
LD_LIBRARY_PATH="$base/tools/usr/lib/x86_64-linux-gnu" nohup "$base/tools/usr/bin/dockerd" \
    --data-root="$base/state" --exec-root="$base/exec" --host="$DOCKER_HOST" \
    --group=root --pidfile="$base/daemon.pid" --iptables=false --ip6tables=false \
    --ip-forward=false --ip-masq=false --bridge=none --log-driver=local \
    </dev/null >>"$base/daemon.log" 2>&1 &
for i in {1..35}; do
    if docker info >/dev/null 2>&1; then break; fi
    sleep 1
done
docker info >/dev/null
docker compose version
tar -C "$root" -cf - . | docker import --change 'ENV LANG=C.UTF-8' --change 'WORKDIR /app' \
    --change 'CMD ["/bin/bash"]' - tdb-studio-r:2
docker run --rm --pull=never --network=none --user 60101:60101 -e HOME=/tmp tdb-studio-r:2 \
    sh -ec "command -v tar; Rscript --vanilla -e 'print(qnorm(.9))'; python3 -c 'import json,subprocess,hashlib'"
