# Cloud Lab Simulator

Phòng lab học tập: cloud lưu trữ chạy trên máy ảo CentOS (k3s), đồng bộ xuống Windows, và blockchain ngang hàng 3 node dùng chữ ký Ed25519 để theo dõi ai đang giữ dữ liệu.

Tài liệu: [Tech spec](docs/TECHSPEC.md) · [API](docs/API.md)

| | |
|---|---|
| ![Tài sản và dấu vết chuyển giao](docs/images/02-tai-san-va-dau-vet.png) | ![Cảnh báo ăn cắp](docs/images/04-canh-bao-an-cap.png) |
| ![Admin xem vụ việc](docs/images/06-vu-viec.png) | ![Toàn bộ blockchain](docs/images/08-toan-bo-blockchain.png) |

Trang cloud: `http://<IP máy ảo>/cloud/` (đăng nhập hoặc tự tạo tài khoản). Mật khẩu admin ban đầu nằm trong `.secrets/dang-nhap.txt`.

| Thành phần | Chạy ở đâu | Việc |
|---|---|---|
| console | máy ảo, `/cloud/` | trang cloud cho người dùng và admin |
| chain-0, chain-1, chain-2 | máy ảo | blockchain ngang hàng, mỗi node tự kiểm tra chữ ký Ed25519 |
| SeaweedFS | máy ảo, cổng 8333 | kho S3: bucket `lab` (kho chung) và `vault` (tài sản mã hóa, ví chữ ký) |
| agent | Windows | `CloudUpload` lên kho chung, kho chung xuống `CloudDrive` |

- Lần đầu: chép `config.example.env` thành `config.env`, điền địa chỉ máy ảo và khóa SSH. File này không đưa lên git.
- Triển khai hoặc cập nhật: `bash deploy.sh` (Git Bash). Dữ liệu và blockchain giữ nguyên.
- Test: `bash test.sh`
- Đồng bộ trên Windows: `start-agent.cmd`, `stop-agent.cmd`; nhật ký ở `agent/data/agent.log`
- Mật khẩu và khóa: `.secrets/` (không đưa lên git)

## Chuyển blockchain và chữ ký

1. A tạo tài sản. File được mã hóa AES-256-GCM, chỉ A mở được.
2. A chuyển cho B: A ký "tài sản này, bản này, từ A cho B". File được mã hóa lại bằng khóa mới cho B, A mất tài sản.
3. **Chữ ký ở lại trong ví của A.** Blockchain chỉ lưu mã băm SHA-256 của chữ ký.
4. B chuyển tiếp cho C: giao dịch phải kèm đúng chữ ký của A. Cả 3 node tự đối chiếu mã băm và Ed25519; thiếu hoặc sai thì từ chối.
5. "Dấu vết chuyển giao" cho xem đường đi A → B → C. Chỉ người đang giữ và admin xem được.

## Khi chữ ký của A biến mất

- Máy chủ đối chiếu ví chữ ký mỗi 3 giây. Hai lần liên tiếp không thấy chữ ký khớp thì ghi giao dịch `alert` lên blockchain. Nếu B dùng tài sản trước đó thì báo ngay.
- Từ lúc đó tài khoản B bị phong tỏa: không mở, thêm, chuyển, xóa hay nhận tài sản. Các node cũng từ chối giao dịch của B.
- Admin xem bằng chứng ở "Vụ việc cần xem xét" (ai ký, khối nào, ai xóa chữ ký), rồi chọn **Mở khóa** hoặc **Xác nhận ăn cắp**. Quyết định được ký và ghi lên blockchain.
- Kho hỏng hoặc hơn 3 chữ ký mất cùng lúc thì chỉ báo lỗi, không tự khóa ai.
- Nếu B đã chuyển tiếp thì chữ ký của A đã nằm trên blockchain; A xóa sau đó không ảnh hưởng ai.

## Bài lab xóa chữ ký

Chạy tự động: `node lab/xoa-chu-ky.mjs`. Tài khoản lab ở `.secrets/tai-khoan-lab.txt`.

Làm bằng tay:

1. Đăng nhập `laba`, vào **Tài sản**, tải một ảnh lên, bấm **Chuyển**, nhập `labb`.
2. Vào **Ví chữ ký** của `laba`, bấm **Xóa chữ ký**.
3. Đăng nhập `labb`: trang báo blockchain ăn cắp và tài khoản bị phong tỏa.
4. Đăng nhập `admin`, vào **Vụ việc cần xem xét**.

## Ai thấy gì

- Người dùng: chỉ tài sản, chữ ký và giao dịch của mình. Không thấy số khối hay tổng số blockchain.
- Admin: toàn bộ blockchain ở dạng mã, danh sách người dùng, vụ việc, kho chung. Không mở được tài sản của người khác.

## Giới hạn cần biết

- Theo luật của bài lab, A tự xóa chữ ký thì B vô tội vẫn bị khóa. Vì vậy admin luôn thấy ai đã xóa.
- Các node không tự nhìn vào ví chữ ký; chúng tin giao dịch `alert` do máy chủ console ký.
- Người từng giữ tài sản có thể đã tải file về máy; không thu hồi được bản đã tải.
- Máy chủ giữ khóa đã mở trong bộ nhớ lúc người dùng đang đăng nhập, nên phải tin máy chủ khi đó.
- Quên mật khẩu thì không ai mở lại được tài sản của tài khoản đó. Tài khoản không xóa được khỏi blockchain.
- Trang chạy HTTP trong mạng NAT của VMware, chưa có HTTPS.

## Kho chung

1. File vào kho qua mục **Kho chung** của admin hoặc thư mục `CloudUpload`. Bên gửi tính SHA-256 và ký giao dịch.
2. Agent trên Windows tự kiểm tra chữ ký của cả chuỗi, tải file, rồi so SHA-256. Không khớp thì từ chối và giữ bản trên máy.
3. File đưa thẳng vào S3 bằng công cụ khác sẽ ở trạng thái "Chưa ký" đến khi admin bấm "Chấp nhận và ký".

File bị thay hoặc xóa trên máy luôn được chuyển vào `CloudDrive/.trash`, không xóa hẳn.
