# KẾ HOẠCH TRIỂN KHAI CHI TIẾT HỆ THỐNG FNBOSAI (v1.1)

**Sản phẩm:** FNBOSAI — Nền tảng POS & Quản trị Chuỗi F&B Multi-Tenant SaaS
**Chủ sở hữu:** CÔNG TY TNHH GIẢI PHÁP QUẢNG CÁO PTT
**Kho mã nguồn:** https://github.com/sdadtuan/FNBOSAI
**Tài liệu gốc:** `docs/SPEC-FNBOSAI-v1.1.md` (SPEC FNBOSAI v1.1 — 21 phân hệ, BR-01 .. BR-25)
**Phiên bản:** 1.1 | **Ngày:** 26/12/2026 | **Trạng thái:** Dự thảo để triển khai bằng Cursor

> Tài liệu này chuyển SPEC FNBOSAI v1.1 thành kế hoạch thực thi theo từng Bước/Sprint: nhánh Git, phạm vi Database/Backend/Frontend/Hạ tầng, tiêu chí hoàn thành (DoD), quy trình deploy/backup/rollback, kiểm thử, Pilot 2 tuần và Go-Live thương mại. Mã chức năng `FN-xxxx` và quy tắc `BR-xx` trong tài liệu này tham chiếu đúng SPEC v1.1.

## Mục lục

1. Thông tin tài liệu & Tổng quan điều hành (Executive Summary)
2. Kế hoạch triển khai chi tiết từng Bước (WBS Bước 1 → Bước 14)
3. Kế hoạch Hạ tầng, Môi trường & Quy trình Deploy / Backup / Rollback
4. Kế hoạch Kiểm thử (QA/UAT), Pilot 2 tuần & Go-Live Thương mại
5. Quản trị Rủi ro (Risk Register)
6. Phân công vai trò (RACI) & Nhịp quản trị hàng tuần
7. Kế hoạch hành động ngay Tuần 1 (Quick-Start Checklist)
8. Phụ lục: Quy ước chung cho Cursor & Mẫu báo cáo cuối bước

## 1. Thông tin tài liệu & Tổng quan điều hành (Executive Summary)

### 1.1 Thông tin tài liệu

| Hạng mục | Nội dung |
| --- | --- |
| Tên tài liệu | Kế hoạch triển khai chi tiết hệ thống FNBOSAI (v1.1) |
| Sản phẩm | FNBOSAI — Nền tảng POS & Quản trị Chuỗi F&B Multi-Tenant SaaS |
| Đơn vị sở hữu | CÔNG TY TNHH GIẢI PHÁP QUẢNG CÁO PTT (Người đại diện pháp luật: Trương Quốc Tuấn) |
| Repository | https://github.com/sdadtuan/FNBOSAI (repo mới, độc lập) |
| Tài liệu tham chiếu | SPEC FNBOSAI v1.1 (26/12/2026); FRS v3.0 (25/12/2026) |
| Phạm vi kế hoạch | 4 Đợt phát hành, 26 tuần dự kiến, 14 Bước chi tiết (Bước 1 → Bước 14) |
| Chủ sản phẩm | Anh Tuấn (Product Owner, người duyệt "OK deploy") |
| Đơn vị thực thi | Cursor AI trên máy của chủ sở hữu, phối hợp QA / Vận hành Pilot / Kế toán – Pháp lý |
| Đối tượng đọc | Product Owner, Cursor AI (Dev), QA, Vận hành Pilot, Kế toán, Kinh doanh SaaS của PTT |

**Lịch sử phiên bản**

| Bản | Ngày | Nội dung thay đổi |
| --- | --- | --- |
| v1.1 | 26/12/2026 | Bản kế hoạch đầu tiên, đồng bộ SPEC FNBOSAI v1.1: WBS 14 bước, hạ tầng & deploy, QA/UAT, Pilot 2 tuần, Go/No-Go, rủi ro, RACI. |

### 1.2 Mục tiêu & phạm vi kế hoạch

- **Mục tiêu sản phẩm:** Phát hành thương mại FNBOSAI dưới dạng **Multi-Tenant SaaS** cho nhiều thương hiệu F&B bên ngoài, bắt đầu từ nhóm **Cafe / Trà sữa trả trước tại quầy**, có **Kho & BOM trừ tự động ngay khi thanh toán thành công** ngay từ Đợt 1.
- **Mục tiêu quản trị:** Sau Đợt 2, chủ quán thấy **lãi/lỗ thật** (P&L), quản lý nhân sự (HRM), đặt KPI kinh doanh; PTT quản lý tenant, gói cước, hạn dùng qua Super Admin; có AI Agent hỗ trợ nền tảng.
- **Mục tiêu mở rộng:** Đợt 3 mở sang nhà hàng trả sau, QR Order/O2O, hoá đơn điện tử, CRM; Đợt 4 mở sàn giao hàng, đặt bàn, karaoke/bi-a và Mobile App chủ quán.

**Ranh giới độc lập (bắt buộc):**

| Tiêu chí | FNBOSAI | Không dùng chung với |
| --- | --- | --- |
| Repository | `sdadtuan/FNBOSAI` | Repo RNOSAI, repo PTTSHOP |
| Cơ sở dữ liệu | PostgreSQL riêng: dev port host `5434`, production `fnb_prod` | `rnosaidb` (port 5433), `pttshop_prod` (port 5432) |
| Dịch vụ & cổng | `fnb-api` port `4100`, `fnb-web` port `3201`, Print Bridge | `ptt-crm-api` và các dịch vụ RNOSAI (`rs.pttads.vn`), PTTSHOP (`pttshop.vn`) |
| Mã nguồn | Từ Bước 5 đến Bước 14: kiểm tra RNOSAI trước khi viết mới; ưu tiên tái sử dụng phần phù hợp, chỉnh theo đa tenant / phân quyền chi nhánh / Bento v2; chỉ viết mới phần RNOSAI chưa có hoặc không phù hợp và ghi rõ lý do. Chỉ đọc RNOSAI, không sửa RNOSAI. | Repo RNOSAI, repo PTTSHOP; không dùng chung database hay biến môi trường |
| Tích hợp | Đợt 3: Webhook/API có xác thực qua `outbox_events` sang `rs.pttads.vn` (FN-2008) | Không truy cập trực tiếp database của nhau |

### 1.3 Phương pháp triển khai

1. **Plan-first:** Mỗi bước bắt đầu bằng việc đọc SPEC v1.1 + kế hoạch này, chốt phạm vi, rồi mới code. Nếu prompt bước và SPEC khác nhau, Cursor dừng lại hỏi trước khi làm.
2. **Cursor AI thực thi theo nhánh `feat/...` trên máy của chủ sở hữu:** mỗi bước một nhánh riêng, tách từ nhánh tích hợp mới nhất đã được duyệt.
3. **Không push, không deploy, không đổi dữ liệu production** trước khi anh Tuấn xác nhận **"OK deploy"**. Không đụng nhánh `main` khi chưa được phép.
4. **Test xanh + review mới merge:** `npm run build`, `tsc --noEmit` và bộ test tự động của bước phải xanh 100% cho cả `fnb-api` và `fnb-web`; báo cáo cuối bước được rà soát trước khi sang bước kế tiếp.
5. **Sao lưu trước thay đổi:** `pg_dump` trước mỗi migration; backup code trước mỗi lần deploy (xem Mục 3).
6. **Cổng kiểm duyệt chuyển Đợt (Stage-Gate):** chỉ mở Đợt kế tiếp khi Đợt hiện tại đạt tiêu chí gate (xem Mục 1.5).

### 1.4 Tổng quan 4 Đợt phát hành (26 tuần dự kiến / 14 Bước)

| Đợt | Thời gian | Bước | Mục tiêu & phạm vi chính | Kết quả phát hành |
| --- | --- | --- | --- | --- |
| **Đợt 1 — MVP Cafe/Trà sữa** | Tuần 1–6 | Bước 1 → 4 | Nền tảng Multi-Tenant + Menu Size/Đường/Đá/Topping; POS trả trước, thanh toán, ca/quỹ, in Bill/Phiếu pha chế/Tem ly; **Kho & BOM trừ tự động khi thanh toán**; báo cáo doanh thu & Food Cost %, audit, kiểm thử đa tenant. | Bản MVP bán SaaS ngay cho nhóm Cafe/Trà sữa; sẵn sàng Pilot 2 tuần. |
| **Đợt 2 — Quản trị lợi nhuận** | Tuần 7–14 | Bước 5 → 8 | Kế toán Lợi nhuận P&L (`FN-18xx`), Nhân sự HRM (`FN-17xx`), Kinh doanh/KPI/Menu Engineering (`FN-19xx`), Super Admin SaaS PTT (`FN-20xx`), AI Agent nền tảng (`FN-2101`, `FN-2102`, `FN-2106`, `FN-2108`). | Gói SaaS có P&L, HRM, KPI và quản trị thuê bao; AI Copilot & cảnh báo. |
| **Đợt 3 — Nhà hàng & đa kênh** | Tuần 15–21 | Bước 9 → 11 | Nhà hàng trả sau: sơ đồ bàn (`FN-03xx`), gửi bếp, KDS (`FN-05xx`); QR Order/O2O (`FN-09xx`), CRM (`FN-13xx`); khuyến mãi nâng cao (`FN-06xx`); HĐĐT theo NĐ 70/2025 (`FN-0705`); AI dự báo & tối ưu (`FN-2103`, `FN-2104`, `FN-2105`, `FN-2107`); Webhook 2 chiều sang `rs.pttads.vn` (`FN-2008`). | Mở rộng sang nhà hàng, gọi món QR, hoá đơn điện tử. |
| **Đợt 4 — Mở rộng chuỗi & ngành** | Tuần 22–26 | Bước 12 → 14 | Sàn GrabFood/ShopeeFood (`FN-10xx`), Đặt bàn (`FN-11xx`), Karaoke/Bi-a tính giờ (`FN-16xx`), đồng bộ cấu hình chuỗi (`FN-0107`), App di động chủ quán & tối ưu quy mô chuỗi lớn. | Bản chuỗi đầy đủ, đa ngành F&B. |

**Lịch chi tiết theo tuần (dự kiến)**

| Bước | Tên bước | Tuần | Thời lượng | Nhánh Git |
| --- | --- | --- | --- | --- |
| 1 | Nền tảng SaaS + Menu Cafe/Trà sữa | Tuần 1–2 | 1,5 tuần | `feat/phase1-step1-foundation-menu` |
| 2 | POS trả trước + Thanh toán + Ca/Quỹ + In | Tuần 2–3 | 1,5 tuần | `feat/phase1-step2-pos-payment-shift` |
| 3 | Kho & BOM trừ tự động | Tuần 4–5 | 1,5 tuần | `feat/phase1-step3-inventory-bom` |
| 4 | Báo cáo + Audit + Kiểm thử đa tenant | Tuần 5–6 | 1,5 tuần | `feat/phase1-step4-reports-audit` |
| 5 | Kế toán lợi nhuận P&L | Tuần 7–8 | 2 tuần | `feat/phase2-step5-finance-pnl` |
| 6 | Nhân sự F&B (HRM) | Tuần 9–10 | 2 tuần | `feat/phase2-step6-hrm` |
| 7 | Kinh doanh/KPI + Super Admin SaaS | Tuần 11–12 | 2 tuần | `feat/phase2-step7-business-saas-admin` |
| 8 | AI Agent nền tảng | Tuần 13–14 | 2 tuần | `feat/phase2-step8-ai-agent-foundation` |
| 9 | Nhà hàng trả sau: Sơ đồ bàn + KDS | Tuần 15–17 | 3 tuần | `feat/phase3-step9-tables-kds` |
| 10 | QR Order/O2O + CRM + Khuyến mãi nâng cao + HĐĐT | Tuần 18–20 | 2,5 tuần | `feat/phase3-step10-qr-crm-einvoice` |
| 11 | AI Dự báo & Tối ưu + Webhook rs.pttads.vn | Tuần 20–21 | 1,5 tuần | `feat/phase3-step11-ai-forecast-webhook` |
| 12 | Sàn giao hàng GrabFood/ShopeeFood | Tuần 22–23 | 2 tuần | `feat/phase4-step12-delivery-platforms` |
| 13 | Đặt bàn + Karaoke/Bi-a tính giờ | Tuần 24–25 | 1,5 tuần | `feat/phase4-step13-reservation-hourly` |
| 14 | Mobile App chủ quán + Tối ưu chuỗi lớn | Tuần 25–26 | 1,5 tuần | `feat/phase4-step14-mobile-chain-scale` |

> Lịch tuần là dự kiến để quản trị tiến độ; mốc thực tế điều chỉnh theo kết quả review từng bước. Pilot 2 tuần tại quán Cafe/Trà sữa chạy ngay sau khi Đợt 1 đạt Stage-Gate 1 (cuối Tuần 6), song song với đầu Đợt 2 nếu không ảnh hưởng tiến độ code.

### 1.5 Cổng kiểm duyệt chuyển Đợt (Stage-Gate 1 → 4)

| Cổng | Thời điểm | Điều kiện bắt buộc để qua cổng | Người duyệt |
| --- | --- | --- | --- |
| **Gate 1** — Kết thúc Đợt 1 | Cuối Tuần 6 | UAT Đợt 1 (15 tiêu chí SPEC Mục 8.5) đạt 100%; test cô lập 2 tenant pass; trừ kho BOM nguyên tử + idempotency pass; in đủ 3 loại phiếu; build & test xanh; chưa push/deploy khi chưa "OK deploy". | Anh Tuấn |
| **Gate 2** — Kết thúc Đợt 2 | Cuối Tuần 14 | UAT Đợt 2 (18 tiêu chí SPEC Mục 8.6) và UAT AI Agent (6 tiêu chí SPEC Mục 8.7) đạt; P&L khớp nguồn POS/Kho/HRM/Thu–chi; Pilot 2 tuần đạt tiêu chí Go; giới hạn gói cước kiểm tra phía server. | Anh Tuấn |
| **Gate 3** — Kết thúc Đợt 3 | Cuối Tuần 21 | Sơ đồ bàn/KDS hoạt động; HĐĐT phát hành đúng NĐ 70/2025 trên môi trường thử của nhà cung cấp; QR Order không tạo đơn trùng; webhook sang rs.pttads.vn có xác thực, gửi lại được; AI dự báo/đề xuất chỉ ở trạng thái nháp tới khi duyệt. | Anh Tuấn |
| **Gate 4** — Kết thúc Đợt 4 | Cuối Tuần 26 | Đơn sàn không áp CTKM nội bộ, hoa hồng ghi riêng và đối soát được (BR-12); đặt bàn/cọc hoạt động; tính giờ karaoke/bi-a đúng; Mobile App xem báo cáo đúng quyền; kiểm thử tải chuỗi lớn đạt. | Anh Tuấn |

### 1.6 Ba quyết định nền tảng đã chốt (từ SPEC v1.1)

| # | Quyết định | Ảnh hưởng tới kế hoạch |
| --- | --- | --- |
| 1 | Bán SaaS cho nhiều thương hiệu F&B bên ngoài ngay từ ngày đầu | Mọi bảng nghiệp vụ có `tenant_id`; test cô lập tenant có mặt ở **mọi bước**, không chỉ Bước 4. |
| 2 | Đợt 1 ưu tiên Cafe / Trà sữa trả trước tại quầy | Sơ đồ bàn, gửi bếp theo lượt, KDS để sang Đợt 3 (Bước 9). POS thao tác ≤ 3 chạm. |
| 3 | Kho & BOM bắt buộc trong Đợt 1; trừ kho BOM nguyên tử ngay lúc thanh toán thành công | Bước 3 hiện thực BR-13, BR-18; trả trước xong mới in tem pha chế, khớp 100% doanh thu, tránh âm kho ảo. |

## 2. Kế hoạch triển khai chi tiết từng Bước (WBS Bước 1 → Bước 14)

### 2.0 Quy ước trình bày mỗi bước

- **Nhánh Git:** tách từ nhánh tích hợp đã duyệt gần nhất; không push, không merge vào `main` khi chưa có "OK deploy".
- **Database/Prisma Migration:** luôn `pg_dump` DB dev trước khi chạy `prisma migrate dev`; migration chỉ thêm/mở rộng, tránh xoá cột đang dùng.
- **Kiểm thử chung mọi bước:** test cô lập tenant cho các bảng mới (BR-16), kiểm tra phạm vi chi nhánh (BR-17), `npm run build` + `tsc --noEmit` xanh cho `fnb-api` và `fnb-web`.
- **Báo cáo cuối bước:** file/module đã tạo, migration đã chạy, kết quả build & test (số pass/fail), `git status` và nhánh hiện tại.

### 2.1 ĐỢT 1 — MVP Cafe/Trà sữa (Tuần 1–6)

#### Bước 1 — Nền tảng SaaS + Menu Cafe/Trà sữa

| Hạng mục | Nội dung |
| --- | --- |
| Thời lượng | Tuần 1–2 (1,5 tuần) |
| Nhánh Git | `feat/phase1-step1-foundation-menu` |
| Mã FN triển khai | FN-0101, FN-0102, FN-0103, FN-0104 (một trạm Bar mặc định), FN-0105, FN-0108; FN-0201, FN-0202, FN-0203, FN-0205 (giá chi nhánh), FN-0207, FN-0210; FN-1401, FN-1402, FN-1404, FN-1405 |
| Quy tắc BR | BR-04 (ưu tiên giá chi nhánh), BR-07 (món tạm hết), BR-08 (thuế/phí/làm tròn), BR-16 (cô lập tenant), BR-17 (phạm vi chi nhánh) |
| Database / Prisma | Khởi tạo `schema.prisma`: `tenants`, `branches`, `employees`, `employee_branches`, `roles`, `role_permissions`, `audit_logs` (append-only); `categories`, `menu_items`, `item_variants`, `option_groups`, `options`, `menu_item_option_groups`, `branch_item_prices`, `printers`, `reason_codes`, `branch_settings` (VAT, phí dịch vụ, làm tròn, giờ cắt ngày). Mọi bảng nghiệp vụ có `tenant_id NOT NULL` + index bắt đầu bằng `tenant_id`. Migration SQL đầu tiên; seed idempotent 2 tenant `CAFE_ALPHA`, `TEA_BETA`. |
| Backend (`fnb-api`) | NestJS + Prisma; `POST /api/auth/login` (email + mật khẩu, JWT chứa `sub`, `tenantId`, `roleCode`, `branchIds`); `POST /api/auth/pin-login` (tenantCode + branchId + PIN, sai 5 lần → khoá 15 phút, ghi audit, đăng nhập đúng reset bộ đếm); `TenantGuard` + `@CurrentTenant()` + RBAC guard; CRUD Branches, Employees (đổi role, reset PIN, mở khoá PIN), Categories, MenuItems (kèm Variants + OptionGroups), OptionGroups/Options, BranchItemPrices, Printers; `GET /api/pos/branches/:branchId/menu`; `AuditService` chỉ ghi thêm; validation `class-validator`; tiền dùng kiểu chính xác (Decimal/integer VND). |
| Frontend (`fnb-web`) | `/login` đăng nhập Web Admin; `/pos/pin` bàn phím PIN (mã thương hiệu, chi nhánh, PIN, thông báo khoá); `/admin` sidebar 5 màn hình: Chi nhánh, Nhân viên & Phân quyền/PIN, Thực đơn & Size (kèm ghi đè giá/tạm hết theo chi nhánh), Tuỳ chọn Đường/Đá/Topping, Máy in Quầy/Bar/Tem ly. Giao diện tiếng Việt. |
| Print Bridge / Hạ tầng | `docker-compose.yml` PostgreSQL 15 port host `5434`, có healthcheck; API `4100`, Web `3201`; `.env.example` cho 2 app; `README.md` hướng dẫn chạy local; khai báo danh mục máy in (chưa cần in thật). |
| Phụ thuộc | Repo `sdadtuan/FNBOSAI` (đang trống); SPEC v1.1 đặt tại `docs/`. |
| Đầu ra | Monorepo chạy được local; schema + migration + seed; 5 màn hình admin; API menu POS; bộ test Bước 1; báo cáo cuối bước. |

#### Kiểm thử tự động & DoD Bước 1

| # | Kiểm thử | Đạt khi |
| --- | --- | --- |
| 1 | Khoá PIN | Sai PIN 5 lần → lần thứ 5 khoá; lần thứ 6 dù đúng vẫn bị từ chối tới khi hết 15 phút hoặc quản lý mở khoá; có `AuditLog`. |
| 2 | Cô lập đa tenant | JWT `CAFE_ALPHA` không đọc/sửa/xoá được chi nhánh, món, nhân viên của `TEA_BETA` (403/404). |
| 3 | API menu POS | Trả đúng giá ghi đè theo chi nhánh, đủ Size S/M/L và nhóm Đường/Đá/Topping; món tạm hết được đánh dấu. |
| 4 | Phạm vi chi nhánh | BRANCH_MANAGER/CASHIER không thao tác chi nhánh không được gán (BR-17). |
| 5 | Chất lượng mã | `npm run build`, `tsc --noEmit` xanh 100% cho `fnb-api` và `fnb-web`; cổng 5434/4100/3201, không kết nối DB dự án khác. |

#### Bước 2 — POS trả trước + Thanh toán + Ca/Quỹ + In Bill/Tem ly

| Hạng mục | Nội dung |
| --- | --- |
| Thời lượng | Tuần 2–3 (1,5 tuần) |
| Nhánh Git | `feat/phase1-step2-pos-payment-shift` |
| Mã FN triển khai | FN-0401, FN-0402, FN-0403, FN-0406 (huỷ bill), FN-0409, FN-0410, FN-0411; FN-0605 (giảm giá thủ công cơ bản); FN-0701, FN-0704 (VietQR hiển thị + xác nhận thủ công), FN-0706, FN-0707 (khung xử lý sau thanh toán), FN-0708; FN-0801, FN-0802, FN-0803, FN-0804, FN-0805; FN-0507, FN-0508; FN-0106 (mẫu in) |
| Quy tắc BR | BR-02, BR-03, BR-05, BR-06, BR-08, BR-14, BR-15, BR-16, BR-17 |
| Database / Prisma | `shifts`, `cash_movements` (thu/chi nội bộ ca), `cash_counts`, `orders`, `order_lines`, `order_line_options`, `payments`, `order_voids_refunds`, `idempotency_keys`, `print_jobs`, `print_templates`, `devices`. `orders` có `client_order_id` (UUID), `idempotency_key` duy nhất theo tenant; số tiền kiểu Decimal. |
| Backend (`fnb-api`) | API tạo/sửa đơn tại quầy (Tại chỗ/Mang đi), treo đơn/gọi lại; tính tiền theo giá chi nhánh, VAT, làm tròn theo cấu hình chi nhánh; thanh toán tiền mặt/VietQR/nhiều phương thức, tiền thừa chỉ tính cho tiền mặt; idempotency cho thanh toán và đồng bộ offline (BR-14); huỷ/hoàn bill đã thanh toán cần lý do + PIN quản lý (BR-02, BR-05); mở ca, thu/chi trong ca, đóng ca (chặn khi còn bill mở/đơn treo/bill offline chưa đồng bộ — BR-15), duyệt chênh lệch, khoá ca (BR-06); sinh payload in Bill/Phiếu pha chế/Tem ly; hàng đợi in và in lại. |
| Frontend (`fnb-web` `/pos`) | Màn hình POS cảm ứng ≤ 3 chạm: lưới món theo danh mục, chọn size/đường/đá/topping, giỏ hàng, thanh toán; treo đơn; màn hình mở/đóng ca, đếm tiền theo mệnh giá; tìm & xem lại bill; IndexedDB lưu cache menu, giỏ hàng, hàng đợi bill offline; hiển thị số bill chờ đồng bộ; đồng bộ tuần tự khi có mạng. |
| Print Bridge / Hạ tầng | `apps/print-bridge` bản tối thiểu (Electron, nền `ops-desktop`): nhận lệnh in qua localhost/LAN, in Bill K80/K58, Phiếu pha chế, Tem ly (tên món, size, đường/đá, topping, số thứ tự); hàng đợi, chuyển máy in dự phòng khi lỗi. |
| Phụ thuộc | Bước 1 đã duyệt (menu, PIN, RBAC, máy in). |
| Đầu ra | POS bán được tại quầy, thanh toán, ca/quỹ, in 3 loại phiếu; chế độ offline; bộ test Bước 2. |

#### Kiểm thử tự động & DoD Bước 2

| # | Kiểm thử | Đạt khi |
| --- | --- | --- |
| 1 | Offline & chống trùng | Ngắt mạng, bán 3 bill tiền mặt, bật mạng: 3 bill đồng bộ đủ, gửi lại cùng khoá không tạo bill/thanh toán trùng (BR-14). |
| 2 | Thanh toán đa phương thức | Một phần tiền mặt + một phần chuyển khoản: tổng khớp bill; tiền thừa chỉ tính cho tiền mặt. |
| 3 | Đóng ca | Không đóng ca khi còn bill mở/chưa đồng bộ; chênh lệch vượt ngưỡng cần duyệt; ca đóng bị khoá, điều chỉnh chỉ qua phiếu điều chỉnh. |
| 4 | Huỷ/hoàn | Huỷ bill đã thanh toán cần lý do + PIN quản lý; lưu người yêu cầu và người duyệt; có audit. |
| 5 | In ấn | Đơn 3 ly in Bill + Phiếu pha chế + 3 Tem ly đúng size/đường/đá/topping; in lại được khi máy in lỗi. |
| 6 | Hiệu năng | Thêm món cục bộ < 100 ms; thao tác bán thường gặp ≤ 3 chạm. |

#### Bước 3 — Kho & BOM trừ tự động khi thanh toán

| Hạng mục | Nội dung |
| --- | --- |
| Thời lượng | Tuần 4–5 (1,5 tuần) |
| Nhánh Git | `feat/phase1-step3-inventory-bom` |
| Mã FN triển khai | FN-1201, FN-1202, FN-1203, FN-1204, FN-1206, FN-1207 (giá bình quân), FN-1208 (tồn thấp), FN-1210, FN-1211, FN-1212; FN-0707 (hoàn thiện xử lý sau thanh toán) |
| Quy tắc BR | **BR-13** (trừ kho BOM nguyên tử khi thanh toán), BR-14, BR-11 (phiếu kho ghi sổ bất biến), **BR-18** (BOM theo món + size + topping, quy đổi đơn vị cơ sở), BR-02 |
| Database / Prisma | `ingredients` (đơn vị cơ sở ml/g/cái), `ingredient_units` (hệ số quy đổi hộp/bịch/thùng), `recipes` + `recipe_lines` (BOM theo món, size, topping), `warehouses`, `stock_balances`, `stock_docs`, `stock_doc_lines` (nhập/xuất/kiểm kê/hao hụt/bán trừ BOM/hoàn kho), `stock_counts`, `stock_ledger` (thẻ kho), ngưỡng tồn thấp. Giá vốn chụp vào dòng bill khi bán. |
| Backend (`fnb-api`) | CRUD nguyên liệu & quy đổi; thiết lập BOM; phiếu nhập kho (quy đổi về đơn vị cơ sở, cập nhật giá bình quân); kiểm kê (tạo phiếu điều chỉnh sau duyệt); hao hụt; **trong cùng một transaction khi thanh toán thành công:** ghi `payments`, chuyển bill PAID, tạo phiếu xuất BOM, cập nhật tồn — lỗi bất kỳ rollback toàn bộ (BR-13); idempotency đảm bảo gửi lại không trừ kho hai lần; khi quản lý duyệt huỷ/hoàn: sinh phiếu hoàn kho hoặc phiếu hao hụt theo trạng thái chế biến (FN-1211, BR-02); phiếu đã ghi sổ không sửa, điều chỉnh bằng phiếu mới liên kết gốc (BR-11); cảnh báo tồn thấp (`StockLow`). |
| Frontend (`fnb-web` `/admin`) | Màn hình Nguyên liệu & quy đổi, Định mức BOM (món/size/topping), Nhập kho, Kiểm kê, Hao hụt, Thẻ kho, Tồn kho & cảnh báo tồn thấp; POS hiển thị cảnh báo khi nguyên liệu không đủ (theo cấu hình). |
| Print Bridge / Hạ tầng | Không đổi; kiểm tra in tem vẫn diễn ra **sau** khi transaction thanh toán + trừ kho thành công. |
| Phụ thuộc | Bước 2 (luồng thanh toán, idempotency, huỷ/hoàn). |
| Đầu ra | Kho & BOM hoạt động; trừ kho tự động nguyên tử; thẻ kho; bộ test Bước 3. |

#### Kiểm thử tự động & DoD Bước 3

| # | Kiểm thử | Đạt khi |
| --- | --- | --- |
| 1 | Trừ đúng BOM | Bán 2 ly Trà sữa M + 1 topping trân châu: tồn giảm đúng định lượng BOM món + size + topping, quy đổi về đơn vị cơ sở; giá vốn chụp vào dòng bill. |
| 2 | Nguyên tử | Giả lập lỗi khi ghi phiếu kho trong lúc thanh toán: bill không chuyển PAID, không có payment, tồn không đổi. |
| 3 | Không trừ hai lần | Gửi lại cùng `idempotency_key` (kể cả đồng bộ offline): kho chỉ trừ một lần cho mỗi bill. |
| 4 | Huỷ/hoàn | Duyệt huỷ/hoàn sinh phiếu hoàn kho hoặc hao hụt đúng; có audit. |
| 5 | Bất biến phiếu kho | Sửa phiếu đã ghi sổ bị từ chối; kiểm kê lệch tạo phiếu điều chỉnh sau duyệt. |
| 6 | Nhập kho | Nhập theo thùng quy đổi đúng về đơn vị cơ sở; giá bình quân cập nhật đúng. |

#### Bước 4 — Báo cáo + Audit + Kiểm thử đa Tenant

| Hạng mục | Nội dung |
| --- | --- |
| Thời lượng | Tuần 5–6 (1,5 tuần) |
| Nhánh Git | `feat/phase1-step4-reports-audit` |
| Mã FN triển khai | FN-1501, FN-1502, FN-1505, FN-1507 (đối soát quỹ); FN-1405 (màn hình audit log); rà soát FN-0102, FN-0208 chuẩn bị cho Đợt 2 |
| Quy tắc BR | BR-06, BR-11, BR-13, BR-16, BR-17 |
| Database / Prisma | Index phục vụ báo cáo `(tenant_id, branch_id, created_at)`; view/bảng tổng hợp ngày nếu cần; thu hồi quyền UPDATE/DELETE trên `audit_logs` với user ứng dụng. |
| Backend (`fnb-api`) | API báo cáo doanh thu theo giờ/ngày/ca/chi nhánh; top món + Food Cost % theo BOM; Nhập–Xuất–Tồn + hao hụt; đối soát quỹ theo ca; API đọc audit log (chỉ đọc, lọc theo chi nhánh/người/hành động); xuất CSV/Excel cơ bản. |
| Frontend (`fnb-web` `/admin`) | Dashboard báo cáo Đợt 1 với biểu đồ doanh thu theo giờ/ngày, bảng top món, Food Cost %, Nhập–Xuất–Tồn; màn hình Audit Log chỉ xem. |
| Print Bridge / Hạ tầng | In báo cáo ca/kết ca (tuỳ chọn); chuẩn bị cấu hình Staging để sẵn sàng deploy khi có "OK deploy". |
| Phụ thuộc | Bước 1–3. |
| Đầu ra | Báo cáo Đợt 1; audit log; bộ test cô lập 2 tenant toàn hệ thống; hồ sơ UAT Đợt 1; sẵn sàng Pilot. |

#### Kiểm thử tự động & DoD Bước 4

| # | Kiểm thử | Đạt khi |
| --- | --- | --- |
| 1 | Báo cáo khớp nguồn | Doanh thu theo giờ/ngày/ca/chi nhánh khớp danh sách bill; Food Cost % đúng; Nhập–Xuất–Tồn khớp thẻ kho. |
| 2 | Cô lập tenant toàn hệ thống | Bộ test tự động quét mọi endpoint đọc/sửa/xoá bằng JWT tenant khác: 0 rò dữ liệu. |
| 3 | Audit bất biến | Không có API sửa/xoá audit; thử UPDATE/DELETE trực tiếp bằng user ứng dụng bị từ chối. |
| 4 | UAT Đợt 1 | 15 tiêu chí SPEC Mục 8.5 đạt 100% → đủ điều kiện Stage-Gate 1. |
| 5 | Hiệu năng báo cáo | Báo cáo ngày của một chi nhánh < 3 giây. |

### 2.2 ĐỢT 2 — Quản trị lợi nhuận (Tuần 7–14)

#### Bước 5 — Kế toán Lợi nhuận P&L

| Hạng mục | Nội dung |
| --- | --- |
| Thời lượng | Tuần 7–8 (2 tuần) |
| Nhánh Git | `feat/phase2-step5-finance-pnl` |
| Mã FN triển khai | FN-1801, FN-1802, FN-1803, FN-1804, FN-1805, FN-1807, FN-1808, FN-1809, FN-1810, FN-1811; FN-1205 (chuyển kho), FN-1209 (NCC & đơn mua), FN-1207 (FIFO), FN-1208 (hạn dùng) |
| Quy tắc BR | BR-11, BR-16, BR-17, **BR-20** (chứng từ đã duyệt bất biến, kỳ khoá không ghi lùi) |
| Database / Prisma | `finance_categories`, `cashbook_entries`, `cash_accounts` (tiền mặt/ngân hàng/QR), `fixed_costs` + lịch phân bổ, `suppliers`, `purchase_orders`, `supplier_payables`, `accounting_periods` (khoá kỳ), `stock_transfers`. |
| Backend (`fnb-api`) | Sổ thu–chi ngoài POS (duyệt, phiếu đảo thay cho sửa/xoá); quỹ tiền & dòng tiền; chi phí cố định sinh theo kỳ đúng một lần, phân bổ chi phí chung; công nợ NCC từ nhập kho chưa trả, thanh toán một phần; đơn mua; chuyển kho giữa chi nhánh; **P&L chi nhánh và toàn chuỗi** theo cấu trúc 10 dòng của SPEC (doanh thu gộp → doanh thu thuần → COGS → lợi nhuận gộp → nhân sự → Prime Cost → OPEX → lợi nhuận ròng); điểm hoà vốn; khoá kỳ; xuất Excel cho MISA/kế toán thuế. Dòng nhân sự hiển thị "tạm tính" cho tới khi Bước 6 có bảng lương chốt. |
| Frontend (`fnb-web` `/admin`) | Màn hình Khoản mục, Sổ thu–chi, Quỹ & dòng tiền, Chi phí cố định, Nhà cung cấp & Công nợ, Đơn mua, Chuyển kho, **Báo cáo P&L** (chi nhánh, toàn chuỗi, so sánh chi nhánh), Khoá kỳ, Xuất Excel. |
| Print Bridge / Hạ tầng | Không đổi. |
| Phụ thuộc | Đợt 1 (doanh thu POS, COGS từ BOM) đạt Gate 1. |
| Đầu ra | P&L tự động từ POS + Kho + Thu–chi; công nợ NCC; xuất Excel; bộ test Bước 5. |

#### Kiểm thử tự động & DoD Bước 5

| # | Kiểm thử | Đạt khi |
| --- | --- | --- |
| 1 | Sổ thu–chi | Phiếu chi đã duyệt không sửa được; chỉ lập phiếu đảo; có audit. |
| 2 | Chi phí cố định | Khai báo mặt bằng hằng tháng cho 2 chi nhánh, chạy sinh 2 lần: mỗi kỳ chỉ sinh một lần; phân bổ đúng phương pháp. |
| 3 | Công nợ NCC | Nhập kho chưa trả, thanh toán một phần: công nợ còn lại đúng. |
| 4 | P&L chi nhánh | Từng dòng P&L khớp nguồn POS, kho, thu–chi. |
| 5 | P&L toàn chuỗi | Bằng tổng các chi nhánh; quản lý chi nhánh không xem được toàn chuỗi. |
| 6 | Khoá kỳ & xuất Excel | Ghi chứng từ lùi ngày vào kỳ đã khoá bị từ chối; mở lại cần OWNER + audit; file Excel đủ cột, đúng kỳ, mở được. |

#### Bước 6 — Nhân sự F&B (HRM)

| Hạng mục | Nội dung |
| --- | --- |
| Thời lượng | Tuần 9–10 (2 tuần) |
| Nhánh Git | `feat/phase2-step6-hrm` |
| Mã FN triển khai | FN-1701 → FN-1711; FN-1403 (chấm công & ca làm cơ bản), FN-1406 (KPI nhân viên) |
| Quy tắc BR | **BR-19** (bảng công đã duyệt, bảng lương đã chốt bị khoá), BR-16, BR-17 |
| Database / Prisma | `employee_profiles` (mở rộng hồ sơ, loại hợp đồng, lương giờ/ca), `shift_templates`, `rosters`, `roster_assignments`, `attendance_logs`, `attendance_adjustments`, `timesheets`, `pay_rules`, `payroll_runs`, `payroll_lines`, `salary_advances`. |
| Backend (`fnb-api`) | Hồ sơ nhân sự mở rộng; xếp lịch ca sáng/chiều/tối, full-time/part-time theo chi nhánh; chấm công vào/ra bằng PIN hoặc QR trên POS, ghi giờ, thiết bị, chi nhánh; xử lý đi trễ/về sớm theo dung sai, quên chấm công có duyệt; bảng công, duyệt bảng công; cấu hình lương, tăng ca, phụ cấp, thưởng, phạt; tính lương; tạm ứng; chốt & duyệt bảng lương; Labor Cost %; **đẩy chi phí lương đã chốt sang P&L** (sự kiện `PayrollLocked` qua outbox). |
| Frontend (`fnb-web`) | `/admin`: Hồ sơ nhân sự, Lịch ca (dạng lưới tuần), Bảng công, Cấu hình lương, Bảng lương, Labor Cost %. `/pos`: màn hình chấm công PIN/QR. |
| Print Bridge / Hạ tầng | In phiếu lương (tuỳ chọn) qua máy in Bill. |
| Phụ thuộc | Bước 5 (P&L có dòng chi phí nhân sự chờ nhận dữ liệu). |
| Đầu ra | HRM F&B; quỹ lương tự vào P&L; Labor Cost %; bộ test Bước 6. |

#### Kiểm thử tự động & DoD Bước 6

| # | Kiểm thử | Đạt khi |
| --- | --- | --- |
| 1 | Chấm công | Chấm vào/ra bằng PIN và QR ghi đúng giờ, thiết bị, chi nhánh; đi trễ tính theo dung sai. |
| 2 | Bảng công & lương | Duyệt bảng công, tính lương giờ/ca + tăng ca + thưởng − phạt − tạm ứng đúng công thức. |
| 3 | Khoá sau chốt | Bảng công đã duyệt, bảng lương đã chốt không sửa được; điều chỉnh ghi vào kỳ sau + audit (BR-19). |
| 4 | Labor Cost % | Tỷ lệ đúng; kỳ chưa chốt hiển thị "tạm tính". |
| 5 | P&L nhận lương | Sau khi chốt lương, dòng chi phí nhân sự trong P&L khớp bảng lương. |
| 6 | Quyền lương | Chỉ OWNER/ACCOUNTANT_HR xem mức lương; vai trò khác bị từ chối. |

#### Bước 7 — Kinh doanh/KPI + Khuyến mãi cơ bản + Super Admin SaaS

| Hạng mục | Nội dung |
| --- | --- |
| Thời lượng | Tuần 11–12 (2 tuần) |
| Nhánh Git | `feat/phase2-step7-business-saas-admin` |
| Mã FN triển khai | FN-1901, FN-1902, FN-1903, FN-1904, FN-1905 (cơ bản), FN-1906, FN-1908; FN-0601, FN-0602, FN-0603, FN-0604; FN-0204 (Combo), FN-0208 (import/export menu); FN-1503, FN-1508; FN-2001 → FN-2007, FN-2009 |
| Quy tắc BR | BR-03, BR-04, BR-16, **BR-21** (giới hạn gói kiểm tra phía server, hết hạn chỉ xem), **BR-22** (SUPER_ADMIN không xem dữ liệu kinh doanh tenant nếu không có phiên hỗ trợ) |
| Database / Prisma | `kpi_targets`, `menu_engineering_results`, `promotions`, `promotion_rules`, `vouchers`, `combos`; `saas_plans`, `tenant_subscriptions`, `feature_flags`, `support_sessions`, `saas_invoices` (ghi nhận thuê bao). |
| Backend (`fnb-api`) | KPI doanh thu theo ngày/tháng cho chi nhánh, % đạt và dự báo cuối kỳ; ma trận Menu Engineering 4 nhóm (Ngôi sao/Bò sữa/Dấu hỏi/Nên bỏ) theo sản lượng × biên lợi nhuận BOM + gợi ý hành động; AOV & cơ cấu bill; CTKM/voucher/combo cơ bản, loại trừ không cộng dồn, thứ tự ưu tiên giá; bảng điều khiển chủ quán. **Super Admin** (`/api/super-admin`): tạo/khoá tenant, gói Starter/Pro/Chain, thuê bao & hạn dùng, giới hạn chi nhánh/máy POS, feature flags kiểm tra phía server, MRR/ARR, onboarding tenant mới, phiên hỗ trợ có thời hạn + audit. |
| Frontend (`fnb-web`) | `/admin`: KPI, Menu Engineering, Khuyến mãi/Voucher/Combo, Bảng điều khiển chủ quán. `/super-admin`: Tenant, Gói cước, Thuê bao, Feature Flags, MRR/ARR, Onboarding. |
| Print Bridge / Hạ tầng | Không đổi. |
| Phụ thuộc | Bước 5, Bước 6 (số liệu P&L, Labor Cost cho dashboard). |
| Đầu ra | Kinh doanh/KPI; khuyến mãi cơ bản; cổng Super Admin quản lý SaaS; bộ test Bước 7. |

#### Kiểm thử tự động & DoD Bước 7

| # | Kiểm thử | Đạt khi |
| --- | --- | --- |
| 1 | KPI | Đặt KPI tháng, bán hàng trong tháng: % đạt và dự báo cuối kỳ đúng. |
| 2 | Menu Engineering | Dữ liệu mẫu đủ 4 nhóm: mỗi món vào đúng nhóm. |
| 3 | Giới hạn gói | Tenant gói Starter giới hạn 1 chi nhánh tạo chi nhánh thứ 2: bị từ chối, gợi ý nâng gói. |
| 4 | Feature flag | Tắt HRM cho một tenant: menu và API HRM của tenant đó bị chặn phía server. |
| 5 | Hết hạn thuê bao | Tenant hết hạn quá thời gian gia hạn: chuyển chỉ xem, dữ liệu còn nguyên. |
| 6 | MRR/ARR | Tenant gói tháng và gói năm: MRR đúng (gói năm chia 12). |
| 7 | Quyền SUPER_ADMIN | Mở dữ liệu kinh doanh tenant khi chưa có phiên hỗ trợ: bị từ chối (BR-22). |
| 8 | Khuyến mãi | CTKM loại trừ không cộng dồn; giá áp theo thứ tự BR-04. |

#### Bước 8 — AI Agent nền tảng

| Hạng mục | Nội dung |
| --- | --- |
| Thời lượng | Tuần 13–14 (2 tuần) |
| Nhánh Git | `feat/phase2-step8-ai-agent-foundation` |
| Mã FN triển khai | **FN-2101** AI Copilot hỏi–đáp, **FN-2102** cảnh báo bất thường & chống thất thoát, **FN-2106** bản tin vận hành & P&L, **FN-2108** quản trị an toàn, nhật ký & hạn mức AI |
| Quy tắc BR | BR-10, BR-16, **BR-23**, **BR-24**, **BR-25** |
| Database / Prisma | `ai_conversations`, `ai_messages`, `ai_action_drafts`, `ai_anomaly_alerts`, `ai_briefs`, `ai_usage_logs`, `ai_tenant_budgets`. |
| Backend (`fnb-api`, module `ai-agent`) | AI Orchestrator + Tool Registry chỉ đọc (doanh thu, top món, Food Cost, tồn kho, P&L, Labor Cost, KPI) gọi service nghiệp vụ qua TenantGuard + RBAC từ JWT; bỏ qua `tenant_id` do LLM sinh; không raw SQL; khung `ai_action_drafts` (`PENDING` → duyệt/từ chối, hết hạn 7 ngày → `EXPIRED`) + AuditLog; bộ phát hiện bất thường (hoàn tiền tăng vọt, hao hụt BOM, lệch quỹ ca, Food Cost vượt trần) kết hợp luật; job bản tin cuối ngày/tuần; AI Budget Guard theo ngày/tháng theo gói, cảnh báo 50/80/100%, fallback khi hết hạn mức/lỗi/timeout/tắt; timeout + circuit breaker riêng; che bớt SĐT/tên khách trước khi gửi LLM; ghi `ai_usage_logs`. API key LLM chỉ ở server (`FNB_AI_API_KEY`). |
| Frontend (`fnb-web`) | `/admin`: khung chat Trợ lý AI kèm nguồn số liệu, danh sách cảnh báo bất thường, bản tin ngày/tuần, màn hình duyệt đề xuất AI, mức dùng AI của tenant. `/super-admin`: hạn mức AI theo gói/tenant, chi phí AI, nút tắt nhanh theo tenant hoặc toàn nền tảng. |
| Print Bridge / Hạ tầng | Không đổi; AI chạy bất đồng bộ, không nằm trên đường xử lý POS. |
| Phụ thuộc | Bước 5–7 (dữ liệu thật POS + Kho/BOM + P&L + HRM + KPI); chọn nhà cung cấp LLM. |
| Đầu ra | AI Agent nền tảng; bộ đánh giá AI (benchmark); UAT AI Agent; đủ điều kiện Gate 2. |

#### Kiểm thử tự động & DoD Bước 8

| # | Kiểm thử | Đạt khi |
| --- | --- | --- |
| 1 | Cô lập tenant cho AI | Hỏi bằng JWT tenant A về dữ liệu tenant B, kể cả khi prompt yêu cầu: không trả dữ liệu B (BR-23). |
| 2 | Không bịa số | 20 câu về doanh thu, P&L, Food Cost, tồn kho khớp báo cáo gốc; kỳ không có dữ liệu → AI nói "chưa có dữ liệu". |
| 3 | Cảnh báo bất thường | Mỗi tình huống mẫu sinh cảnh báo đúng loại, mức độ, chi nhánh/nhân viên, số liệu so sánh; gửi đúng người. |
| 4 | Human-in-the-Loop | Đề xuất ở `PENDING`; vai trò không quyền duyệt bị từ chối; sau duyệt có `AuditLog` (BR-24). |
| 5 | Budget & fallback | Cảnh báo 50/80/100%; đạt 100%, lỗi hoặc tắt → AI báo tạm không khả dụng; POS bán, thanh toán, in, trừ kho bình thường (BR-25). |
| 6 | Quyền theo vai trò | BRANCH_MANAGER hỏi lương, CASHIER hỏi toàn chuỗi: AI không trả dữ liệu ngoài quyền. |
| 7 | Benchmark | 10 kịch bản thực tế, ≥ 8/10 câu trả lời hữu ích, 0 bịa số liệu. |

### 2.3 ĐỢT 3 — Nhà hàng & đa kênh (Tuần 15–21)

#### Bước 9 — Nhà hàng trả sau: Sơ đồ bàn + Gửi bếp + KDS

| Hạng mục | Nội dung |
| --- | --- |
| Thời lượng | Tuần 15–17 (3 tuần) |
| Nhánh Git | `feat/phase3-step9-tables-kds` |
| Mã FN triển khai | FN-0301 → FN-0307; FN-0404, FN-0405, FN-0406 (huỷ món đã gửi), FN-0407, FN-0408; FN-0501, FN-0502, FN-0503, FN-0505, FN-0506; FN-0104 (nhiều trạm); FN-0702 (chia bill), FN-0703 (tip); FN-1504 |
| Quy tắc BR | **BR-01** (một bàn một bill mở), BR-02, BR-05, BR-13 (với nhà hàng trả sau: trừ kho BOM khi thanh toán thành công, giống Cafe/Trà sữa) |
| Database / Prisma | `areas`, `tables`, `table_sessions`, `kitchen_stations`, `kitchen_tickets`, `kitchen_ticket_lines`, liên kết bill tách/gộp, `tips`. |
| Backend (`fnb-api`) | Khu vực, sơ đồ bàn, trạng thái bàn; mở bàn, gửi bếp theo lượt, giữ/bắn món, huỷ món đã gửi có lý do + duyệt + hao hụt; chuyển/gộp/tách bàn (BR-01); tạm tính; remake; KDS nhận/xong món, cảnh báo SLA, báo hết món từ bar/bếp, thông báo món xong; chia bill, tip. Realtime qua WebSocket/SSE. |
| Frontend (`fnb-web`) | `/pos`: sơ đồ bàn kéo–thả, màn hình order tại bàn; `/kds`: màn hình bếp/bar theo trạm. |
| Print Bridge / Hạ tầng | In phiếu bếp theo trạm; đồng bộ trạng thái món KDS ≤ 2 giây. |
| Phụ thuộc | Đợt 2 đạt Gate 2. |
| Đầu ra | Luồng nhà hàng trả sau; KDS; bộ test Bước 9. |

#### Kiểm thử tự động & DoD Bước 9

| # | Kiểm thử | Đạt khi |
| --- | --- | --- |
| 1 | Một bàn một bill | Mở bill thứ hai trên bàn đang có bill mở bị từ chối; tách/gộp giữ liên kết bill (BR-01). |
| 2 | Huỷ món đã gửi | Cần lý do + duyệt; ghi hao hụt theo trạng thái chế biến (BR-02). |
| 3 | KDS | Món gửi bếp hiện đúng trạm; trạng thái xong đồng bộ ≤ 2 giây; cảnh báo SLA đúng ngưỡng. |
| 4 | Thanh toán & kho | Thanh toán bill bàn trừ kho BOM đúng một lần, nguyên tử (BR-13). |
| 5 | Hồi quy Đợt 1 | Toàn bộ test POS Cafe/Trà sữa vẫn xanh. |

#### Bước 10 — QR Order/O2O + CRM + Khuyến mãi nâng cao + Hoá đơn điện tử

| Hạng mục | Nội dung |
| --- | --- |
| Thời lượng | Tuần 18–20 (2,5 tuần) |
| Nhánh Git | `feat/phase3-step10-qr-crm-einvoice` |
| Mã FN triển khai | FN-0901 → FN-0906; FN-1301 → FN-1306; FN-0606, FN-0607; FN-0704 (callback tự động), FN-0705 (HĐĐT); FN-0205 (khung giờ/kênh), FN-0206, FN-0209; FN-1506; FN-0401 (gắn khách thành viên) |
| Quy tắc BR | BR-03, BR-04, BR-07, **BR-09** (HĐĐT theo NĐ 70/2025/NĐ-CP), **BR-10** (dữ liệu cá nhân đúng mục đích đồng ý), BR-14 |
| Database / Prisma | `qr_sessions`, `online_orders`; `customers`, `customer_tiers`, `point_ledger`, `consents`; `einvoices`, `einvoice_logs`; `payment_callbacks`. |
| Backend (`fnb-api`) | QR tại bàn, gọi phục vụ/yêu cầu thanh toán, cửa hàng online, QR đặt trước mang đi cho Cafe/Trà sữa; xác thực khách; hồ sơ khách, tích điểm & hạng, đổi điểm, chiến dịch tự động, phản hồi; quyền dữ liệu cá nhân (truy xuất/chỉnh sửa/xoá/rút đồng ý, log xử lý); phụ thu & phí dịch vụ, ngân sách CTKM; callback thanh toán QR tự động có xác thực chữ ký + idempotent; tích hợp nhà cung cấp HĐĐT khởi tạo từ máy tính tiền. |
| Frontend (`fnb-web`) | Trang khách `/order/[qr]` (mobile-first); `/admin`: Đơn online, Khách hàng & Tích điểm, Hoá đơn điện tử, Phụ thu, Ngân sách CTKM. |
| Print Bridge / Hạ tầng | In QR bàn; cấu hình kết nối nhà cung cấp HĐĐT trên server. |
| Phụ thuộc | Bước 9; **chốt nhà cung cấp HĐĐT** (câu hỏi mở của SPEC). |
| Đầu ra | Kênh QR/O2O; CRM; HĐĐT; bộ test Bước 10. |

#### Kiểm thử tự động & DoD Bước 10

| # | Kiểm thử | Đạt khi |
| --- | --- | --- |
| 1 | QR Order | Khách gọi món qua QR vào đúng bàn/chi nhánh/tenant; gửi lại không tạo đơn trùng; món tạm hết tự ẩn (BR-07). |
| 2 | Tích điểm | Tích/đổi điểm đúng quy tắc; `point_ledger` khớp số dư. |
| 3 | Dữ liệu cá nhân | Khách chưa đồng ý không nhận chiến dịch; yêu cầu xoá/rút đồng ý được thực hiện và ghi log (BR-10). |
| 4 | Callback thanh toán | Callback sai chữ ký bị từ chối; callback lặp không ghi thanh toán hai lần. |
| 5 | HĐĐT | Phát hành trên môi trường thử của nhà cung cấp đúng NĐ 70/2025; lỗi phát hành không làm hỏng bill đã thanh toán. |

#### Bước 11 — AI Dự báo & Tối ưu + Webhook 2 chiều sang rs.pttads.vn

| Hạng mục | Nội dung |
| --- | --- |
| Thời lượng | Tuần 20–21 (1,5 tuần) |
| Nhánh Git | `feat/phase3-step11-ai-forecast-webhook` |
| Mã FN triển khai | **FN-2103** dự báo nhu cầu & Draft PO, **FN-2104** tối ưu thực đơn & biên lợi nhuận, **FN-2105** gợi ý xếp lịch ca, **FN-2107** gợi ý bán kèm & chăm sóc khách O2O; FN-2008; FN-1907 (retention) |
| Quy tắc BR | BR-10, BR-16, BR-23, BR-24, BR-25 |
| Database / Prisma | `ai_forecasts`; `outbox_events` (phát triển đầy đủ), `webhook_endpoints`, `webhook_deliveries`. |
| Backend (`fnb-api`) | Dự báo nguyên liệu/món theo lịch sử bán + BOM → tạo **Draft PO**; đề xuất chỉnh giá/BOM/combo; gợi ý lịch ca giữ Labor Cost % → **nháp lịch ca**; gợi ý bán kèm trên POS/QR; tất cả đề xuất lưu `ai_action_drafts` `PENDING`, chỉ áp dụng khi người có quyền duyệt (BR-24). Webhook 2 chiều với `rs.pttads.vn`: gửi `CustomerUpserted`/tích điểm/QR qua outbox (ký HMAC, gửi lại khi lỗi, at-least-once), nhận webhook có xác thực. |
| Frontend (`fnb-web`) | `/admin`: Dự báo & Draft PO, Đề xuất tối ưu thực đơn, Gợi ý lịch ca; POS/QR: khối gợi ý bán kèm; `/super-admin`: cấu hình webhook, nhật ký gửi. |
| Print Bridge / Hạ tầng | Không đổi. |
| Phụ thuộc | Bước 8 (khung AI), Bước 10 (CRM, O2O); thống nhất hợp đồng webhook với đội RNOSAI. |
| Đầu ra | AI dự báo & tối ưu; kết nối rs.pttads.vn; đủ điều kiện Gate 3. |

#### Kiểm thử tự động & DoD Bước 11

| # | Kiểm thử | Đạt khi |
| --- | --- | --- |
| 1 | Draft PO / lịch ca | Trước duyệt không có PO/lịch thật; vai trò không quyền bị từ chối; sau duyệt tạo đúng chứng từ + `AuditLog`. |
| 2 | Dự báo | Dự báo lưu `ai_forecasts` đúng tenant/chi nhánh; không đủ dữ liệu thì báo rõ. |
| 3 | Webhook | Payload ký HMAC, bên nhận kiểm tra được; lỗi gửi thì gửi lại; nhận lặp không xử lý trùng. |
| 4 | Budget AI | Các tính năng AI mới vẫn chịu Budget Guard và fallback (BR-25). |

### 2.4 ĐỢT 4 — Mở rộng chuỗi & ngành (Tuần 22–26)

#### Bước 12 — Sàn giao hàng GrabFood / ShopeeFood

| Hạng mục | Nội dung |
| --- | --- |
| Thời lượng | Tuần 22–23 (2 tuần) |
| Nhánh Git | `feat/phase4-step12-delivery-platforms` |
| Mã FN triển khai | FN-1001 → FN-1005; FN-1806 (công nợ sàn); FN-1507 (đối soát kênh); FN-0504 |
| Quy tắc BR | **BR-12** (đơn đối tác không áp CTKM nội bộ, hoa hồng ghi riêng), BR-14, BR-16 |
| Database / Prisma | `delivery_orders`, `partner_mappings`, `partner_settlements`. |
| Backend (`fnb-api`) | Ánh xạ món/option; nhận đơn tự động (idempotent theo `external_order_id`); xác nhận/từ chối; đồng bộ hết món/mở–đóng cửa; đối soát hoa hồng; công nợ sàn. Tích hợp trực tiếp hoặc qua đối tác trung gian — **cần chốt trước khi bắt đầu**. |
| Frontend (`fnb-web`) | `/pos`: hàng đợi đơn sàn; `/admin`: Ánh xạ món, Đối soát hoa hồng, Công nợ sàn. |
| Print Bridge / Hạ tầng | In tem/phiếu cho đơn sàn; đơn vào KDS ưu tiên. |
| Phụ thuộc | Bước 9 (KDS), Gate 3. |
| Đầu ra | Kênh sàn giao hàng; đối soát; bộ test Bước 12. |

#### Kiểm thử tự động & DoD Bước 12

| # | Kiểm thử | Đạt khi |
| --- | --- | --- |
| 1 | Nhận đơn | Webhook đơn lặp không tạo đơn trùng; đơn vào đúng tenant/chi nhánh. |
| 2 | Khuyến mãi | Đơn sàn không áp CTKM nội bộ; hoa hồng ghi riêng (BR-12). |
| 3 | Đối soát | Báo cáo đối soát khớp danh sách đơn và hoa hồng theo kỳ. |

#### Bước 13 — Đặt bàn + Karaoke / Bi-a tính giờ

| Hạng mục | Nội dung |
| --- | --- |
| Thời lượng | Tuần 24–25 (1,5 tuần) |
| Nhánh Git | `feat/phase4-step13-reservation-hourly` |
| Mã FN triển khai | FN-1101 → FN-1106; FN-1601 → FN-1604 |
| Quy tắc BR | BR-01, BR-05, BR-08, BR-10, BR-14 |
| Database / Prisma | `reservations`, `reservation_deposits`; `hourly_rates`, `room_sessions`. |
| Backend (`fnb-api`) | Tạo đặt bàn, gợi ý bàn, nhắc lịch & xác nhận, đặt cọc, check-in, giữ bàn & không đến; bảng giá theo giờ, mở/tạm dừng/kết thúc phòng, chuyển phòng, gộp tiền giờ vào bill. |
| Frontend (`fnb-web`) | `/admin` & `/pos`: Lịch đặt bàn, Sơ đồ phòng tính giờ với đồng hồ thời gian thực. |
| Print Bridge / Hạ tầng | In phiếu xác nhận đặt bàn/cọc (tuỳ chọn). |
| Phụ thuộc | Bước 9 (sơ đồ bàn), Bước 10 (khách hàng). |
| Đầu ra | Đặt bàn; tính giờ karaoke/bi-a; bộ test Bước 13. |

#### Kiểm thử tự động & DoD Bước 13

| # | Kiểm thử | Đạt khi |
| --- | --- | --- |
| 1 | Đặt bàn | Check-in chuyển bàn sang phục vụ; cọc được trừ vào bill khi thanh toán. |
| 2 | Tính giờ | Tiền giờ đúng theo bảng giá, khoảng tạm dừng không tính; chuyển phòng giữ thời gian đã dùng. |
| 3 | Dữ liệu khách | SĐT khách đặt bàn chỉ dùng đúng mục đích đã đồng ý (BR-10). |

#### Bước 14 — Mobile App chủ quán + Đồng bộ chuỗi + Tối ưu quy mô

| Hạng mục | Nội dung |
| --- | --- |
| Thời lượng | Tuần 25–26 (1,5 tuần) |
| Nhánh Git | `feat/phase4-step14-mobile-chain-scale` |
| Mã FN triển khai | Mobile App chủ quán (xem FN-1908, FN-1808, FN-2106 trên di động); FN-0107 (đồng bộ cấu hình chuỗi) |
| Quy tắc BR | BR-16, BR-17, BR-21, BR-23 |
| Database / Prisma | `config_versions`, `device_push_tokens`; index/partition phục vụ báo cáo chuỗi lớn nếu đo được nhu cầu. |
| Backend (`fnb-api`) | API tổng hợp cho mobile (dashboard, P&L, cảnh báo, bản tin AI); đẩy cấu hình/danh mục từ trung tâm xuống chi nhánh theo phiên bản, có khoá ghi đè; tối ưu truy vấn, cache báo cáo. |
| Frontend | Mobile App chủ quán (nền `mobile-shell`): dashboard, P&L, cảnh báo, duyệt đề xuất AI; `/admin`: Đồng bộ cấu hình chuỗi. |
| Print Bridge / Hạ tầng | Kiểm thử tải nhiều tenant/chi nhánh; rà soát backup/restore. |
| Phụ thuộc | Bước 12, 13. |
| Đầu ra | Mobile App; đồng bộ chuỗi; báo cáo kiểm thử tải; đủ điều kiện Gate 4. |

#### Kiểm thử tự động & DoD Bước 14

| # | Kiểm thử | Đạt khi |
| --- | --- | --- |
| 1 | Mobile đúng quyền | Chủ quán xem đúng tenant; quản lý chi nhánh chỉ thấy chi nhánh được gán. |
| 2 | Đồng bộ chuỗi | Cấu hình đẩy theo phiên bản; chi nhánh có khoá ghi đè không bị thay đổi. |
| 3 | Tải | API p95 < 300 ms dưới tải mục tiêu chuỗi lớn (ngưỡng cụ thể chốt ở đầu Đợt 4). |
| 4 | Phục hồi | Khôi phục từ bản sao lưu đạt RPO ≤ 15 phút, RTO ≤ 1 giờ. |

### 2.5 Tổng hợp phụ thuộc giữa các bước

| Bước | Phụ thuộc | Mở khoá cho |
| --- | --- | --- |
| 1 | Repo FNBOSAI, SPEC v1.1 | Bước 2 |
| 2 | Bước 1 | Bước 3 |
| 3 | Bước 2 | Bước 4, Bước 5 |
| 4 | Bước 1–3 | Gate 1, Pilot, Bước 5 |
| 5 | Gate 1 | Bước 6, 7 |
| 6 | Bước 5 | Bước 7, 8 |
| 7 | Bước 5, 6 | Bước 8 |
| 8 | Bước 5–7, nhà cung cấp LLM | Gate 2, Bước 11 |
| 9 | Gate 2 | Bước 10, 12, 13 |
| 10 | Bước 9, nhà cung cấp HĐĐT | Bước 11 |
| 11 | Bước 8, 10, hợp đồng webhook RNOSAI | Gate 3 |
| 12 | Gate 3, hình thức tích hợp sàn | Bước 14 |
| 13 | Bước 9, 10 | Bước 14 |
| 14 | Bước 12, 13 | Gate 4 |

## 3. Kế hoạch Hạ tầng, Môi trường & Quy trình Deploy / Backup / Rollback

### 3.1 Ba môi trường

| Hạng mục | Local Dev | Staging | Production |
| --- | --- | --- | --- |
| Mục đích | Cursor code, chạy test từng bước | Kiểm thử tích hợp, UAT, demo cho quán Pilot | Vận hành thật, khách hàng SaaS |
| Tên miền | `localhost` | `staging-pos.pttads.vn` | `pos.pttads.vn` |
| Cơ sở dữ liệu | PostgreSQL 15 trong Docker, port host **5434** (`fnbosai_dev`) | DB staging riêng của FNBOSAI | DB **`fnb_prod`** riêng |
| Cổng dịch vụ | API **4100**, Web **3201** | Cổng nội bộ riêng, qua reverse proxy HTTPS | Cổng nội bộ riêng, qua reverse proxy HTTPS |
| Dữ liệu | Seed 2 tenant `CAFE_ALPHA`, `TEA_BETA` | Dữ liệu mẫu + dữ liệu thử Pilot (không dùng dữ liệu thật của khách nếu chưa đồng ý) | Dữ liệu thật của tenant |
| Cấm | Không kết nối `rnosaidb:5433`, `pttshop_prod:5432` | Như Local Dev | Như Local Dev; không dùng chung biến môi trường với RNOSAI/PTTSHOP |
| Điều kiện deploy | — | Chỉ khi có "OK deploy" | Chỉ khi Staging đạt và có "OK deploy" cho production |

### 3.2 Quy trình Git

1. Mỗi bước tạo nhánh `feat/phaseX-stepY-...` từ nhánh tích hợp đã duyệt gần nhất.
2. Commit nhỏ, rõ nghĩa; không commit `.env*` thật, secret, dữ liệu khách.
3. Cuối bước: build + test xanh, báo cáo cuối bước, anh Tuấn review.
4. **Không push, không deploy, không đụng `main`** khi chưa có xác nhận **"OK deploy"**.
5. Khi được duyệt: push nhánh, merge bằng **merge commit `--no-ff`** vào nhánh tích hợp; giữ lịch sử từng bước để dễ rollback.

### 3.3 Quy trình Deploy an toàn (chuẩn PTT)

| Bước | Thao tác | Kiểm tra |
| --- | --- | --- |
| 1 | Xác nhận đã có **"OK deploy"** cho đúng commit/bước và đúng môi trường. | Ghi lại commit SHA được duyệt. |
| 2 | **Sao lưu DB:** `pg_dump` DB đích trước mỗi migration, lưu ngoài thư mục ứng dụng. | File dump tồn tại, dung lượng > 0, kiểm tra đọc được danh sách bảng. |
| 3 | **Sao lưu code:** copy bản đang chạy vào `/var/backups/fnbosai/code-<commit>/` — **không đặt trong `/var/www`**, **không dùng `sudo`**. | So khớp số file và hash với bản đang chạy. |
| 4 | Merge `--no-ff` nhánh bước vào nhánh tích hợp (sau khi test xanh). | Lịch sử merge rõ ràng. |
| 5 | Build bản phát hành trong thư mục release riêng (`releases/<commit>/`), chạy migration bằng `prisma migrate deploy`. | Build thành công; migration không lỗi. |
| 6 | **Deploy atomic:** chuyển symlink `current` sang release mới, hoặc `rsync` có kiểm soát; **không đụng `.git`**; nếu có thư mục media dạng symlink thì loại trừ để không bị thay thế. | `current` trỏ đúng release mới. |
| 7 | **Restart** dịch vụ bằng cách `kill` đúng `MainPID` để trình quản lý tiến trình tự khởi động lại (không dùng `sudo` nếu không cần). | PID mới, log khởi động không lỗi. |
| 8 | **Verify:** so **SHA256** file trên server với bản build đã duyệt (không tin `.git` trên server vì có thể cũ); smoke test HTTP 200 cho `/api/health`, `/login`, `/pos/pin`; đăng nhập thử 1 tenant, mở menu POS. | Hash khớp; HTTP 200; luồng bán thử thành công. |
| 9 | Theo dõi log 30–60 phút: lỗi API, hàng đợi offline, lỗi in, lỗi outbox. | Không có lỗi mới nghiêm trọng. |

### 3.4 Kịch bản Rollback (< 10 phút)

| Tình huống | Xử lý | Mục tiêu thời gian |
| --- | --- | --- |
| Lỗi code, migration không đổi dữ liệu | Chuyển symlink `current` về release trước (hoặc khôi phục từ `/var/backups/fnbosai/code-<commit>/`), `kill MainPID`, verify SHA256 + smoke test. | ≤ 5 phút |
| Migration lỗi hoặc làm sai dữ liệu | Dừng ghi, khôi phục DB từ `pg_dump` ngay trước migration vào DB mới, trỏ lại kết nối, quay về code trước, verify. Bill phát sinh sau thời điểm dump được đối soát từ hàng đợi offline của POS. | ≤ 10 phút |
| Lỗi chỉ ở một tenant | Tắt feature flag của module lỗi cho tenant đó (từ Đợt 2), giữ hệ thống chạy cho tenant khác. | ≤ 5 phút |
| Lỗi AI Agent | Bật nút tắt nhanh AI (FN-2108); POS và các phân hệ khác không bị ảnh hưởng (BR-25). | ≤ 1 phút |

Sau mỗi rollback: ghi biên bản (thời điểm, commit, nguyên nhân, dữ liệu ảnh hưởng), phân tích nguyên nhân trước khi deploy lại.

### 3.5 Sao lưu định kỳ & phục hồi

- Sao lưu DB production định kỳ để đạt **RPO ≤ 15 phút**; lưu ngoài thư mục ứng dụng và ngoài server nếu có thể.
- Mục tiêu khôi phục dịch vụ **RTO ≤ 1 giờ**; diễn tập phục hồi từ bản sao lưu ít nhất mỗi tháng và trước Go-Live.
- `pg_dump` trước mỗi migration là bắt buộc, kể cả trên Staging.

### 3.6 Danh mục kiểm tra Bảo mật, Pháp lý & Ngân sách AI

| Nhóm | Hạng mục kiểm tra | Thời điểm |
| --- | --- | --- |
| Bảo mật | HTTPS/TLS; hash mật khẩu/PIN; RBAC kiểm tra phía server; khoá PIN sau 5 lần sai; giới hạn tần suất đăng nhập; không ghi secret vào log. | Mỗi bước |
| Cô lập tenant | `tenant_id` chỉ từ JWT; repository luôn lọc tenant; test chéo tenant cho bảng mới; cân nhắc bật PostgreSQL Row Level Security làm lớp phòng thủ thứ hai trước Go-Live. | Mỗi bước, Gate |
| Audit | `audit_logs` append-only; thu hồi UPDATE/DELETE với user ứng dụng. | Bước 1, Bước 4 |
| Secret | Không đọc/in/commit `.env*` thật; chỉ `.env.example`; secret đặt trên server. | Mỗi bước |
| Hoá đơn điện tử | HĐĐT khởi tạo từ máy tính tiền theo **Nghị định 70/2025/NĐ-CP**. | Bước 10, Gate 3 |
| Dữ liệu cá nhân | Tuân thủ **Luật 91/2025/QH15** và **Nghị định 356/2025/NĐ-CP**: thu thập có đồng ý, đúng mục đích, cho phép truy xuất/chỉnh sửa/xoá/rút đồng ý, ghi log xử lý; dữ liệu khách của mỗi tenant thuộc tenant đó; dữ liệu gửi LLM được che bớt. | Bước 8, Bước 10, trước Go-Live |
| Hợp đồng SaaS | Điều khoản dịch vụ, chính sách dữ liệu, cam kết sao lưu/khôi phục cho tenant. | Trước Go-Live |
| Ngân sách AI | **`FNB_AI_API_KEY` riêng** trên server `fnb-api`, không dùng chung key với dự án khác, không đưa xuống trình duyệt/POS; hạn mức ngày/tháng theo gói SaaS (Starter/Pro/Chain) với **hard cap**; cảnh báo 50/80/100%; nút tắt nhanh; đối soát `ai_usage_logs` hằng tuần. | Bước 8 trở đi |

## 4. Kế hoạch Kiểm thử (QA/UAT), Pilot 2 tuần & Go-Live Thương mại

### 4.1 Chiến lược kiểm thử 5 lớp

| Lớp | Nội dung | Công cụ / cách làm | Đạt khi |
| --- | --- | --- | --- |
| 1. Unit / Service | Tính tiền, VAT, làm tròn, quy đổi đơn vị, BOM, ca, lương, P&L | Unit test + integration test với DB test riêng | Xanh 100%; tiền không dùng số thực nhị phân. |
| 2. Cross-tenant Isolation Security | Dùng JWT tenant A đọc/sửa/xoá dữ liệu tenant B trên mọi endpoint, kể cả báo cáo, export, AI tool | Bộ test tự động quét endpoint, chạy lại mỗi bước | 0 rò dữ liệu; trả 403/404; truy cập chéo ghi audit. |
| 3. POS Offline-first & Idempotency | Ngắt mạng, bán, bật mạng, gửi lại cùng khoá nhiều lần | Test tự động + thử tay trên POS | Không trùng bill/thanh toán/phiếu kho; hiển thị số bill chờ đồng bộ. |
| 4. BOM Atomic Transaction & P&L Reconciliation | Giả lập lỗi giữa transaction thanh toán; đối soát báo cáo với bill và thẻ kho; đối soát P&L với nguồn | Test transaction + script đối soát | Rollback toàn bộ khi lỗi; báo cáo và P&L khớp nguồn. |
| 5. AI Benchmark | 10 kịch bản thực tế (hỏi doanh thu, Food Cost, tồn kho, P&L, cảnh báo, kỳ không có dữ liệu, hỏi chéo tenant, hỏi ngoài quyền) | Bộ câu hỏi chuẩn + đối chiếu báo cáo gốc | ≥ 8/10 hữu ích; **0 bịa số liệu**; không lộ dữ liệu ngoài tenant/quyền. |

### 4.2 UAT theo Đợt

- **Đợt 1:** 15 tiêu chí SPEC Mục 8.5.
- **Đợt 2:** 18 tiêu chí SPEC Mục 8.6.
- **AI Agent:** 6 tiêu chí SPEC Mục 8.7.
- **Đợt 3–4:** lập checklist UAT riêng ở đầu mỗi Đợt, dựa trên DoD của Bước 9–14.

### 4.3 Lịch Pilot 2 tuần tại 1–2 quán Cafe/Trà sữa thật

| Giai đoạn | Việc cần làm | Người phụ trách | Kết quả mong đợi |
| --- | --- | --- | --- |
| **Ngày 1–3: Chuẩn bị** | Khảo sát thiết bị (máy POS cảm ứng, máy in Bill/Bar/Tem, mạng LAN); nhập menu, size, đường/đá/topping, giá chi nhánh; khai báo nguyên liệu, quy đổi, BOM; nhập tồn đầu kỳ; cài Print Bridge; tạo tài khoản & PIN; **đào tạo thu ngân/pha chế/quản lý** (bán, thanh toán, mở/đóng ca, nhập kho, xử lý mất mạng, in lại). | Vận hành Pilot, Cursor hỗ trợ kỹ thuật | Menu + BOM đầy đủ; in thử đủ 3 loại phiếu; nhân viên tự bán được bill thử. |
| **Ngày 4–6: Chạy song song** | Chạy FNBOSAI song song với cách bán hiện tại; đối chiếu doanh thu, số bill, tiền mặt cuối ca mỗi ngày; ghi nhận lỗi, thao tác chậm, khó dùng. | Thu ngân, quản lý quán, QA | Chênh lệch doanh thu/quỹ được giải thích; danh sách lỗi ưu tiên. |
| **Ngày 7–14: Chạy chính thức** | FNBOSAI là hệ thống bán chính cho toàn bộ ca; cuối mỗi ngày **kiểm kê và đối soát tồn kho BOM** với lượng bán; theo dõi đồng bộ offline, lỗi in; cuối tuần tổng hợp Food Cost %, thời gian bấm bill. | Quản lý quán, QA, anh Tuấn duyệt | Số liệu Pilot đủ 8 ngày chạy chính thức để đánh giá Go/No-Go. |

Mỗi ngày Pilot ghi nhật ký: số bill, doanh thu, lệch quỹ, lệch tồn, sự cố, thời gian xử lý, phản hồi nhân viên.

### 4.4 Bảng tiêu chí Go / No-Go trước khi mở bán SaaS cho khách hàng ngoài

| # | Tiêu chí | Ngưỡng Go | Cách đo |
| --- | --- | --- | --- |
| 1 | Rò dữ liệu giữa tenant | **0 lỗi** | Bộ test cô lập tenant + rà soát log Pilot |
| 2 | Độ lệch tồn kho theo BOM | **< 2%** so với kiểm kê thực tế cuối ngày | Đối soát tồn cuối ngày trong Pilot |
| 3 | Thời gian bấm bill (chọn món → thanh toán → in) | **≤ 15 giây** cho đơn thông thường | Bấm giờ mẫu ≥ 30 bill trong giờ cao điểm |
| 4 | Uptime hệ thống | **≥ 99,9%** | Giám sát trong Pilot và Staging |
| 5 | Lệch quỹ cuối ca | **Đối soát rõ 100%** các ca có lệch (có lý do, người duyệt) | Báo cáo ca & duyệt chênh lệch |
| 6 | Đơn trùng khi offline/đồng bộ | **0 đơn trùng** | Nhật ký đồng bộ POS |
| 7 | In ấn | In đủ Bill/Phiếu pha chế/Tem ly; lỗi in in lại được | Kiểm tra tại quầy |
| 8 | Lỗi nghiêm trọng còn mở | **0 lỗi** mức chặn bán hàng/sai tiền/sai kho | Danh sách lỗi Pilot |
| 9 | Sao lưu & phục hồi | Diễn tập phục hồi đạt RPO ≤ 15 phút, RTO ≤ 1 giờ | Biên bản diễn tập |
| 10 | Pháp lý & hợp đồng | Điều khoản SaaS, chính sách dữ liệu cá nhân sẵn sàng | Kế toán/Pháp lý xác nhận |

**No-Go** nếu bất kỳ tiêu chí 1, 2, 5, 6, 8 không đạt: sửa lỗi, chạy lại phần Pilot liên quan trước khi mở bán.

### 4.5 Go-Live thương mại

1. Đạt Gate 1 + Pilot đạt Go → phát hành gói Starter cho nhóm Cafe/Trà sữa.
2. Onboarding tenant mới theo FN-2009 (từ Đợt 2): tạo tenant, gán gói, nhập menu/BOM mẫu, đào tạo.
3. Theo dõi 2 tuần đầu sau Go-Live: lỗi, uptime, yêu cầu hỗ trợ, chi phí AI theo tenant.
4. Các gói Pro/Chain và phân hệ Đợt 2–4 mở dần theo feature flag khi đạt gate tương ứng.

## 5. Quản trị Rủi ro (Risk Register)

| # | Rủi ro | Mức độ | Tác động | Dấu hiệu nhận biết | Phương án xử lý / phòng ngừa |
| --- | --- | --- | --- | --- | --- |
| 1 | Rò dữ liệu giữa các tenant | Cao | Mất niềm tin, rủi ro pháp lý, mất khách SaaS | Test cô lập fail; log có truy vấn không lọc `tenant_id` | TenantGuard + repository lọc tenant; test cô lập mỗi bước; review code truy vấn; cân nhắc RLS trước Go-Live. |
| 2 | Sai lệch tồn kho BOM (định mức sai, quy đổi sai) | Cao | Food Cost sai, chủ quán không tin số liệu | Lệch tồn cuối ngày ≥ 2% trong Pilot | Kiểm tra BOM mẫu với quán; quy đổi đơn vị cơ sở (BR-18); đối soát tồn hằng ngày; điều chỉnh bằng kiểm kê có duyệt. |
| 3 | Mất mạng tại quán làm gián đoạn bán hàng | Trung bình | Mất doanh thu, ùn quầy | POS báo offline, bill chờ đồng bộ tăng | Offline-first IndexedDB, in qua LAN; đồng bộ idempotent (BR-14); hiển thị số bill chờ đồng bộ. |
| 4 | Trùng bill/thanh toán khi đồng bộ lại | Cao | Doanh thu và tồn kho sai | Bill trùng số tiền/giờ; kho bị trừ hai lần | `idempotency_key` bắt buộc; test gửi lại nhiều lần; ràng buộc duy nhất ở DB. |
| 5 | Lỗi máy in Bill/Tem ly | Trung bình | Chậm pha chế, khách chờ | Hàng đợi in kẹt, tem thiếu thông tin | Hàng đợi in + in lại; máy in dự phòng; kiểm tra máy in trong Ngày 1–3 Pilot. |
| 6 | Migration làm hỏng dữ liệu production | Cao | Mất/sai dữ liệu, dừng dịch vụ | Migration lỗi, báo cáo lệch sau deploy | `pg_dump` trước migration; thử migration trên Staging; rollback < 10 phút. |
| 7 | Vô tình đụng DB/cổng của RNOSAI hoặc PTTSHOP | Cao | Ảnh hưởng hệ thống đang chạy | Kết nối tới 5432/5433; thay đổi file ngoài FNBOSAI | Cố định cổng 5434/4100/3201; checklist môi trường; review cấu hình trước deploy. |
| 8 | Chi phí AI vượt ngân sách hoặc AI bịa số liệu | Trung bình | Lỗ chi phí AI, quyết định sai của chủ quán | Chi phí AI tăng nhanh; số AI nêu khác báo cáo | `FNB_AI_API_KEY` riêng, hard cap theo gói, cảnh báo 50/80/100%, fallback (BR-25); benchmark 0 bịa số, câu trả lời kèm nguồn (BR-23). |
| 9 | Chậm chốt nhà cung cấp HĐĐT hoặc hình thức tích hợp sàn | Trung bình | Trễ Đợt 3/Đợt 4 | Đến đầu Bước 10/12 vẫn chưa chốt | Đưa vào danh sách quyết định cần chốt trước mỗi Đợt; làm lớp adapter để đổi nhà cung cấp ít ảnh hưởng. |
| 10 | Nhân viên quán khó dùng, dữ liệu menu/BOM nhập thiếu khi Pilot | Trung bình | Pilot kéo dài, đánh giá sai | Nhiều bill sửa/huỷ, thao tác chậm > 15 giây | Đào tạo Ngày 1–3; POS ≤ 3 chạm; chạy song song Ngày 4–6; thu thập phản hồi hằng ngày. |

## 6. Phân công vai trò (RACI) & Nhịp quản trị hàng tuần

### 6.1 Ma trận RACI

Ký hiệu: **R** = Thực hiện, **A** = Chịu trách nhiệm cuối cùng/duyệt, **C** = Tham vấn, **I** = Được thông báo.

| Hoạt động | Chủ sản phẩm (Anh Tuấn) | Cursor AI / Dev | QA / Vận hành Pilot | Kế toán / Pháp lý |
| --- | --- | --- | --- | --- |
| Chốt phạm vi từng bước, quyết định mở | A | C | C | I |
| Viết prompt bước & review kế hoạch | A | R | I | I |
| Code, migration, test tự động trên nhánh `feat/...` | I | R/A | C | I |
| Review báo cáo cuối bước, duyệt merge | A | R | C | I |
| Xác nhận "OK deploy" | A | I | I | I |
| Deploy, backup, verify, rollback | A | R | C | I |
| UAT theo checklist SPEC | A | C | R | I |
| Chuẩn bị & vận hành Pilot 2 tuần | A | C | R | I |
| Đối soát doanh thu, quỹ, tồn kho, P&L | I | C | R | A |
| Pháp lý HĐĐT, dữ liệu cá nhân, hợp đồng SaaS | A | I | I | R |
| Quyết định Go / No-Go mở bán SaaS | A | C | C | C |
| Quản lý gói cước, hạn mức AI, chi phí AI | A | R | I | C |

### 6.2 Nhịp quản trị hàng tuần

| Nhịp | Nội dung | Thành phần |
| --- | --- | --- |
| Đầu tuần (thứ Hai) | Chốt mục tiêu tuần, prompt bước, rủi ro cần theo dõi | Anh Tuấn, Cursor |
| Giữa tuần | Kiểm tra tiến độ, test, vướng mắc kỹ thuật | Cursor, QA |
| Cuối tuần (thứ Sáu) | Review báo cáo bước, demo trên Local/Staging, quyết định merge/deploy | Anh Tuấn, Cursor, QA |
| Hằng ngày trong Pilot | Nhật ký Pilot: bill, doanh thu, lệch quỹ, lệch tồn, sự cố | Vận hành Pilot, QA |
| Cuối mỗi Đợt | Họp Stage-Gate, đối chiếu tiêu chí, quyết định mở Đợt kế tiếp | Anh Tuấn, QA, Kế toán/Pháp lý |
| Hằng tuần từ Bước 8 | Đối soát chi phí AI theo tenant với hạn mức gói | Anh Tuấn, Cursor |

## 7. Kế hoạch hành động ngay Tuần 1 (Quick-Start Checklist)

| # | Việc cần làm | Người thực hiện | Kết quả |
| --- | --- | --- | --- |
| 1 | Đặt `SPEC-FNBOSAI-v1.1.md` và `PLAN-FNBOSAI-v1.1.md` vào thư mục `docs/` của repo `FNBOSAI` trên máy anh. | Anh Tuấn | Cursor đọc được chuẩn SPEC + kế hoạch. |
| 2 | Mở thư mục `FNBOSAI` trong Cursor, dán **Prompt Bước 1** (nền tảng SaaS + Menu) với quy tắc: không đọc/in `.env*`, nhánh `feat/phase1-step1-foundation-menu`, không push/deploy, cổng 5434/4100/3201. | Anh Tuấn | Cursor bắt đầu Bước 1 trên nhánh riêng. |
| 3 | Cursor khởi tạo monorepo `fnb-api`, `fnb-web`, `docker-compose.yml`, `.env.example`, `README.md`; chạy migration + seed 2 tenant. | Cursor | Nền tảng chạy local. |
| 4 | Chạy build + test Bước 1 (khoá PIN, cô lập tenant, API menu POS); gửi báo cáo cuối bước. | Cursor | Báo cáo có số test pass/fail, `git status`, nhánh hiện tại. |
| 5 | Anh Tuấn cùng em rà báo cáo Bước 1, đặc biệt cô lập tenant + schema, trước khi sang Bước 2. Chưa push/deploy khi chưa "OK deploy". | Anh Tuấn | Bước 1 được duyệt hoặc có danh sách sửa. |

## 8. Phụ lục: Quy ước chung cho Cursor & Mẫu báo cáo cuối bước

### 8.1 Quy ước chung (theo SPEC v1.1 Mục 9)

1. Đọc toàn bộ SPEC v1.1 và kế hoạch này trước mỗi bước; nếu khác prompt bước thì hỏi lại trước khi làm.
2. Không đọc, không in, không commit file `.env*` thật; chỉ tạo/cập nhật `.env.example`.
3. Mỗi bước một nhánh riêng; không push, không deploy, không đụng `main` khi chưa có "OK deploy".
4. Trước mỗi migration: sao lưu DB bằng `pg_dump`.
5. Mọi API nghiệp vụ: JWT → `TenantGuard` → RBAC → feature flag (từ Đợt 2) → repository lọc `tenant_id`.
6. Tiền và số lượng dùng kiểu chính xác.
7. Viết test cho: khoá PIN, cô lập tenant, idempotency, trừ kho BOM nguyên tử, đóng ca; với AI: tool không vượt tenant/quyền, đề xuất chỉ ở trạng thái nháp tới khi duyệt, fallback khi hết hạn mức AI.

### 8.2 Mẫu báo cáo cuối bước

| Mục | Nội dung cần báo cáo |
| --- | --- |
| Bước / Nhánh | Tên bước, nhánh hiện tại, commit mới nhất |
| File / module | Danh sách module, file đã tạo/sửa |
| Migration | Tên migration đã chạy, xác nhận đã `pg_dump` trước migration |
| Build | Kết quả `npm run build`, `tsc --noEmit` của `fnb-api` và `fnb-web` |
| Test | Số test pass/fail theo từng nhóm (PIN, cô lập tenant, idempotency, BOM, ...) |
| DoD | Bảng DoD của bước: từng tiêu chí Đạt/Chưa đạt |
| Git | `git status`; xác nhận chưa push, chưa deploy |
| Vướng mắc | Câu hỏi cần anh Tuấn quyết định |

*— Hết tài liệu Kế hoạch triển khai FNBOSAI v1.1 —*
