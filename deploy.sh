#!/bin/bash
# Triển khai từ Windows (Git Bash) lên máy ảo. Chạy lại được nhiều lần, dữ liệu giữ nguyên.
set -euo pipefail
cd "$(dirname "$0")"
export TMPDIR="$PWD/.tmp"; mkdir -p .tmp .secrets   # file tạm nằm trong dự án
[ -f config.env ] || { echo "Chưa có config.env. Chép config.example.env thành config.env rồi sửa theo máy của bạn."; exit 1; }
cfg() { local v; v=$(sed -n "s/^$1=//p" config.env | tr -d '\r'); [ -n "$v" ] || { echo "config.env thiếu $1" >&2; return 1; }; printf %s "$v"; }
IP=$(cfg VM_IP); DIR=$(cfg VM_DIR); VM_USER=$(cfg VM_USER); KEY=$(cfg SSH_KEY); HOSTS=$(cfg SSH_KNOWN_HOSTS)
vm() { ssh -i "$KEY" -o IdentitiesOnly=yes -o BatchMode=yes -o UserKnownHostsFile="$HOSTS" "$VM_USER@$IP" "$@"; }

[ -f .secrets/winhost.pem ] || openssl genpkey -algorithm ed25519 -out .secrets/winhost.pem
PUB=$(node -e 'import("./lib/core.mjs").then(m=>process.stdout.write(m.loadKey(require("fs").readFileSync(".secrets/winhost.pem")).pub))')

echo "== Chép mã nguồn lên máy ảo"
tar -cf - lib chain cloud agent/agent.mjs k8s test lab setup.sh deploy.sh README.md docs .gitignore | vm "mkdir -p $DIR && cd $DIR && rm -rf lib chain cloud test lab && tar -xf -"

echo "== Tạm dừng đồng bộ Windows"
[ ! -d agent/data ] || touch agent/data/stop

echo "== Khóa và mật khẩu"
vm "bash $DIR/setup.sh $PUB $IP" | node -e '
const fs=require("fs"),o=JSON.parse(fs.readFileSync(0,"utf8")),w=(f,t)=>fs.writeFileSync(".secrets/"+f,t);
w("chain.json",JSON.stringify(o.chain,null,1));w("agent.json",JSON.stringify(o.agent,null,1));
w("dang-nhap.txt",`Trang cloud: ${o.agent.api}/\nTên: admin\nMật khẩu: ${o.admin}\n(Đây là mật khẩu ban đầu. Nếu đã đổi trong trang cloud thì dùng mật khẩu mới.)\n`)'

echo "== Triển khai"
vm "bash -s $DIR" <<'EOF'
set -euo pipefail
cd "$1"
free=$(df --output=avail -BG / | tail -1 | tr -dc 0-9)
echo "Máy ảo còn ${free} GB"
[ "$free" -ge 8 ] || { echo "MÁY ẢO THIẾU DUNG LƯỢNG (cần ít nhất 8 GB)"; exit 1; }
k() { kubectl -n cloudlab "$@"; }
mkdir -p .ui && rm -f .ui/* && cp cloud/*.html cloud/*.js cloud/*.css cloud/*.svg .ui/
code=$(k create configmap code --from-file=lib --from-file=chain --from-file=cloud/server.mjs --from-file=cloud/vault.mjs --from-file=cloud/http.mjs --dry-run=client -o yaml)
# Chỉ phần nào có mã thay đổi mới khởi động lại; chỉ đổi giao diện thì không khởi động gì
sum() { { cat "$@"; k get configmap chain -o jsonpath='{.data}'; } | sha256sum | cut -c1-16; }
CHAIN=$(sum lib/core.mjs chain/node.mjs) CONSOLE=$(sum lib/*.mjs cloud/*.mjs)
k apply --server-side -f - <<<"$code"
k create configmap ui --from-file=.ui --dry-run=client -o yaml | k apply --server-side -f -
sed "s/CHAIN_HASH/h$CHAIN/; s/CONSOLE_HASH/h$CONSOLE/" k8s/cloudlab.yaml | k apply -f -
k rollout status deployment/storage --timeout=80s & a=$!
k rollout status statefulset/chain --timeout=80s & b=$!
k rollout status deployment/console --timeout=80s & c=$!
wait $a && wait $b && wait $c
EOF
cmd //c "$(cygpath -w "$PWD/start-agent.cmd")" < /dev/null > /dev/null 2>&1
echo "Xong: http://$IP/cloud/ (mật khẩu trong .secrets/dang-nhap.txt)"
