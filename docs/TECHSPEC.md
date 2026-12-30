# Tech spec: Cloud Lab Simulator

Phòng lab mô phỏng một cloud platform cỡ nhỏ có blockchain P2P để theo dõi quyền sở hữu dữ liệu. Đây là dự án học tập, không dùng cho sản phẩm thật.

## 1. Mục tiêu

1. Cloud lưu file và đẩy file xuống máy Windows như một cloud thật.
2. Mỗi tài sản blockchain chỉ có một người giữ. A chuyển cho B thì A mất tài sản nhưng còn giữ chữ ký chuyển giao.
3. B chỉ chuyển tiếp cho C được khi chữ ký của A khớp; mọi node tự đối chiếu.
4. Mô phỏng sự cố: chữ ký của A bị xóa thì B bị phong tỏa và admin nhận vụ việc.
5. Người dùng chỉ thấy phần của mình. Admin thấy toàn bộ, ở dạng mã.
6. Chỉ dùng phần mềm miễn phí. Mã nguồn không phụ thuộc gói npm nào.

## 2. Kiến trúc

```mermaid
flowchart LR
  subgraph W[Máy Windows]
    UI[Trình duyệt]
    AG[Agent đồng bộ<br/>CloudDrive, CloudUpload]
  end
  subgraph V[Máy ảo CentOS Stream 10, k3s]
    T[Traefik :80 /cloud]
    C[Console<br/>Node.js]
    S[(SeaweedFS S3 :8333<br/>bucket lab, vault)]
    N0[chain-0]
    N1[chain-1]
    N2[chain-2]
  end
  UI -->|HTTP| T
  AG -->|HTTP| T
  AG -->|S3| S
  T --> C
  C -->|S3| S
  C -->|HTTP :8080| N0 & N1 & N2
  N0 <-->|TCP :7000| N1
  N1 <-->|TCP :7000| N2
  N0 <-->|TCP :7000| N2
```

| Thành phần | Mã nguồn | Việc |
|---|---|---|
| Console | `cloud/` | giao diện, tài khoản, mã hóa tài sản, tuần tra chữ ký |
| Node blockchain | `chain/node.mjs` | P2P, đào khối, kiểm tra giao dịch |
| Luật của chuỗi | `lib/core.mjs` | dùng chung cho node, console và agent |
| Agent Windows | `agent/agent.mjs` | đồng bộ bucket `lab`, tự kiểm tra cả chuỗi |
| Kho lưu trữ | SeaweedFS 4.59 | S3, bucket `lab` (kho chung) và `vault` (tài sản mã hóa) |

## 3. Blockchain

| Mục | Giá trị |
|---|---|
| Chữ ký | Ed25519 cho giao dịch, khối và xác thực giữa các node |
| Băm | SHA-256 |
| Proof of work | 16 bit |
| Tạo khối | chỉ khi có giao dịch chờ và nối được với đa số (2/3 node) |
| Chọn nhánh | chuỗi dài hơn thắng; bằng nhau thì mã băm nhỏ hơn thắng |
| P2P | TCP 7000, mỗi tin một dòng JSON, hai bên ký số ngẫu nhiên của nhau trước khi trao đổi |

**Tin nhắn P2P:** `hi` (số ngẫu nhiên), `auth` (tên và chữ ký), `head` (khối mới nhất), `get` (xin khối), `blocks` (gửi khối), `tx` (giao dịch).

**Loại giao dịch**

| Loại | Ai ký | Ý nghĩa |
|---|---|---|
| `record`, `delete` | console hoặc agent | ghi hoặc xóa file trong kho chung |
| `account` | console | đăng ký khóa công khai của tài khoản |
| `create` | chủ tài sản | tạo tài sản |
| `send` | người đang giữ | chuyển; kèm `receipt` và `proof` |
| `burn` | người đang giữ | xóa tài sản |
| `alert` | console | báo thiếu chữ ký, phong tỏa người giữ |
| `resolve` | admin | `clear` mở khóa hoặc `confirm` xác nhận ăn cắp |
| `transfer` | người đang giữ | kiểu cũ, chỉ hợp lệ tới khối `legacy` |

## 4. Chuyển giao và chữ ký

```mermaid
sequenceDiagram
  participant A
  participant Cloud
  participant P2P as 3 node P2P
  participant B
  A->>Cloud: chuyển cho B
  Cloud->>Cloud: mã hóa lại bằng khóa của B
  Cloud->>Cloud: A ký, chữ ký gốc lưu trong ví của A
  Cloud->>P2P: send (receipt = SHA-256 của chữ ký)
  P2P-->>Cloud: đã ghi vào khối
  Cloud->>Cloud: xóa bản mã cũ của A
  B->>Cloud: chuyển tiếp cho C
  Cloud->>P2P: send (proof = chữ ký gốc của A)
  P2P->>P2P: SHA-256(proof) = receipt và Ed25519 đúng?
  P2P-->>B: khớp thì nhận, không thì từ chối
```

A ký chuỗi JSON `[chainId, "receipt", tài sản, bản cũ, bản mới, mã A, mã B]`.

### Khi chữ ký biến mất

1. Console đối chiếu ví chữ ký mỗi 3 giây. Thiếu hai lần liên tiếp thì gửi `alert`; nếu B dùng tài sản trước đó thì báo ngay.
2. Node từ chối mọi giao dịch của B và mọi lần chuyển tới B.
3. Admin xem bằng chứng rồi ký `resolve`.
4. Kho hỏng, hoặc hơn 3 chữ ký mất cùng lúc: chỉ báo sự cố, không khóa ai.

### Khác với blockchain thật

Trong Bitcoin hay Ethereum, chữ ký nằm trong giao dịch trên chuỗi nên A không xóa được, và B luôn chuyển tiếp được. Ở đây chữ ký gốc nằm ngoài chuỗi để làm được bài lab. Hệ quả: A có thể xóa chữ ký để hại B vô tội. Hệ thống ghi lại ai đã xóa để admin mở khóa.

## 5. Bảo mật

- Tài sản: AES-256-GCM, khóa riêng cho từng bản, bọc bằng X25519 + HKDF cho đúng một người giữ.
- Khóa tài khoản: niêm phong bằng scrypt (N=32768) từ mật khẩu. Quên mật khẩu thì không khôi phục được.
- Phiên: cookie `HttpOnly; SameSite=Strict`, hết hạn sau 1 giờ không dùng, nằm trong bộ nhớ.
- Sai mật khẩu 5 lần thì khóa 1 phút. Tối đa 30 tài khoản mới mỗi giờ.
- CSP chỉ cho mã từ chính máy chủ. File người dùng luôn trả về dạng tải xuống.
- NetworkPolicy: chỉ console gọi được API node, chỉ node nối được cổng P2P. Container không chạy root, hệ thống file chỉ đọc.

**Giới hạn:** chạy HTTP trong mạng NAT; phải tin console vì nó giữ khóa đã mở lúc người dùng đang đăng nhập và là bên ký `alert`; cả 3 node cùng nằm trên một máy ảo; không thu hồi được bản đã tải về.

## 6. Triển khai

`bash deploy.sh` chép mã lên máy ảo và áp dụng `k8s/cloudlab.yaml`.

- Console thay bản mới trước, tắt bản cũ sau. Node thay lần lượt từng cái.
- Chỉ phần có mã thay đổi mới khởi động lại. Chỉ đổi giao diện thì không khởi động lại gì.
- Đổi mã console thì người dùng phải đăng nhập lại.
- Dừng nếu máy ảo còn dưới 8 GB trống. Khi chạy luôn chừa 5 GB.

Địa chỉ máy ảo, khóa SSH và đường dẫn máy ảo VMware nằm trong `config.env` (không đưa lên git). Chép từ `config.example.env` rồi sửa theo máy.

## 7. Kiểm thử

`bash test.sh` chạy 20 test ở 4 bộ: chuỗi và P2P, agent, chữ ký, tài khoản. `node lab/xoa-chu-ky.mjs` chạy 18 bước trên hệ thống thật.

## 8. Hình ảnh chạy thật

Chụp ngày 30/12/2026 trên hệ thống đang chạy, bằng tài khoản lab.

**Tự tạo tài khoản**

![Tự tạo tài khoản](images/01-dang-ky.png)

**C xem tài sản và dấu vết A → B → C**

![C xem tài sản và dấu vết A → B → C](images/02-tai-san-va-dau-vet.png)

**Ví chữ ký của A**

![Ví chữ ký của A](images/03-vi-chu-ky.png)

**B bị báo ăn cắp và phong tỏa**

![B bị báo ăn cắp và phong tỏa](images/04-canh-bao-an-cap.png)

**Tổng quan của admin**

![Tổng quan của admin](images/05-tong-quan-admin.png)

**Vụ việc kèm bằng chứng**

![Vụ việc kèm bằng chứng](images/06-vu-viec.png)

**Ba node P2P và các khối**

![Ba node P2P và các khối](images/07-mang-p2p.png)

**Toàn bộ blockchain ở dạng mã**

![Toàn bộ blockchain ở dạng mã](images/08-toan-bo-blockchain.png)
