#!/bin/bash
# Chạy trên máy ảo: tạo khóa và mật khẩu lần đầu (chạy lại không đổi gì), rồi in cấu hình cho agent Windows.
# Dùng: setup.sh <khóa công khai của Windows> <địa chỉ máy ảo>
set -euo pipefail
umask 077
WIN=$1 IP=$2
k() { kubectl -n cloudlab "$@"; }
kubectl get ns cloudlab >/dev/null 2>&1 || kubectl create ns cloudlab >&2

if ! k get configmap chain >/dev/null 2>&1; then
  d=$(mktemp -d); trap 'rm -rf "$d"' EXIT
  pub() { openssl pkey -in "$1" -pubout -outform DER | tail -c 32 | base64 -w0 | tr '+/' '-_' | tr -d '='; }
  rnd() { openssl rand -hex "$1"; }
  for n in chain-0 chain-1 chain-2 console; do openssl genpkey -algorithm ed25519 -out "$d/$n.pem"; done
  ak=$(rnd 10) sk=$(rnd 24) wak=$(rnd 10) wsk=$(rnd 24)
  cat > "$d/s3.json" <<EOF
{"identities":[
 {"name":"console","credentials":[{"accessKey":"$ak","secretKey":"$sk"}],"actions":["Admin","Read","List","Write"]},
 {"name":"winhost","credentials":[{"accessKey":"$wak","secretKey":"$wsk"}],"actions":["Read:lab","List:lab","Write:lab"]}]}
EOF
  cat > "$d/chain.json" <<EOF
{"chainId":"cloudlab-$(rnd 4)","bits":16,"legacy":0,
 "validators":{"chain-0":"$(pub "$d/chain-0.pem")","chain-1":"$(pub "$d/chain-1.pem")","chain-2":"$(pub "$d/chain-2.pem")"},
 "signers":{"console":"$(pub "$d/console.pem")","winhost":"$WIN"}}
EOF
  printf 'ADMIN_PASSWORD=%s\nAGENT_PASSWORD=%s\nS3_ACCESS_KEY=%s\nS3_SECRET_KEY=%s\n' "$(rnd 9)" "$(rnd 24)" "$ak" "$sk" > "$d/console.env"
  printf '{"endpoint":"http://%s:8333","accessKey":"%s","secretKey":"%s","bucket":"lab"}' "$IP" "$wak" "$wsk" > "$d/winhost.json"
  {
    k create secret generic chain-keys --from-file="$d/chain-0.pem" --from-file="$d/chain-1.pem" --from-file="$d/chain-2.pem"
    k create secret generic console-key --from-file="$d/console.pem"
    k create secret generic console --from-env-file="$d/console.env"
    k create secret generic storage --from-file="$d/s3.json"
    k create secret generic winhost --from-file="$d/winhost.json"
    k create configmap chain --from-file="$d/chain.json"   # tạo cuối cùng: có nó nghĩa là đã đủ bộ
  } >&2
fi

chain=$(k get configmap chain -o jsonpath='{.data.chain\.json}')
# Nâng cấp từ bản chưa có chữ ký chuyển giao: kiểu chuyển cũ chỉ còn hợp lệ tới khối hiện tại
if ! grep -q '"legacy"' <<<"$chain"; then
  k scale deployment/console --replicas=0 >&2
  k wait --for=delete pod -l app=console --timeout=60s >&2
  height=0
  for n in 0 1 2; do
    h=$(k exec chain-$n -- node -e 'fetch("http://127.0.0.1:8080/status").then(r => r.json()).then(s => console.log(s.height))')
    [ "$h" -le "$height" ] || height=$h
  done
  chain=$(HEIGHT=$height python3 -c 'import json, os, sys; c = json.load(sys.stdin); c["legacy"] = int(os.environ["HEIGHT"]); print(json.dumps(c, indent=1))' <<<"$chain")
  k create configmap chain --from-literal=chain.json="$chain" --dry-run=client -o yaml | k replace -f - >&2
  echo "Mốc chuyển kiểu cũ: khối $height" >&2
fi
grep -qF "\"$WIN\"" <<<"$chain" || { echo "Khóa .secrets/winhost.pem khác khóa đã đăng ký trên chuỗi" >&2; exit 1; }
sec() { k get secret "$1" -o "jsonpath={.data.$2}" | base64 -d; }
CHAIN=$chain S3=$(sec winhost 'winhost\.json') PW=$(sec console AGENT_PASSWORD) ADMIN=$(sec console ADMIN_PASSWORD) IP=$IP python3 -c '
import json, os
e = os.environ
print(json.dumps({"chain": json.loads(e["CHAIN"]), "admin": e["ADMIN"],
  "agent": {"api": "http://%s/cloud" % e["IP"], "password": e["PW"], "s3": json.loads(e["S3"])}}))'
