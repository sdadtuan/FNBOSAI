# Rà soát FN-0102 và FN-0208 — chuẩn bị Đợt 2

## FN-0102 — Cấu hình thuế, phí dịch vụ, làm tròn

Hiện trạng Đợt 1:

- Bảng `branch_settings` đã có `vat_percent` (mặc định 8), `service_fee_pct` (mặc định 0), `rounding_unit` (mặc định 1000).
- `PricingService.totals()` đọc VAT và đơn vị làm tròn theo chi nhánh khi tính bill.
- Phí dịch vụ đã có cột nhưng **chưa cộng vào grandTotal**.
- Chưa có API/màn hình sửa cấu hình; chưa có hiệu lực theo thời điểm (BR-08).
- Bill lưu `taxTotal` / `grandTotal` tại thời điểm bán, nên đổi cấu hình sau này không làm lệch bill cũ nếu Đợt 2 giữ snapshot.

Việc Đợt 2:

1. API + màn hình cấu hình VAT, phí dịch vụ, làm tròn theo chi nhánh.
2. Áp dụng từ `effectiveFrom`, không sửa bill đã thanh toán.
3. Cộng phí dịch vụ vào công thức tổng tiền và báo cáo.

## FN-0208 — Nhập / xuất menu hàng loạt

Hiện trạng Đợt 1:

- Có CRUD món, size, nhóm tuỳ chọn, giá chi nhánh.
- Chưa có import/export Excel menu, chưa có xem trước và báo lỗi theo dòng.
- Xuất báo cáo CSV/Excel của Bước 4 đã có UTF-8 BOM và chống formula injection; có thể tái sử dụng cho xuất menu.

Việc Đợt 2:

1. Mẫu Excel menu (món, size, giá, nhóm tuỳ chọn).
2. Import xem trước, lỗi theo dòng, không ghi một phần khi còn lỗi chặn.
3. Export menu theo tenant, giới hạn quyền quản lý.
