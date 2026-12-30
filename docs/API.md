# API

Địa chỉ gốc trên máy lab: `http://<IP máy ảo>/cloud`

## Quy ước

- Đăng nhập trả cookie `vault_sid`; các lần gọi sau gửi kèm cookie này.
- Mọi yêu cầu khác `GET` phải có header `X-App: 1`.
- Dữ liệu trả về là JSON, trừ API tải file. Lỗi có dạng `{"error": "nội dung"}`.

| Mã | Ý nghĩa |
|---|---|
| 400 | dữ liệu sai |
| 401 | chưa đăng nhập, hoặc sai tên hay mật khẩu |
| 403 | không có quyền, hoặc không giữ tài sản này |
| 404 | không tồn tại |
| 409 | trùng tên, hoặc nội dung không khớp blockchain |
| 413 | file quá lớn (tài sản tối đa 20 MB) |
| 423 | tài khoản đang bị phong tỏa |
| 429 | thử quá nhiều lần |
| 502 | node blockchain từ chối hoặc lỗi bên trong |
| 503 | hệ thống đang khởi động, thử lại sau |
| 507 | máy ảo sắp hết dung lượng |

## Tài khoản

| API | Gửi | Trả về |
|---|---|---|
| `POST /api/register` | `{"name","password"}` | `{"name"}` và cookie |
| `POST /api/login` | `{"name","password"}` | `{"name"}` và cookie |
| `POST /api/logout` | | `{"ok":true}` |
| `POST /api/my/password` | `{"old","password"}` | `{"ok":true}`, đăng xuất các nơi khác |

Tên gồm 2 đến 20 chữ thường không dấu hoặc số. Mật khẩu từ 8 ký tự.

## Tài sản và chữ ký

| API | Việc | Trả về |
|---|---|---|
| `GET /api/my/state` | mọi thứ của người đang đăng nhập | `name, code, admin, frozen, assets[], receipts[], log[], cases[]` |
| `POST /api/my/asset?name=` | tạo tài sản, thân là nội dung file | `{"id","confirmed"}` |
| `GET /api/my/asset?id=` | tải nội dung đã giải mã | file |
| `DELETE /api/my/asset?id=` | xóa tài sản | `{"confirmed"}` |
| `POST /api/my/transfer?id=&to=` | chuyển cho tài khoản `to` | `{"confirmed","receipt","nodes":{"ok","total"}}` |
| `GET /api/my/trail?id=` | dấu vết chuyển giao | danh sách bước |
| `DELETE /api/my/signature?id=` | xóa chữ ký khỏi ví (`id` là `receipt`) | `{"asset"}` |
| `POST /api/my/signature?id=` | ký lại chữ ký đã xóa | `{"ok":true}` |

`proof` của tài sản: `origin` tự tạo, `ok` khớp chữ ký, `checking` đang đối chiếu, `stolen` bị báo ăn cắp, `waived` admin đã xác nhận.

## Admin

| API | Việc |
|---|---|
| `GET /api/admin/chain/overview` | toàn bộ tài sản, tài khoản, vụ việc, giao dịch ở dạng mã |
| `POST /api/admin/chain/resolve?id=&verdict=clear\|confirm` | mở khóa hoặc xác nhận ăn cắp |
| `GET /api/admin/chain/raw?id=` | tải bản mã hóa |
| `GET /api/state` | kho chung, node, đĩa, 12 khối mới nhất |
| `GET`, `PUT`, `DELETE /api/file?key=` | tải, ghi, xóa file trong kho chung |
| `POST /api/sign?key=` | chấp nhận và ký bản hiện tại |
| `POST /api/give?key=&to=` | chuyển file từ kho chung thành tài sản của `to` |

## Agent Windows

Dùng Basic auth với tài khoản máy riêng, chỉ được gọi 3 API:

| API | Việc |
|---|---|
| `GET /api/blocks?from=` | lấy tối đa 500 khối |
| `GET /api/disk` | dung lượng máy ảo |
| `POST /api/tx` | gửi giao dịch đã ký |

## Kiểm tra sức khỏe

`GET /healthz` báo tiến trình còn sống. `GET /readyz` trả 200 khi đã đọc xong blockchain (hoặc sau 40 giây).

## API nội bộ của node (cổng 8080, chỉ console gọi được)

`GET /status`, `GET /blocks?from=`, `POST /tx`.

## Ví dụ chạy thật

Các lệnh dưới đây gọi từ máy Windows tới máy ảo bằng tài khoản lab. Mật khẩu, cookie và thông tin riêng đã được che, mã dài được rút gọn.

### Đăng nhập

```bash
curl -X POST -H "X-App: 1" "$BASE/api/login" \
  -d '{"name":"labc","password":"***"}'
```

Trả về `200`:

```json
{
  "name": "labc"
}
```

### Tạo tài sản

```bash
curl -X POST -H "X-App: 1" -b "vault_sid=***" "$BASE/api/my/asset?name=vi-du.txt" \
  --data-binary @vi-du.txt
```

Trả về `200`:

```json
{
  "id": "382f20dc41f6…",
  "confirmed": true
}
```

### Đọc lại nội dung

```bash
curl -b "vault_sid=***" "$BASE/api/my/asset?id=<mã>"
```

Trả về `200`:

```text
Xin chao tu Cloud Lab

```

### Chuyển cho labd

```bash
curl -X POST -H "X-App: 1" -b "vault_sid=***" "$BASE/api/my/transfer?id=<mã>&to=labd"
```

Trả về `200`:

```json
{
  "confirmed": true,
  "receipt": "272c724a25ad…",
  "nodes": {
    "ok": 3,
    "total": 3
  }
}
```

### Người cũ không còn mở được

```bash
curl -b "vault_sid=***" "$BASE/api/my/asset?id=<mã>"
```

Trả về `403`:

```json
{
  "error": "Bạn không giữ tài sản này"
}
```

### Người nhận xem dấu vết

```bash
curl -b "vault_sid=***" "$BASE/api/my/trail?id=<mã>"
```

Trả về `200`:

```json
[
  {
    "type": "create",
    "from": "54f37f441418…",
    "to": "",
    "receipt": "",
    "block": "000005951925…"
  },
  {
    "type": "send",
    "from": "54f37f441418…",
    "to": "6b83ef35147c…",
    "receipt": "272c724a25ad…",
    "check": "ok",
    "block": "00004b064eb9…"
  }
]
```

### Người thường gọi API của admin

```bash
curl -b "vault_sid=***" "$BASE/api/admin/chain/overview"
```

Trả về `403`:

```json
{
  "error": "Tài khoản này không có quyền"
}
```

### Chưa đăng nhập

```bash
curl "$BASE/api/my/state"
```

Trả về `401`:

```json
{
  "error": "Chưa đăng nhập"
}
```
