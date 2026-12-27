# FNBOSAI — Đợt 1 / Bước 4

Nền tảng POS & quản trị chuỗi F&B Multi-Tenant SaaS. Bước này gồm POS, kho/BOM, báo cáo doanh thu & Food Cost %, đối soát quỹ, audit log và kiểm thử đa tenant.

## Cổng & cơ sở dữ liệu (độc lập)

| Thành phần | Cổng |
| --- | --- |
| PostgreSQL 15 (`fnbosai_dev`) | host **5434** |
| `fnb-api` | **4100** |
| `fnb-web` | **3201** |
| Print Bridge (local) | **4110** |

Không dùng cổng 5432 / 5433 / 3200 của dự án khác.

## Chạy local

```bash
# 1. Database
docker compose up -d

# 2. Cấu hình mẫu (không commit file .env thật)
cp apps/fnb-api/.env.example apps/fnb-api/.env
cp apps/fnb-web/.env.example apps/fnb-web/.env.local

# 3. Cài đặt
npm install

# 4. Migration + seed (2 tenant CAFE_ALPHA, TEA_BETA)
# Migration/seed dùng user owner `fnbosai`. API runtime dùng `fnbosai_app`.
DATABASE_URL=postgresql://fnbosai:fnbosai_dev@localhost:5434/fnbosai_dev?schema=public npm run prisma:migrate --workspace=fnb-api
DATABASE_URL=postgresql://fnbosai:fnbosai_dev@localhost:5434/fnbosai_dev?schema=public npm run prisma:seed --workspace=fnb-api

# 5. Chạy API + Web (2 terminal riêng)
npm run start:dev --workspace=fnb-api
npm run dev --workspace=fnb-web
```

Trình duyệt chỉ gọi `/api` cùng origin cổng **3201**; Next rewrite sang API `127.0.0.1:4100`. Không gọi thẳng `localhost:4100` từ trang web.

### Chạy lại web local ổn định

1. Chỉ dừng tiến trình FNBOSAI trên cổng **3201** / **4100** / **4110**. Không dừng cổng 3200.
2. Không chạy `npm run build --workspace=fnb-web` khi `next dev` đang chạy — hai lệnh dùng chung thư mục `.next` sẽ làm cache lệch (`Cannot find module './xxx.js'`, trang 500, trình duyệt báo Failed to fetch).
3. Nếu web lỗi sau build hoặc cache hỏng:
   ```bash
   # dừng đúng process đang giữ 3201, rồi:
   rm -rf apps/fnb-web/.next
   npm run dev --workspace=fnb-web
   ```
4. Nếu vừa sửa rewrite/`next.config.ts`, phải restart `fnb-web`.
5. Kiểm tra: `curl http://localhost:3201/api/health` và mở http://localhost:3201/pos
6. Không gọi API vòng lặp từ POS: phiên đăng nhập được giữ ổn định trong state, tránh `getUser()` tạo object mới mỗi lần render làm effect tải menu/cảnh báo kho chạy liên tục và trình duyệt báo `Failed to fetch` khi tìm bill.

- Web Admin: http://localhost:3201/login  
- POS PIN: http://localhost:3201/pos/pin  
- POS bán hàng: http://localhost:3201/pos  
- API health: http://localhost:4100/api/health  
- Print Bridge simulator: http://localhost:4110/health
- Kho & BOM: http://localhost:3201/admin/inventory
- Báo cáo: http://localhost:3201/admin/reports
- Audit log: http://localhost:3201/admin/audit

## Bill đã thanh toán trước Bước 3

Các bill PAID trước khi bật trừ kho BOM **không** bị trừ kho ngược. Tồn kho bắt đầu từ phiếu nhập seed / nhập kho thực tế sau Bước 3. Nếu cần khớp sổ với doanh thu cũ, quản lý lập phiếu kiểm kê hoặc phiếu điều chỉnh thủ công; không chạy job tự động trừ BOM cho bill cũ.

Khi huỷ/hoàn bill cũ không có phiếu `SALE_BOM`, hệ thống chỉ đổi trạng thái bill, không hoàn kho.

## Tài khoản seed (dev)

Mật khẩu web chung: `Owner@123`

| Tenant | Email Owner | PIN thu ngân |
| --- | --- | --- |
| `CAFE_ALPHA` | `owner@cafe-alpha.local` | `111111` |
| `TEA_BETA` | `owner@tea-beta.local` | `222222` |

## Kiểm thử

```bash
npm run build --workspace=fnb-api
npm run build --workspace=fnb-web
npm run build --workspace=print-bridge
npx tsc --noEmit -p apps/fnb-api
npx tsc --noEmit -p apps/fnb-web
npx tsc --noEmit -p apps/print-bridge
npm run test --workspace=fnb-api
npm run test --workspace=fnb-web
```

## Cách tính báo cáo Đợt 1

- Doanh thu = tổng `grandTotal` bill `PAID` trừ bill `REFUNDED`. Bill `VOIDED` không tính.
- `grandTotal` đã gồm VAT và đã trừ giảm giá. VAT = `taxTotal`; giảm giá = `discountTotal`; hoàn tiền = `grandTotal` bill `REFUNDED`.
- Ngày báo cáo theo `timezone` và `businessDayCutoff` của chi nhánh.
- Food Cost % = giá vốn snapshot BOM lúc bán / doanh thu dòng món. Bill trước Bước 3 thiếu snapshot được đánh dấu thiếu dữ liệu, không coi giá vốn = 0.
- Nhập–Xuất–Tồn lấy từ thẻ kho. Hao hụt tách riêng. Phiếu hao hụt phân loại lại sau huỷ/hoàn không trừ kho lần hai.
- Đối soát quỹ theo ca: tiền đầu ca + tiền mặt bill còn `PAID` + thu − chi; VietQR và hoàn tiền ghi riêng.
