# UAT Đợt 1 — SPEC Mục 8.5

Nhánh: `feat/phase1-step4-reports-audit`  
Môi trường: DB `fnbosai_dev` cổng 5434, API 4100, Web 3201, máy in giả lập 4110.  
Ngày kiểm: 27/12/2026.

| # | Tiêu chí | Kết quả | Bằng chứng |
| --- | --- | --- | --- |
| 1 | Nền tảng chạy độc lập | Đạt | DB 5434 (`fnbosai_dev`), API 4100 `/api/health` 200, Web 3201, print 4110 `/health` 200. SPEC 8.5 ghi Web 3201. |
| 2 | Đăng nhập Web & PIN | Đạt | Test `pin-lock.e2e-spec.ts` pass; audit có `PIN_LOCK_LOCKED`. Đăng nhập owner/thu ngân trên http://localhost:3201/login vào đúng tenant Cafe Alpha. |
| 3 | Cô lập tenant | Đạt | `tenant-isolation.e2e-spec.ts` và Step 4 scan JWT `CAFE_ALPHA` trên endpoint đọc/ghi/xoá/xuất của `TEA_BETA`: 0 rò dữ liệu. Quản lý Q1 không xem báo cáo Q3. |
| 4 | Thực đơn Cafe/Trà sữa | Đạt | `pos-menu.e2e-spec.ts` pass; POS 3201 hiện size/giá chi nhánh. |
| 5 | Bán hàng ≤ 3 chạm | Đạt | POS 3201 mở được, chọn món và thanh toán tiền mặt đã chạy ở Bước 2; UI POS vẫn tải menu sau Bước 4. |
| 6 | Thanh toán đa phương thức | Đạt | `step2-pos.e2e-spec.ts` mixed cash + transfer pass. Dashboard đối soát quỹ hiện TM và QR. |
| 7 | Trừ kho BOM khi thanh toán | Đạt | `step3-inventory.e2e-spec.ts` bán 2 Trà sữa M + trân châu, snapshot giá vốn. |
| 8 | Nguyên tử | Đạt | Step 3 test giả lập lỗi ghi phiếu kho: bill không PAID, tồn không đổi. |
| 9 | Offline & chống trùng | Đạt | Step 2 replay 3 bill offline không trùng. Step 4 replay bill/thanh toán/nhập kho/duyệt kiểm kê không tạo trùng. `api()` chỉ retry GET hoặc ghi có `idempotencyKey`. |
| 10 | Huỷ/hoàn | Đạt | Step 2/3: cần lý do + PIN quản lý, hoàn kho hoặc hao hụt, có audit `ORDER_VOID`. |
| 11 | Ca & quỹ | Đạt | Step 2 chặn đóng ca khi còn bill mở/offline, lệch quỹ cần duyệt. Step 4 đối soát quỹ khớp tiền đầu ca, TM, QR, thu/chi. |
| 12 | In ấn | Đạt | Step 2: 1 bill + 1 phiếu pha chế + 3 tem, in lại sau lỗi máy in. Print simulator 4110 đang chạy. |
| 13 | Kho | Đạt | Step 3: nhập thùng quy đổi, phiếu ghi sổ không sửa, kiểm kê chỉ điều chỉnh sau duyệt. |
| 14 | Báo cáo | Đạt | Step 4: doanh thu khớp bill PAID trừ REFUNDED, loại VOIDED, giờ cắt ngày; Food Cost theo snapshot, bill cũ thiếu giá vốn được đánh dấu; NXT khớp thẻ kho; dashboard 3201 hiện giờ/ngày, top món, Food Cost %, NXT, đối soát quỹ. Thu ngân không thấy giá vốn. |
| 15 | Chất lượng mã | Đạt | `npm run build` và `tsc --noEmit` cho `fnb-api`, `fnb-web`, `print-bridge` xanh. API 28/28 pass, web retry 2/2 pass. Nhánh riêng, chưa push Bước 4, chưa deploy. |

## Ghi chú hiệu năng

Báo cáo dashboard một chi nhánh một ngày: **139 ms**, gồm **300 bill PAID giả lập** cộng bill POS thật cùng chi nhánh/ngày. Ngưỡng yêu cầu: dưới 3 giây.
