# ĐẶC TẢ CHỨC NĂNG & KIẾN TRÚC HỆ THỐNG (SPEC) — FNBOSAI v1.1

**Sản phẩm:** FNBOSAI — Nền tảng POS & Quản trị Chuỗi F&B Multi-Tenant SaaS
**Chủ sở hữu:** CÔNG TY TNHH GIẢI PHÁP QUẢNG CÁO PTT
**Kho mã nguồn:** https://github.com/sdadtuan/FNBOSAI
**Phiên bản:** 1.1 | **Ngày:** 26/12/2026 | **Trạng thái:** Dự thảo để triển khai bằng Cursor
**Tài liệu gốc tham chiếu:** FRS v3.0 — Đặc tả chức năng giải pháp bán hàng chuyên biệt ngành F&B (25/12/2026)

> Tài liệu này dành cho Product, Dev (Cursor AI), QA và Vận hành. Cursor đọc file này trong `docs/SPEC-FNBOSAI-v1.1.md` của repo FNBOSAI để lập kế hoạch code, kiểm thử và nghiệm thu theo từng bước.

## Mục lục

1. Thông tin tài liệu & Tổng quan FNBOSAI
2. Kiến trúc kỹ thuật (Modular Monolith Multi-Tenant)
3. Ma trận Vai trò & Phân quyền (RBAC)
4. Đặc tả chi tiết 21 phân hệ chức năng (FN-01xx đến FN-21xx)
5. Quy tắc nghiệp vụ cốt lõi (BR-01 .. BR-25) & Công thức tài chính F&B
6. Mô hình dữ liệu (Database Schema Overview)
7. Yêu cầu phi chức năng, Bảo mật & Pháp lý Việt Nam
8. Lộ trình triển khai 4 Đợt & Checklist nghiệm thu (UAT)
9. Phụ lục: Quy ước dành cho Cursor khi code

## 1. Thông tin tài liệu & Tổng quan FNBOSAI

### 1.1 Thông tin tài liệu

| Hạng mục | Nội dung |
| --- | --- |
| Tên tài liệu | Đặc tả chức năng & Kiến trúc hệ thống (SPEC) — FNBOSAI v1.1 |
| Sản phẩm | FNBOSAI — Nền tảng POS & Quản trị Chuỗi F&B Multi-Tenant SaaS |
| Đơn vị sở hữu | CÔNG TY TNHH GIẢI PHÁP QUẢNG CÁO PTT (Người đại diện pháp luật: Trương Quốc Tuấn) |
| Repository | https://github.com/sdadtuan/FNBOSAI (repo mới, độc lập) |
| Phiên bản / Ngày | v1.1 / 26/12/2026 |
| Phạm vi chức năng | 21 phân hệ (FN-01xx → FN-21xx), 25 quy tắc nghiệp vụ (BR-01 .. BR-25) |
| Kế thừa từ | FRS v3.0 (16 phân hệ FN-01xx .. FN-16xx, BR-01 .. BR-12) |
| Bổ sung mới | 4 phân hệ FN-17xx HRM, FN-18xx Kế toán lợi nhuận P&L, FN-19xx Kinh doanh & Tăng trưởng, FN-20xx Super Admin SaaS; BR-13 .. BR-22. Ở v1.1: Phân hệ 21 AI Agent hỗ trợ (FN-21xx); BR-23 .. BR-25 |
| Đối tượng đọc | Product Owner, Cursor AI (Dev), QA, Vận hành, Kinh doanh SaaS của PTT |

**Lịch sử phiên bản**

| Bản | Ngày | Nội dung thay đổi |
| --- | --- | --- |
| v1.0 | 26/12/2026 | Bản đầu tiên: 20 phân hệ (FN-01xx → FN-20xx), BR-01 .. BR-22, kiến trúc Multi-Tenant SaaS, lộ trình 4 đợt. |
| v1.1 | 26/12/2026 | Bổ sung Phân hệ 21: AI Agent hỗ trợ vận hành & quản trị F&B (FN-21xx); kiến trúc Tool-Calling an toàn, Human-in-the-Loop, AI Budget Guard & Fallback; quyền AI trong RBAC; BR-23 .. BR-25; Cụm dữ liệu 7; Bước 8 và UAT AI Agent. |

### 1.2 Mục đích

- Mô tả đầy đủ chức năng của FNBOSAI ở mức từng chức năng (mã `FN-xxxx`): mô tả xử lý, quy tắc nghiệp vụ liên quan và đợt triển khai.
- Chốt kiến trúc kỹ thuật, mô hình dữ liệu, phân quyền và các quy tắc nghiệp vụ để Cursor code thống nhất qua nhiều bước.
- Làm căn cứ nghiệm thu (UAT) cho Đợt 1 (MVP Cafe/Trà sữa) và Đợt 2 (P&L, HRM, Kinh doanh, Super Admin).

### 1.3 Định vị sản phẩm & ranh giới với RNOSAI

| Tiêu chí | FNBOSAI | RNOSAI (rs.pttads.vn) |
| --- | --- | --- |
| Mục đích | POS + quản trị chuỗi F&B, bán SaaS cho nhiều thương hiệu F&B bên ngoài | Hệ thống quản trị nội bộ của agency PTT (CRM, SEO/GEO Agent, Ads, Automation, Portal) |
| Mô hình dữ liệu | Multi-tenant: mỗi thương hiệu F&B là một `tenant`, nhiều chi nhánh | Một agency (PTT) quản lý nhiều khách hàng |
| Dịch vụ | `fnb-api` (NestJS), `fnb-web` (Next.js), Print Bridge | `ptt-crm-api` và các dịch vụ RNOSAI |
| Cơ sở dữ liệu | PostgreSQL riêng `fnb_db` (port host 5434) | `rnosaidb` (5433), `pttshop_prod` (5432) — **không dùng chung** |
| Repository | https://github.com/sdadtuan/FNBOSAI | Repo RNOSAI riêng |
| Liên kết | Đợt 3: đẩy sự kiện khách hàng/tích điểm/QR sang rs.pttads.vn qua Webhook/API (bảng `outbox_events`) | Nhận webhook từ FNBOSAI để chạy CRM & Zalo Marketing |

**Nguyên tắc tách biệt:**

- FNBOSAI **không** dùng chung database, port, biến môi trường hay tên miền với RNOSAI. FNBOSAI chạy độc lập.
- Từ **Bước 5 đến Bước 14**, trước khi viết mới bất kỳ chức năng nào, phải kiểm tra mã nguồn RNOSAI tại `/Users/quoctuan/Documents/CursorAI/RNOSAI`. Ưu tiên dùng lại code RNOSAI nếu có phần phù hợp; chỉ viết mới phần RNOSAI chưa có hoặc không phù hợp, và ghi rõ lý do.
- Bước 5 ưu tiên kiểm tra `services/ptt-crm-api/src/finance` và các phần liên quan đến sổ quỹ, chi phí, xuất Excel.
- Code được chuyển phải chỉnh theo kiến trúc đa tenant, phân quyền chi nhánh và giao diện Bento v2 của FNBOSAI. Loại bỏ dữ liệu nội bộ, secret và cấu hình riêng của PTT.
- Chỉ đọc RNOSAI, không sửa RNOSAI. Không dùng chung database hay biến môi trường.
- Cuối mỗi bước, báo cáo bảng gồm: chức năng, file nguồn RNOSAI, file đích FNBOSAI, phần đã chỉnh sửa, và các phần phải viết mới kèm lý do.
- Mọi tích hợp với rs.pttads.vn đi qua API/Webhook có xác thực, không truy cập trực tiếp database của nhau.

### 1.4 Ba quyết định nền tảng đã chốt

| # | Quyết định | Hệ quả thiết kế |
| --- | --- | --- |
| 1 | **Bán SaaS cho nhiều thương hiệu F&B bên ngoài ngay từ ngày đầu** | Mọi bảng nghiệp vụ có `tenant_id`; cô lập tenant ở tầng Guard/Repository; có Super Admin của PTT quản lý tenant, gói cước, feature flag. |
| 2 | **Đợt 1 MVP ưu tiên Cafe / Trà sữa (trả trước tại quầy)** | Luồng POS: chọn món → thanh toán → in bill/tem ly → pha chế. Sơ đồ bàn, gửi bếp theo lượt, KDS để sang Đợt 3. Thao tác POS ≤ 3 chạm. |
| 3 | **Kho & BOM bắt buộc có ngay trong Đợt 1; trừ kho BOM nguyên tử ngay lúc Thanh toán thành công** | Thanh toán, ghi `payments`, tạo phiếu xuất kho theo BOM và cập nhật tồn nằm trong **cùng một transaction** DB. Trả trước xong mới in tem pha chế → khớp 100% doanh thu, tránh âm kho ảo. |

Các câu hỏi mở của FRS v3.0 đã được trả lời: (a) trừ kho tại thời điểm **thanh toán thành công**; (b) MVP **có** Kho + BOM; (c) ưu tiên **Cafe/Trà sữa**. Các câu hỏi còn mở: nhà cung cấp hoá đơn điện tử; tích hợp trực tiếp hay qua đối tác trung gian cho GrabFood/ShopeeFood; phí dịch vụ tính ở bước Order hay Thanh toán (đề xuất: tính khi thanh toán, theo cấu hình chi nhánh).

### 1.5 Phạm vi

- **Mô hình ngành:** Cafe/Trà sữa/kiot take-away (Đợt 1); nhà hàng, ăn nhanh, buffet (Đợt 3); chuỗi nâng cao, giao hàng, karaoke/bi-a (Đợt 4).
- **Kênh bán:** Tại quầy POS (Đợt 1); QR tại bàn, cửa hàng online (Đợt 3); GrabFood/ShopeeFood, đặt bàn (Đợt 4).
- **Quản trị:** Nhân sự F&B, Kế toán quản trị lợi nhuận (P&L), Kinh doanh/KPI, Super Admin SaaS (Đợt 2).
- **AI hỗ trợ:** AI Agent hỗ trợ vận hành & quản trị F&B (FN-21xx): hỏi–đáp số liệu, cảnh báo bất thường, bản tin vận hành (Đợt 2); dự báo, tối ưu thực đơn, xếp ca, gợi ý bán kèm O2O (Đợt 3).
- **Ngoài phạm vi:** Sổ cái kế toán thuế đầy đủ (FNBOSAI chỉ xuất dữ liệu chuẩn cho MISA/kế toán thuế); bếp trung tâm nâng cao; bảng lương theo luật lao động/BHXH chi tiết (chỉ tính lương quản trị để đưa vào P&L).

### 1.6 Thuật ngữ

| Thuật ngữ | Ý nghĩa |
| --- | --- |
| Tenant | Một thương hiệu F&B thuê FNBOSAI (khách hàng SaaS của PTT) |
| Branch | Chi nhánh/cửa hàng thuộc một tenant |
| POS | Điểm bán hàng tại quầy/thiết bị cầm tay |
| KDS | Màn hình bếp/bar hiển thị món cần làm |
| BOM | Định mức nguyên liệu của món/size/topping |
| COGS | Giá vốn hàng bán (Cost of Goods Sold) |
| OPEX | Chi phí vận hành (mặt bằng, điện nước, marketing, khấu hao...) |
| P&L | Báo cáo Lãi – Lỗ (Profit & Loss) |
| MRR / ARR | Doanh thu thuê bao định kỳ theo tháng / theo năm của PTT |
| Idempotency key | Khoá chống xử lý trùng một yêu cầu (bill, thanh toán, đồng bộ offline) |
| Outbox | Bảng hàng đợi sự kiện ghi cùng transaction nghiệp vụ để phát đi sau |
| AOV | Giá trị bill trung bình |
| RBAC | Phân quyền theo vai trò |
| Feature Flag | Cờ bật/tắt module theo gói cước hoặc theo tenant |
| AI Agent / Copilot | Trợ lý AI hỏi–đáp và đề xuất dựa trên dữ liệu thật của tenant |
| Tool-Calling | Cơ chế LLM gọi các hàm/tool nội bộ đã kiểm soát quyền để lấy dữ liệu |
| Human-in-the-Loop | Người có quyền phải duyệt trước khi đề xuất của AI được ghi sổ hoặc gửi đi |
| Hallucination (bịa số) | AI đưa ra số liệu không có trong dữ liệu thật |
| AI Budget Guard | Cơ chế giới hạn chi phí gọi AI theo tenant/gói và fallback khi vượt hạn mức |

## 2. Kiến trúc kỹ thuật (Modular Monolith Multi-Tenant)

### 2.1 Thành phần hệ thống

| Thành phần | Công nghệ | Cổng / Ghi chú |
| --- | --- | --- |
| `apps/fnb-api` | NestJS + TypeScript + Prisma ORM | API port **4100**, tiền tố `/api` |
| `fnb_db` | PostgreSQL 15 trong `docker-compose.yml`, có healthcheck | Port host **5434** (tránh 5432, 5433) |
| `apps/fnb-web` | Next.js (App Router) + TypeScript + Tailwind CSS | Web port **3201**; khu vực `/admin`, `/pos`, `/super-admin` |
| Print Bridge | Electron (LAN/USB), nền `ops-desktop` | Chạy tại máy quầy, nhận lệnh in Bill / Phiếu pha chế / Tem ly |
| Hàng đợi nội bộ | Bảng `outbox_events` + worker trong fnb-api | Phát sự kiện nội bộ và webhook ra ngoài (Đợt 3) |
| Lưu trữ cục bộ POS | IndexedDB trên trình duyệt | Giỏ hàng, hàng đợi bill offline, cache thực đơn |

### 2.2 Cấu trúc monorepo đề xuất

```text
FNBOSAI/
├── apps/
│   ├── fnb-api/            # NestJS
│   │   ├── src/modules/
│   │   │   ├── core/       # tenant, branch, auth, rbac, audit, settings
│   │   │   ├── menu/       # category, item, variant, option, price
│   │   │   ├── pos/        # order, payment, shift, print
│   │   │   ├── inventory/  # ingredient, recipe, warehouse, stock doc
│   │   │   ├── hrm/        # roster, attendance, payroll
│   │   │   ├── finance/    # cashbook, fixed cost, payable, P&L
│   │   │   ├── business/   # KPI, menu engineering, promotion analytics
│   │   │   ├── crm/        # customer, loyalty
│   │   │   ├── saas/       # super admin, plan, subscription, feature flag
│   │   │   └── ai-agent/   # AI copilot, tools, drafts, anomaly, brief, budget guard (v1.1)
│   │   └── prisma/         # schema.prisma, migrations, seed.ts
│   ├── fnb-web/            # Next.js: /admin, /pos, /super-admin
│   └── print-bridge/       # Electron LAN/USB (Đợt 1 bản tối thiểu)
├── packages/shared/        # kiểu dữ liệu, hằng số, công thức dùng chung
├── docs/SPEC-FNBOSAI-v1.1.md
├── docker-compose.yml
└── .env.example
```

**Modular Monolith:** một dịch vụ `fnb-api` duy nhất, chia module theo phân hệ; các module giao tiếp qua service nội bộ hoặc sự kiện outbox, không gọi chéo database tuỳ tiện. Cách này đủ gọn cho MVP nhưng vẫn tách được dịch vụ khi quy mô lớn.

### 2.3 Cô lập đa Tenant (bắt buộc)

1. `tenant_id` **chỉ** lấy từ JWT đã xác thực (qua `TenantGuard` / decorator `@CurrentTenant()`); tuyệt đối không tin `tenant_id` do client gửi trong body/query.
2. Mọi bảng nghiệp vụ có cột `tenant_id NOT NULL` và index bắt đầu bằng `tenant_id`, ví dụ `(tenant_id, branch_id, created_at)`.
3. Mọi truy vấn đọc/sửa/xoá đi qua repository có scope `tenant_id`; cấm `findUnique({ where: { id } })` không kèm tenant. Bản ghi khác tenant trả **404** (không tiết lộ sự tồn tại) hoặc **403**.
4. Khoá ngoại giữa các bảng nghiệp vụ nên kiểm tra cùng tenant (composite FK `(tenant_id, id)` hoặc kiểm tra ở service).
5. Người dùng chỉ thao tác trên các `branch_id` được gán, trừ OWNER/CHAIN_MANAGER.
6. `SUPER_ADMIN` của PTT dùng vùng `/super-admin` riêng, chỉ xem dữ liệu quản trị SaaS (tenant, gói, hạn dùng); nếu cần truy cập dữ liệu tenant để hỗ trợ thì phải ghi audit và có thời hạn.
7. Có bộ test tự động chứng minh 2 tenant độc lập không rò dữ liệu (đọc, sửa, xoá chéo).
8. Tuỳ chọn nâng cao: bật PostgreSQL Row Level Security làm lớp phòng thủ thứ hai.

### 2.4 Xác thực & phiên làm việc

| Luồng | Endpoint | Mô tả |
| --- | --- | --- |
| Đăng nhập Web Admin | `POST /api/auth/login` | Email + mật khẩu → JWT chứa `sub`, `tenantId`, `roleCode`, `branchIds` |
| Đăng nhập POS bằng PIN | `POST /api/auth/pin-login` | `tenantCode` + `branchId` + PIN; sai 5 lần liên tiếp → khoá PIN 15 phút, ghi AuditLog; đúng → reset bộ đếm |
| Super Admin PTT | `POST /api/super-admin/auth/login` | Tài khoản nền tảng riêng, không thuộc tenant nào |
| Làm mới phiên | `POST /api/auth/refresh` | Refresh token xoay vòng, thu hồi được |

Mật khẩu và PIN lưu dạng hash (bcrypt/argon2). JWT ký bằng secret riêng của FNBOSAI.

### 2.5 POS Offline-first & chống trùng

- POS lưu **cache thực đơn theo chi nhánh**, **giỏ hàng hiện tại** và **hàng đợi bill chưa đồng bộ** trong IndexedDB.
- Mỗi bill tạo ở client có `client_order_id` (UUID) và `idempotency_key`; server lưu `idempotency_keys` và trả lại kết quả cũ nếu nhận lại cùng khoá.
- Mất mạng: vẫn bán tiền mặt, in bill/tem qua Print Bridge LAN; bill vào hàng đợi `outbox` cục bộ.
- Có mạng: đồng bộ tuần tự theo thứ tự tạo; server xử lý idempotent, trừ kho BOM theo thời điểm thanh toán thực tế; xung đột (món đã ngừng bán, giá đổi) được ghi nhận và báo quản lý.
- Thanh toán QR/chuyển khoản khi offline: chỉ ghi nhận thủ công có xác nhận của thu ngân, đối soát lại khi có mạng.
- Hiển thị rõ số bill đang chờ đồng bộ trên POS.

### 2.6 In ấn

- Máy in: `RECEIPT` (Bill K80/K58), `BAR` (Phiếu pha chế), `LABEL` (Tem ly), kết nối `LAN` hoặc `USB`.
- Print Bridge nhận lệnh in từ POS qua localhost/LAN, có hàng đợi và tự chuyển máy in dự phòng khi lỗi.
- Cafe/Trà sữa: sau khi thanh toán thành công → in Bill cho khách + Tem ly cho từng ly (tên món, size, đường/đá, topping, số thứ tự) + Phiếu pha chế nếu cấu hình.
- Mẫu in tuỳ biến logo, chân trang, QR (FN-0106).

### 2.7 Luồng dữ liệu tự động một mạch tới P&L

```text
POS (Doanh thu thuần)
   + Kho/BOM (COGS, hao hụt)
   + HRM (Quỹ lương, Labor Cost)
   + Thu-Chi / Chi phí cố định (OPEX)
        ↓
Báo cáo Lãi–Lỗ (P&L) realtime theo chi nhánh & toàn chuỗi
```

| Nguồn | Dữ liệu sinh ra | Đi vào P&L |
| --- | --- | --- |
| POS / Thanh toán | Bill PAID, giảm giá, hoàn tiền, phương thức thanh toán | Doanh thu gộp, giảm trừ, doanh thu thuần |
| Kho / BOM | Phiếu xuất bán theo BOM, hao hụt, kiểm kê | Giá vốn hàng bán (COGS) |
| HRM | Bảng lương đã chốt theo kỳ/chi nhánh | Chi phí nhân sự |
| Sổ thu–chi & chi phí cố định | Phiếu chi vận hành, phân bổ mặt bằng, điện nước, marketing, khấu hao | OPEX |

Nguyên tắc: **nhập một lần, dùng nhiều nơi** — không nhập lại doanh thu hay giá vốn bằng tay ở phân hệ tài chính.

### 2.8 Sự kiện miền & Outbox

| Sự kiện | Phát sinh khi | Người tiêu thụ |
| --- | --- | --- |
| `OrderPaid` | Thanh toán thành công | Trừ kho BOM (cùng transaction ở Đợt 1), in ấn, báo cáo, tích điểm (Đợt 3) |
| `OrderRefunded` / `OrderVoided` | Quản lý duyệt huỷ/hoàn | Phiếu điều chỉnh kho, đảo doanh thu, audit |
| `ShiftClosed` | Đóng ca | Đối soát quỹ, báo cáo ca |
| `StockLow` | Tồn dưới ngưỡng | Cảnh báo thủ kho |
| `PayrollLocked` | Chốt bảng lương | Đưa chi phí nhân sự vào P&L |
| `CustomerUpserted` | Tạo/cập nhật khách | Webhook sang rs.pttads.vn (Đợt 3) |
| `AiAnomalyDetected` | AI/luật phát hiện bất thường (FN-2102) | Thông báo quản lý, Dashboard |
| `AiDraftApproved` | Người có quyền duyệt đề xuất AI | Service nghiệp vụ tương ứng, AuditLog |
| `AiBudgetThresholdReached` | Mức dùng AI đạt 50/80/100% hạn mức | Owner tenant, Super Admin |

Sự kiện được ghi vào `outbox_events` trong cùng transaction với nghiệp vụ, worker gửi lại khi lỗi (at-least-once, consumer idempotent).

### 2.9 Môi trường & quy tắc làm việc với repo

- Chỉ tạo/sửa `.env.example`; không đọc, không in, không commit `.env*` thật.
- Mỗi bước làm trên nhánh riêng (ví dụ `feat/phase1-step1-foundation-menu`); không push, không deploy, không đụng `main` khi chưa có xác nhận "OK deploy".
- Không dùng port/database của dự án khác: DB 5434, API 4100, Web 3201.
- Migration Prisma có tên rõ ràng; seed idempotent tạo 2 tenant mẫu `CAFE_ALPHA` và `TEA_BETA`.

### 2.10 Kiến trúc AI Agent hỗ trợ (phân hệ `ai-agent`, bổ sung v1.1)

Phân hệ `ai-agent` là một module trong Modular Monolith `apps/fnb-api`, giao tiếp với các phân hệ khác qua service nội bộ. AI Agent **không** có quyền truy cập database trực tiếp và **không** nằm trên đường xử lý bán hàng của POS.

```text
Người dùng (Web /admin, Mobile) → API AI Agent → AI Orchestrator
   → AI Budget Guard (kiểm tra hạn mức tenant/gói)
   → LLM Provider (API key chỉ ở server)
   → Tool Registry (tool chỉ đọc / tool tạo Draft)
        → Service nghiệp vụ + TenantGuard + RBAC (từ JWT)
        → Dữ liệu POS, Kho/BOM, HRM, P&L, KPI của đúng tenant
   → Câu trả lời kèm nguồn số liệu  |  Đề xuất ở trạng thái DRAFT/PENDING
Người có quyền → Duyệt / Từ chối đề xuất → Ghi nghiệp vụ + AuditLog
```

**2.10.1 Tool-Calling an toàn**

1. AI Agent chỉ lấy dữ liệu qua **Tool Registry**: mỗi tool là một hàm chỉ đọc hoặc hàm tạo đề xuất, gọi service nghiệp vụ đã có sẵn (báo cáo, kho, P&L, HRM).
2. Mỗi tool chạy trong ngữ cảnh người dùng đang đăng nhập: `tenant_id`, `roleCode`, `branchIds` lấy từ JWT qua `TenantGuard` + RBAC; tham số `tenant_id` do LLM sinh ra bị bỏ qua.
3. **Tuyệt đối không** cho LLM chạy raw SQL, không cấp kết nối DB cho AI, không có tool truy vấn xuyên tenant.
4. Không dùng dữ liệu, hội thoại hay nhật ký của tenant này để huấn luyện, tinh chỉnh hoặc trả lời cho tenant khác; prompt chỉ chứa dữ liệu của tenant hiện tại.
5. Tool trả về dữ liệu đã lọc theo quyền: ví dụ BRANCH_MANAGER chỉ nhận số liệu chi nhánh được gán; mức lương chỉ trả cho OWNER/ACCOUNTANT_HR.
6. Dữ liệu cá nhân của khách gửi sang LLM được tối thiểu hoá/che bớt (SĐT, tên) theo BR-10.

**2.10.2 Human-in-the-Loop**

- AI **không tự thực thi** lệnh ghi nhạy cảm: nhập kho/tạo PO, đổi giá, sửa BOM, áp lịch ca, gửi tin nhắn cho khách, duyệt huỷ/hoàn.
- Mọi đề xuất được lưu vào `ai_action_drafts` ở trạng thái `PENDING` (bản nháp DRAFT) kèm dữ liệu đề xuất, lý do và nguồn số liệu.
- Người có quyền xem, chỉnh sửa rồi bấm **Duyệt** hoặc **Từ chối**; khi duyệt, hệ thống gọi đúng service nghiệp vụ hiện có (tạo PO, lưu lịch ca...) như thao tác thủ công và ghi `AuditLog` (người duyệt, đề xuất AI gốc, nội dung sau chỉnh sửa).
- Đề xuất quá hạn (mặc định 7 ngày) chuyển `EXPIRED`.

**2.10.3 AI Budget Guard & Fallback**

- API key của nhà cung cấp LLM chỉ lưu ở server (biến môi trường của `fnb-api`), không bao giờ đưa xuống trình duyệt/POS.
- Mỗi tenant có hạn mức chi phí AI theo **ngày** và **tháng**, mặc định theo gói SaaS (Starter/Pro/Chain), Super Admin điều chỉnh được.
- Cảnh báo khi dùng **50% / 80% / 100%** hạn mức: gửi Owner của tenant và hiển thị ở Super Admin.
- Khi chạm 100% hạn mức, LLM lỗi, quá thời gian chờ hoặc bị tắt bằng nút tắt nhanh: AI Agent **fallback nhẹ nhàng** — trả thông báo "Trợ lý AI tạm không khả dụng", vẫn hiển thị số liệu từ báo cáo có sẵn và các cảnh báo theo luật (rule-based) nếu có.
- AI Agent chạy bất đồng bộ, có timeout và circuit breaker riêng; **không bao giờ làm gián đoạn bán hàng POS**, thanh toán, in ấn hay trừ kho.
- Mọi lượt gọi ghi `ai_usage_logs` (model, token, chi phí) để đối soát chi phí.

## 3. Ma trận Vai trò & Phân quyền (RBAC)

### 3.1 Danh sách vai trò

| Mã vai trò | Tên | Phạm vi | Trách nhiệm chính | Thiết bị |
| --- | --- | --- | --- | --- |
| `SUPER_ADMIN` | Quản trị nền tảng PTT | Toàn nền tảng (ngoài tenant) | Tạo/khoá tenant, gói cước, giới hạn, feature flag, doanh thu thuê bao | Web `/super-admin` |
| `OWNER` | Chủ thương hiệu | Toàn bộ tenant | Cấu hình, giá, chính sách, báo cáo toàn chuỗi, P&L, duyệt cao nhất | Web admin, Mobile |
| `CHAIN_MANAGER` | Quản lý chuỗi | Các chi nhánh được giao | Vận hành chuỗi, menu, kho trung tâm, KPI, báo cáo chuỗi | Web admin |
| `BRANCH_MANAGER` | Quản lý chi nhánh | Chi nhánh được gán | Duyệt huỷ/hoàn/giảm giá, duyệt chênh lệch ca, kiểm kho, xếp ca, duyệt công | POS, Web |
| `CASHIER` | Thu ngân | Chi nhánh được gán | Bán hàng POS, thanh toán, mở/đóng ca, in bill/tem | POS |
| `BARISTA` | Pha chế / Bếp-Bar | Chi nhánh được gán | Nhận phiếu pha chế/KDS, báo hết món, chấm công | POS, KDS |
| `WAREHOUSE` | Thủ kho | Kho/chi nhánh được gán | Nhập, xuất, chuyển, kiểm kê, nhà cung cấp | Web, Tablet |
| `ACCOUNTANT_HR` | Kế toán & Nhân sự | Toàn tenant hoặc chi nhánh được gán | Sổ thu–chi, chi phí cố định, công nợ, P&L, bảng công, bảng lương | Web admin |

Các vai trò vận hành mở rộng ở Đợt 3–4 (Phục vụ, Lễ tân, Marketing) được tạo bằng cách gán tập quyền con từ RBAC, không cần đổi mô hình.

### 3.2 Ma trận quyền chính

Ký hiệu: ✔ = được làm; YC = yêu cầu (cần người có quyền duyệt); Duyệt = được duyệt; — = không có quyền.

| Hành động | Super Admin (PTT) | Chủ thương hiệu | QL chuỗi | QL chi nhánh | Thu ngân | Pha chế | Thủ kho | Kế toán & NS |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Quản lý tenant, gói cước, feature flag | ✔ | — | — | — | — | — | — | — |
| Cấu hình thương hiệu, chi nhánh | — | ✔ | ✔ | Xem | — | — | — | Xem |
| Sửa thực đơn, giá | — | ✔ | ✔ | Theo quyền | — | — | — | Xem |
| Bán hàng, thanh toán trên POS | — | ✔ | ✔ | ✔ | ✔ | — | — | — |
| Huỷ bill / hoàn tiền | — | Duyệt | Duyệt | Duyệt | YC | — | — | Xem |
| Giảm giá vượt ngưỡng | — | Duyệt | Duyệt | Duyệt | YC | — | — | — |
| Mở / đóng ca | — | ✔ | ✔ | ✔ | ✔ | — | — | — |
| Duyệt chênh lệch quỹ | — | ✔ | ✔ | Duyệt | YC giải trình | — | — | Xem |
| Nhập / xuất / kiểm kho | — | ✔ | ✔ | Duyệt | — | — | ✔ | Xem |
| Sửa BOM / định mức | — | ✔ | ✔ | Theo quyền | — | — | ✔ | Xem |
| Xếp ca, duyệt chấm công | — | ✔ | ✔ | ✔ | — | — | — | ✔ |
| Tính & chốt bảng lương | — | Duyệt | Xem | Xem CN | — | — | — | ✔ |
| Sổ thu–chi, chi phí cố định | — | ✔ | ✔ | Ghi chi nhánh | — | — | — | ✔ |
| Xem P&L toàn chuỗi | — | ✔ | ✔ | — | — | — | — | ✔ |
| Xem P&L chi nhánh | — | ✔ | ✔ | ✔ | — | — | — | ✔ |
| Đặt KPI, xem Menu Engineering | — | ✔ | ✔ | Xem CN | — | — | — | Xem |
| Quản lý nhân viên, vai trò, reset PIN | — | ✔ | ✔ | Trong CN | — | — | — | ✔ |
| Xem Audit log | — | ✔ | ✔ | CN | — | — | — | ✔ |

### 3.2.1 Quyền truy cập & duyệt đề xuất của AI Agent (FN-21xx) — bổ sung v1.1

| Hành động AI Agent | Super Admin (PTT) | Chủ thương hiệu | QL chuỗi | QL chi nhánh | Thu ngân | Pha chế | Thủ kho | Kế toán & NS |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Quản lý gói, hạn mức AI, nút tắt nhanh AI | ✔ | — | — | — | — | — | — | — |
| Bật/tắt tính năng AI trong tenant, xem chi phí AI của tenant | Xem tổng hợp | ✔ | Xem | — | — | — | — | Xem |
| Hỏi–đáp AI Copilot (FN-2101) | — | Toàn chuỗi | Toàn chuỗi | Trong CN | — | — | Kho CN | P&L & lương |
| Nhận cảnh báo bất thường (FN-2102) | — | Toàn chuỗi | Toàn chuỗi | CN | — | — | Kho CN | ✔ |
| Nhận bản tin vận hành & P&L (FN-2106) | — | ✔ | ✔ | CN | — | — | — | ✔ |
| Duyệt đề xuất Draft PO (FN-2103) | — | Duyệt | Duyệt | Duyệt CN | — | — | Duyệt | Xem |
| Duyệt đề xuất giá / BOM / Combo (FN-2104) | — | Duyệt | Duyệt | Theo quyền | — | — | — | Xem |
| Duyệt nháp lịch ca (FN-2105) | — | Duyệt | Duyệt | Duyệt CN | — | — | — | ✔ |
| Nhận gợi ý bán kèm / cảnh báo tác nghiệp trên POS (FN-2107) | — | ✔ | ✔ | ✔ | Nếu bật | Nếu bật | — | — |
| Xem nhật ký AI (prompt/tool/token) | Tổng hợp chi phí | ✔ | ✔ | — | — | — | — | ✔ |

Nguyên tắc: AI Agent không có vai trò riêng và không bao giờ có nhiều quyền hơn người đang hỏi; kết quả AI luôn bị giới hạn bởi quyền của người dùng đó (BR-23).

### 3.3 Cơ chế PIN trên POS

- Thu ngân/pha chế đăng nhập nhanh bằng `tenantCode` + chi nhánh + PIN 4–6 số.
- Sai PIN đủ **5 lần liên tiếp** → khoá đăng nhập PIN của nhân viên đó **15 phút** (`pin_locked_until`), hiển thị thông báo rõ ràng, ghi `AuditLog`.
- Đăng nhập đúng → đặt lại `pin_failed_attempts = 0`.
- Quản lý chi nhánh trở lên được mở khoá PIN hoặc reset PIN; thao tác ghi audit.
- Duyệt ngoại lệ (huỷ, hoàn, giảm giá vượt ngưỡng) bằng **PIN quản lý** ngay trên POS; lưu người yêu cầu và người duyệt.

### 3.4 Audit Log bất biến

- Ghi các thao tác nhạy cảm: đăng nhập sai/khoá PIN, duyệt/từ chối đề xuất của AI Agent, thay đổi hạn mức AI, đổi quyền, đổi giá, huỷ/hoàn, giảm giá, đóng ca/duyệt chênh lệch, ghi sổ/điều chỉnh kho, chốt lương, sửa chi phí, thay đổi gói cước tenant.
- Mỗi dòng: `tenant_id`, `branch_id`, `actor_id`, `action`, `entity_type`, `entity_id`, `before_json`, `after_json`, `device_id`, `ip_address`, `created_at`.
- **Chỉ ghi thêm (append-only)**: không có API sửa/xoá; ở DB thu hồi quyền UPDATE/DELETE trên bảng `audit_logs` với user ứng dụng.

## 4. Đặc tả chi tiết 21 phân hệ chức năng

Quy ước cột **Đợt**: Đợt 1 = MVP Cafe/Trà sữa; Đợt 2 = P&L, HRM, Kinh doanh, Super Admin; Đợt 3 = Nhà hàng, KDS, QR/O2O, HĐĐT, CRM, nối rs.pttads.vn; Đợt 4 = Sàn giao hàng, Đặt bàn, Karaoke/Bi-a, Mobile App, chuỗi nâng cao. Ký hiệu "Đợt 1 (một phần)" nghĩa là chỉ làm phần tối thiểu phục vụ Cafe/Trà sữa.

### 4.0 Bản đồ 21 phân hệ

| Nhóm | Phân hệ | Mã | Đợt chính |
| --- | --- | --- | --- |
| Nền tảng | Cấu hình nền tảng & Đa chi nhánh | FN-01xx | Đợt 1 |
| Nền tảng | Nhân viên & Phân quyền | FN-14xx | Đợt 1 |
| Danh mục | Thực đơn & Giá | FN-02xx | Đợt 1 |
| Danh mục | Sơ đồ bàn & Khu vực | FN-03xx | Đợt 3 |
| Bán hàng | Bán hàng POS | FN-04xx | Đợt 1 |
| Bán hàng | KDS & In ấn | FN-05xx | Đợt 1 (in), Đợt 3 (KDS) |
| Bán hàng | Khuyến mãi, Voucher & Phụ thu | FN-06xx | Đợt 2–3 |
| Bán hàng | Thanh toán, Hoá đơn & Hoàn tiền | FN-07xx | Đợt 1, HĐĐT Đợt 3 |
| Bán hàng | Ca làm việc & Quỹ tiền mặt | FN-08xx | Đợt 1 |
| Đa kênh | QR Order & Cửa hàng Online (O2O) | FN-09xx | Đợt 3 |
| Đa kênh | Sàn giao hàng (GrabFood/ShopeeFood) | FN-10xx | Đợt 4 |
| Đa kênh | Đặt bàn | FN-11xx | Đợt 4 |
| Vận hành | Kho nguyên liệu & Định mức BOM | FN-12xx | **Đợt 1** |
| Vận hành | Khách hàng thân thiết (CRM) | FN-13xx | Đợt 3 |
| Phân tích | Báo cáo vận hành | FN-15xx | Đợt 1 (cơ bản) |
| Mở rộng | Karaoke / Bi-a tính giờ | FN-16xx | Đợt 4 |
| Quản trị | Nhân sự F&B (HRM) | FN-17xx | Đợt 2 |
| Quản trị | Kế toán Lợi nhuận & Dòng tiền (P&L) | FN-18xx | Đợt 2 |
| Quản trị | Kinh doanh & Tăng trưởng | FN-19xx | Đợt 2 |
| Nền tảng SaaS | Super Admin & Quản trị SaaS (PTT) | FN-20xx | Đợt 2 |
| Trí tuệ hỗ trợ | AI Agent hỗ trợ vận hành & quản trị F&B | FN-21xx | Đợt 2 (nền tảng), Đợt 3 (dự báo & tối ưu) |

### 4.1 FN-01xx — Cấu hình nền tảng & Đa chi nhánh

Thiết lập thương hiệu (tenant), chi nhánh, thuế, phí, thiết bị, in ấn làm nền cho mọi phân hệ.

| Mã | Chức năng | Mô tả & xử lý | Quy tắc nghiệp vụ | Đợt |
| --- | --- | --- | --- | --- |
| FN-0101 | Quản lý thương hiệu / chi nhánh | Tạo, sửa, ngừng hoạt động chi nhánh; gán múi giờ (mặc định Asia/Ho_Chi_Minh), giờ cắt ngày kinh doanh, địa chỉ, MST. | Mã chi nhánh duy nhất trong tenant; chi nhánh có giao dịch chỉ được ngừng, không xoá; số chi nhánh không vượt giới hạn gói cước (BR-21). | Đợt 1 |
| FN-0102 | Cấu hình thuế, phí dịch vụ, làm tròn | Khai báo VAT theo nhóm món, phí dịch vụ, quy tắc làm tròn theo chi nhánh. | Thay đổi có hiệu lực từ thời điểm chỉ định, không áp lên bill cũ (BR-08). | Đợt 1 |
| FN-0103 | Quản lý thiết bị & máy in | Đăng ký thiết bị POS, máy in Bill/Bar/Tem (K80/K58/tem), kết nối LAN/USB, gán chi nhánh. | Mỗi thiết bị thuộc một chi nhánh; thu hồi được token thiết bị; số máy POS theo giới hạn gói. | Đợt 1 |
| FN-0104 | Cấu hình trạm chế biến | Tạo trạm (bar, bếp), gán máy in/KDS. Đợt 1: mặc định một trạm Bar cho mỗi chi nhánh Cafe/Trà sữa. | Món phải gán đúng một trạm chính. | Đợt 1 (một phần), Đợt 3 |
| FN-0105 | Quản lý lý do chuẩn | Danh mục lý do huỷ bill, hoàn tiền, giảm giá, chênh lệch quỹ, hao hụt kho. | Lý do đã dùng không xoá, chỉ ẩn. | Đợt 1 |
| FN-0106 | Mẫu in | Tuỳ biến mẫu bill, phiếu pha chế, tem ly (logo, chân trang, QR, ghi chú size/đường/đá/topping). | Giới hạn độ rộng theo khổ giấy; có bản xem trước. | Đợt 1 |
| FN-0107 | Đồng bộ cấu hình chuỗi | Đẩy danh mục/cấu hình từ trung tâm xuống chi nhánh theo phiên bản, có khoá ghi đè. | Mục bị khoá không cho chi nhánh sửa. | Đợt 4 |
| FN-0108 | Cấu hình tenant & thương hiệu | Thông tin tenant: tên, logo, mã tenant, múi giờ, tiền tệ VND, ngôn ngữ; thông tin liên hệ chủ. | Mã tenant duy nhất toàn nền tảng, dùng khi đăng nhập PIN. | Đợt 1 |

### 4.2 FN-02xx — Thực đơn & Giá (Size / Đường / Đá / Topping)

Nguồn dữ liệu duy nhất cho mọi kênh bán.

| Mã | Chức năng | Mô tả & xử lý | Quy tắc nghiệp vụ | Đợt |
| --- | --- | --- | --- | --- |
| FN-0201 | Nhóm món | Tạo cây nhóm tối đa 3 cấp, thứ tự hiển thị, ảnh, gán trạm mặc định. | Không tạo vòng lặp cha–con. | Đợt 1 |
| FN-0202 | Món & biến thể (Size) | Tạo món, SKU, thuế, ảnh; biến thể Size S/M/L có giá riêng, chọn size mặc định. | SKU duy nhất trong tenant; giá ≥ 0. | Đợt 1 |
| FN-0203 | Nhóm tuỳ chọn / topping | Nhóm dùng chung: Mức đường, Mức đá (chọn 1), Topping (chọn nhiều), bắt buộc/tuỳ chọn, min–max, giá cộng thêm. | min ≤ max; một nhóm gán được cho nhiều món. | Đợt 1 |
| FN-0204 | Combo / Set | Combo gồm các nhóm lựa chọn, giá trọn gói, cách phân bổ doanh thu về từng món. | Tổng phân bổ = giá combo. | Đợt 2 |
| FN-0205 | Bảng giá | Giá chuẩn, giá theo chi nhánh (`branch_item_prices`), khung giờ, kênh; ngày hiệu lực. | Thứ tự ưu tiên: CTKM > khung giờ > chi nhánh > chuẩn (BR-04). | Đợt 1 (chi nhánh), Đợt 3 (khung giờ/kênh) |
| FN-0206 | Món thời giá / theo cân | Nhập giá hoặc khối lượng lúc bán. | Yêu cầu quyền nhập giá. | Đợt 3 |
| FN-0207 | Trạng thái bán / tạm hết | Đánh dấu tạm hết theo chi nhánh/ca/ngày; tự hết khi nguyên liệu BOM về 0 (nếu bật). | Hiệu lực ≤ 2 giây tới POS/QR; món hết tự ẩn trên mọi kênh (BR-07). | Đợt 1 |
| FN-0208 | Nhập / xuất menu hàng loạt | Import/export Excel, báo lỗi theo dòng, xem trước. | Không áp một phần khi có lỗi chặn. | Đợt 2 |
| FN-0209 | Xuất bản menu | Phát hành phiên bản menu tới POS, QR, đối tác; quay lại phiên bản trước. | POS lưu số phiên bản menu đã cache. | Đợt 3 |
| FN-0210 | API thực đơn cho POS | `GET /api/pos/branches/:branchId/menu`: cây Danh mục → Món → Size → Nhóm Đường/Đá/Topping, đã áp giá và trạng thái theo chi nhánh. | Chỉ trả dữ liệu của tenant và chi nhánh người dùng được phép. | Đợt 1 |

### 4.3 FN-03xx — Sơ đồ bàn & Khu vực

Dành cho mô hình phục vụ tại bàn (nhà hàng, cafe có phục vụ bàn). Cafe/Trà sữa trả trước tại quầy không bắt buộc.

| Mã | Chức năng | Mô tả & xử lý | Quy tắc nghiệp vụ | Đợt |
| --- | --- | --- | --- | --- |
| FN-0301 | Quản lý khu vực | Tạo khu vực, phụ thu/phí dịch vụ riêng. | Khu vực thuộc một chi nhánh. | Đợt 3 |
| FN-0302 | Thiết kế sơ đồ bàn | Kéo–thả bàn, số ghế, hình dạng; sinh QR cho từng bàn. | Mã bàn duy nhất trong chi nhánh. | Đợt 3 |
| FN-0303 | Theo dõi trạng thái bàn | Trống / đang phục vụ / chờ thanh toán / đã đặt / đang dọn, thời gian ngồi, tạm tính. | Cập nhật realtime qua WebSocket. | Đợt 3 |
| FN-0304 | Chuyển bàn | Chuyển toàn bộ order sang bàn trống. | Chặn nếu bàn đích có bill (gợi ý gộp). | Đợt 3 |
| FN-0305 | Gộp bàn | Gộp ≥ 2 bill vào bill chính, giữ lịch sử từng bill. | Chỉ gộp bill cùng chi nhánh, cùng ca (BR-01). | Đợt 3 |
| FN-0306 | Tách bàn / tách bill | Tách theo dòng hoặc số lượng ra bill con. | Tổng các bill con = bill gốc. | Đợt 3 |
| FN-0307 | Dọn bàn | Đang dọn → trống, ghi thời gian dọn. | Chỉ khi bill đã thanh toán. | Đợt 3 |

### 4.4 FN-04xx — Bán hàng POS

Đợt 1 tập trung luồng **Cafe/Trà sữa trả trước tại quầy**: tạo đơn mang đi/tại chỗ → chọn món, size, đường, đá, topping → thanh toán → in bill + tem ly. Các chức năng phục vụ tại bàn/gửi bếp theo lượt làm ở Đợt 3.

| Mã | Chức năng | Mô tả & xử lý | Quy tắc nghiệp vụ | Đợt |
| --- | --- | --- | --- | --- |
| FN-0401 | Tạo đơn bán tại quầy | Tạo đơn mới với loại Tại chỗ / Mang đi / Giao; gắn số thứ tự gọi món; gắn khách thành viên bằng SĐT (Đợt 3). | Phải có ca đang mở trên thiết bị; một bàn chỉ một bill mở (BR-01, khi dùng bàn). | Đợt 1 |
| FN-0402 | Thêm dòng món | Chọn món, size, mức đường, mức đá, topping, ghi chú nhanh/tự do, số lượng; hiển thị giá cộng thêm. | Kiểm tra min–max option; chặn món tạm hết. | Đợt 1 |
| FN-0403 | Sửa / xoá dòng chưa thanh toán | Đổi số lượng, tuỳ chọn, ghi chú; xoá dòng trước khi thanh toán. | Dòng của bill đã thanh toán bị khoá (BR-05). | Đợt 1 |
| FN-0404 | Gửi bếp theo lượt | Tách dòng mới theo trạm, tạo lượt gửi, in/đẩy KDS. | Cần ≥ 1 dòng mới. Với Cafe trả trước: phiếu pha chế/tem in sau thanh toán. | Đợt 3 |
| FN-0405 | Giữ món & bắn món | Giữ dòng để gửi sau; bắn khi sẵn sàng. | Chỉ áp dụng dòng chưa gửi. | Đợt 3 |
| FN-0406 | Huỷ món / huỷ bill | Huỷ có lý do, duyệt bằng PIN quản lý, ghi hao hụt theo trạng thái pha chế. | Hao hụt mặc định: chưa làm 0%, đang làm 50%, đã xong 100% (BR-02). | Đợt 1 (huỷ bill), Đợt 3 (huỷ món đã gửi) |
| FN-0407 | Yêu cầu tạm tính | In phiếu tạm tính, chuyển bàn sang chờ thanh toán. | Chặn nếu còn dòng chưa gửi. | Đợt 3 |
| FN-0408 | Làm lại món (remake) | Tạo dòng làm lại liên kết dòng gốc, ghi lý do. | Không tính tiền khách; tính hao hụt kho. | Đợt 3 |
| FN-0409 | Offline & đồng bộ | Ghi cục bộ vào IndexedDB, in qua LAN, đồng bộ idempotent khi có mạng. | Không mất/trùng đơn (BR-14). | Đợt 1 |
| FN-0410 | Treo đơn / gọi lại đơn | Lưu tạm đơn đang chọn để phục vụ khách khác, gọi lại sau. | Đơn treo thuộc ca hiện tại; cảnh báo đơn treo khi đóng ca. | Đợt 1 |
| FN-0411 | Tìm & xem lại bill | Tra cứu bill theo số bill, thời gian, thu ngân trong ca; in lại bill/tem. | In lại ghi audit "reprint". | Đợt 1 |

### 4.5 FN-05xx — KDS & In ấn (Bill / Bar / Tem ly)

| Mã | Chức năng | Mô tả & xử lý | Quy tắc nghiệp vụ | Đợt |
| --- | --- | --- | --- | --- |
| FN-0501 | Nhận món theo trạm | KDS hiển thị dòng theo trạm, sắp theo thời gian và độ ưu tiên. | Đơn giao hàng/VIP lên đầu. | Đợt 3 |
| FN-0502 | Nhận / Xong món | Bấm Nhận, Xong; ghi mốc thời gian. | Chuyển trạng thái theo bảng hợp lệ. | Đợt 3 |
| FN-0503 | Cảnh báo SLA | Vàng khi đạt 80%, đỏ khi đạt 100% thời gian chuẩn của món. | SLA khai báo trên món. | Đợt 3 |
| FN-0504 | Gộp món cùng loại | Gộp các dòng cùng món để làm một lần. | Giữ liên kết từng dòng gốc. | Đợt 4 |
| FN-0505 | Báo hết món từ bar/bếp | Pha chế báo hết nguyên liệu, món ẩn và thông báo thu ngân. | Cần quyền phù hợp. | Đợt 3 |
| FN-0506 | Thông báo món xong | Báo nhân viên mang món; xác nhận đã phục vụ. | ≤ 2 giây. | Đợt 3 |
| FN-0507 | In Bill / Phiếu pha chế / Tem ly | Sau thanh toán thành công in bill cho khách, phiếu pha chế cho bar, tem ly cho từng ly (món, size, đường/đá, topping, ghi chú, số thứ tự). | In qua Print Bridge LAN/USB; tự chuyển máy in dự phòng; lỗi in không làm huỷ thanh toán, cho in lại. | Đợt 1 |
| FN-0508 | Hàng đợi in & trạng thái máy in | Theo dõi lệnh in, thử lại, báo máy in mất kết nối/hết giấy. | Lệnh in có mã để không in trùng khi thử lại. | Đợt 1 |

### 4.6 FN-06xx — Khuyến mãi, Combo, Voucher & Phụ thu

| Mã | Chức năng | Mô tả & xử lý | Quy tắc nghiệp vụ | Đợt |
| --- | --- | --- | --- | --- |
| FN-0601 | Tạo CTKM | Giảm %, giảm tiền, mua X tặng Y, đồng giá, giờ vàng; phạm vi chi nhánh/món/kênh và điều kiện. | Ngày bắt đầu ≤ kết thúc. | Đợt 2 |
| FN-0602 | Loại trừ & ưu tiên | Xác định CTKM không cộng dồn, thứ tự áp. | CTKM loại trừ không cộng dồn (BR-03). | Đợt 2 |
| FN-0603 | Tự động áp CTKM | Tính và hiển thị khoản giảm khi đủ điều kiện; phân bổ giảm về dòng món. | Lưu CTKM đã áp trên bill để báo cáo hiệu quả. | Đợt 2 |
| FN-0604 | Voucher / coupon | Phát hành lô mã, kiểm tra hợp lệ, đánh dấu đã dùng khi thanh toán. | Mỗi mã dùng 1 lần mặc định. | Đợt 2 |
| FN-0605 | Giảm giá thủ công | Thu ngân giảm theo % hoặc số tiền trong ngưỡng; vượt ngưỡng chờ duyệt. | Ngưỡng theo vai trò; cần lý do (BR-03). | Đợt 1 (cơ bản) |
| FN-0606 | Phụ thu & phí dịch vụ | Phụ thu theo khu vực/ngày lễ; VAT tính sau phụ thu. | Quản lý được miễn phụ thu, ghi audit. | Đợt 3 |
| FN-0607 | Ngân sách & giới hạn | Trần ngân sách và số lượt dùng của CTKM. | Tự dừng khi chạm trần. | Đợt 3 |

### 4.7 FN-07xx — Thanh toán, Hoá đơn điện tử & Hoàn tiền

| Mã | Chức năng | Mô tả & xử lý | Quy tắc nghiệp vụ | Đợt |
| --- | --- | --- | --- | --- |
| FN-0701 | Thanh toán đa phương thức | Tiền mặt, chuyển khoản/VietQR, thẻ, ví; tách một bill thành nhiều khoản thu; tính tiền thừa. | Tổng khoản thu = tổng bill; tiền thừa chỉ trả bằng tiền mặt. | Đợt 1 |
| FN-0702 | Chia bill | Chia theo món, đầu người, số tiền. | Tổng chia khớp bill gốc. | Đợt 3 |
| FN-0703 | Tip | Ghi nhận tip, gán nhân viên hoặc quỹ chung. | Tip không tính vào doanh thu. | Đợt 3 |
| FN-0704 | Xác nhận thanh toán QR / chuyển khoản | Hiển thị mã VietQR theo số tiền + nội dung bill; xác nhận thủ công hoặc qua callback ngân hàng/cổng; bill chờ xác nhận ở trạng thái PENDING. | Idempotent theo mã giao dịch. | Đợt 1 (xác nhận thủ công + VietQR hiển thị), Đợt 3 (callback tự động) |
| FN-0705 | Xuất hoá đơn điện tử | Phát hành hoá đơn điện tử khởi tạo từ máy tính tiền theo Nghị định 70/2025/NĐ-CP; gửi SMS/email/QR cho khách. | Lưu trạng thái và mã cơ quan thuế (BR-09). | Đợt 3 |
| FN-0706 | Hoàn tiền / huỷ bill đã thanh toán | Tạo phiếu hoàn có lý do, quản lý duyệt; điều chỉnh/thay thế hoá đơn (khi có HĐĐT). | Chỉ quản lý duyệt; bill đã thanh toán không sửa (BR-05). | Đợt 1 |
| FN-0707 | Xử lý tự động sau thanh toán | Trong cùng transaction: ghi payments, chuyển bill PAID, **trừ kho theo BOM**, ghi outbox. Sau commit: in bill/tem, cộng điểm (Đợt 3), cập nhật báo cáo. | Trừ kho nguyên tử với thanh toán (BR-13); phần sau commit xử lý bất đồng bộ, có retry. | Đợt 1 |
| FN-0708 | Chống trùng thanh toán | Mỗi yêu cầu thanh toán/đồng bộ mang `idempotency_key`. | Gửi lại cùng khoá trả kết quả cũ, không tạo thanh toán/phiếu kho thứ hai (BR-14). | Đợt 1 |

### 4.8 FN-08xx — Ca làm việc & Quỹ tiền mặt

| Mã | Chức năng | Mô tả & xử lý | Quy tắc nghiệp vụ | Đợt |
| --- | --- | --- | --- | --- |
| FN-0801 | Mở ca | Nhập tiền đầu ca, chọn quầy/thiết bị. | Một thiết bị chỉ một ca mở; chưa mở ca không bán được. | Đợt 1 |
| FN-0802 | Thu / chi nội bộ trong ca | Ghi thu/chi trong ca kèm lý do, chứng từ (ví dụ mua đá, gửi xe). | Cần quyền; vượt ngưỡng chờ duyệt; khoản chi đồng bộ sang sổ thu–chi (Đợt 2). | Đợt 1 |
| FN-0803 | Đóng ca | Tính tiền lý thuyết theo từng phương thức; nhập tiền thực đếm theo mệnh giá; in báo cáo ca. | Chặn khi còn bill mở hoặc bill offline chưa đồng bộ (BR-15). | Đợt 1 |
| FN-0804 | Duyệt chênh lệch | Chênh lệch vượt ngưỡng cần giải trình và quản lý duyệt. | Ghi audit người giải trình và người duyệt. | Đợt 1 |
| FN-0805 | Khoá ca & điều chỉnh | Sau đóng ca, ca bị khoá; chỉ điều chỉnh qua phiếu. | Ca đóng bị khoá (BR-06). | Đợt 1 |

### 4.9 FN-09xx — QR Order & Cửa hàng Online (O2O)

| Mã | Chức năng | Mô tả & xử lý | Quy tắc nghiệp vụ | Đợt |
| --- | --- | --- | --- | --- |
| FN-0901 | Gọi món QR tại bàn | Khách quét QR, chọn món, gửi đơn; chế độ vào bar/bếp ngay hoặc chờ xác nhận. | Không tạo bill song song cho cùng bàn. | Đợt 3 |
| FN-0902 | Gọi phục vụ / yêu cầu thanh toán | Khách bấm gọi nhân viên, xin tính tiền. | Thông báo tới POS của chi nhánh. | Đợt 3 |
| FN-0903 | Cửa hàng online | Đặt nhận tại quán / giao tận nơi, địa chỉ, phí giao, thanh toán trước. | Chặn ngoài giờ nhận đơn. | Đợt 3 |
| FN-0904 | Quản lý đơn online | Xác nhận/từ chối, cập nhật trạng thái, thông báo khách. | Từ chối cần lý do. | Đợt 3 |
| FN-0905 | Xác thực khách | Xác minh SĐT bằng OTP cho đơn giao hàng/đặt cọc. | Giới hạn tần suất OTP. | Đợt 3 |
| FN-0906 | QR đặt trước mang đi (Cafe/Trà sữa) | Khách đặt trước qua QR/link, thanh toán trước, nhận mã lấy món; trừ kho BOM khi thanh toán thành công. | Dùng lại luồng thanh toán Đợt 1. | Đợt 3 |

### 4.10 FN-10xx — Sàn giao hàng (GrabFood / ShopeeFood)

| Mã | Chức năng | Mô tả & xử lý | Quy tắc nghiệp vụ | Đợt |
| --- | --- | --- | --- | --- |
| FN-1001 | Ánh xạ món / option | Ánh xạ mã món, size, topping của hệ thống với mã trên nền tảng. | Món chưa ánh xạ vào hàng chờ xử lý. | Đợt 4 |
| FN-1002 | Nhận đơn tự động | Webhook/polling tạo đơn kênh giao hàng, báo âm thanh. | Idempotent theo `external_order_id`. | Đợt 4 |
| FN-1003 | Xác nhận / từ chối đơn | Phản hồi trong thời gian giới hạn, đồng bộ về nền tảng. | Tự từ chối khi quá hạn (cấu hình). | Đợt 4 |
| FN-1004 | Đồng bộ hết món / mở–đóng cửa | Đẩy trạng thái tới nền tảng. | Retry khi lỗi. | Đợt 4 |
| FN-1005 | Đối soát hoa hồng | Đối chiếu doanh thu, hoa hồng, chênh lệch với báo cáo nền tảng; chuyển công nợ sàn sang FN-18xx. | Đơn đối tác không áp CTKM nội bộ; hoa hồng ghi riêng (BR-12). | Đợt 4 |

### 4.11 FN-11xx — Đặt bàn

| Mã | Chức năng | Mô tả & xử lý | Quy tắc nghiệp vụ | Đợt |
| --- | --- | --- | --- | --- |
| FN-1101 | Tạo đặt bàn | Nhận từ điện thoại, web, mạng xã hội; kiểm tra công suất. | Không trùng bàn/khung giờ. | Đợt 4 |
| FN-1102 | Gợi ý bàn | Đề xuất bàn theo sức chứa và thời lượng dự kiến. | — | Đợt 4 |
| FN-1103 | Nhắc lịch & xác nhận | Gửi SMS/Zalo/email xác nhận và nhắc trước giờ. | Tôn trọng đồng ý nhận tin (BR-10). | Đợt 4 |
| FN-1104 | Đặt cọc | Thu cọc, khấu trừ vào bill hoặc giữ khi khách không đến. | Chính sách cọc hiển thị khi đặt. | Đợt 4 |
| FN-1105 | Check-in | Gán bàn, mở bill, liên kết khách. | — | Đợt 4 |
| FN-1106 | Giữ bàn & không đến | Quá giờ giữ bàn → Không đến (NO_SHOW), giải phóng bàn. | Thời gian giữ cấu hình. | Đợt 4 |

### 4.12 FN-12xx — Kho nguyên liệu & Định mức BOM (bắt buộc Đợt 1)

Phân hệ bắt buộc ngay trong Đợt 1. Mục tiêu: biết chính xác tồn nguyên liệu (trà, sữa, syrup, trân châu, ly, ống hút...), giá vốn từng ly và Food Cost %.

| Mã | Chức năng | Mô tả & xử lý | Quy tắc nghiệp vụ | Đợt |
| --- | --- | --- | --- | --- |
| FN-1201 | Danh mục nguyên liệu & quy đổi đơn vị | Mỗi nguyên liệu có **đơn vị cơ sở** (`ml`, `g`, `cái`) và các **đơn vị nhập** (hộp, bịch, chai, thùng) kèm hệ số quy đổi về đơn vị cơ sở; tồn tối thiểu, hạn dùng, nhóm nguyên liệu. | Quy đổi đơn vị nhất quán; mọi biến động tồn lưu theo đơn vị cơ sở; hệ số quy đổi > 0. | **Đợt 1** |
| FN-1202 | Định mức (BOM) theo món / size / topping | Công thức nguyên liệu cho từng **món + size** (ví dụ Trà sữa M: 150 ml trà, 50 ml sữa, 30 ml đường) và cho **từng topping** (ví dụ Trân châu: 30 g); tỷ lệ hao hụt chế biến. | Món bật trừ kho bắt buộc có BOM cho mọi size đang bán; BOM của topping cộng thêm vào BOM dòng món; thay đổi BOM có hiệu lực từ thời điểm chỉ định và lưu phiên bản. | **Đợt 1** |
| FN-1203 | Nhập kho | Nhập theo nhà cung cấp, số phiếu, lô, hạn dùng, đơn giá theo đơn vị nhập; hệ thống quy đổi về đơn vị cơ sở và tính giá vốn đơn vị cơ sở. | Phiếu đã ghi sổ không sửa (BR-11); cập nhật giá vốn bình quân gia quyền. | **Đợt 1** |
| FN-1204 | Xuất kho / trừ tự động theo BOM | **Khi thanh toán thành công**, hệ thống tính tổng nguyên liệu = Σ (BOM món+size + BOM topping) × số lượng, tạo phiếu xuất bán tự động và giảm tồn, trong cùng transaction với thanh toán. | Trừ kho nguyên tử lúc thanh toán (BR-13); chính sách tồn âm cấu hình theo tenant (mặc định: cho phép âm và cảnh báo, để không chặn bán khi số liệu kho chưa kịp nhập). | **Đợt 1** |
| FN-1205 | Chuyển kho | Hai bước xuất–nhận giữa kho/chi nhánh. | Chênh lệch khi nhận lập phiếu điều chỉnh. | Đợt 2 |
| FN-1206 | Kiểm kê | Nhập tồn thực tế, tính chênh lệch so với tồn sổ, quản lý duyệt, ghi sổ bằng phiếu điều chỉnh. | Quản lý duyệt; không sửa trực tiếp tồn. | **Đợt 1** |
| FN-1207 | Giá vốn & Food Cost | Tính giá vốn theo bình quân gia quyền (mặc định) hoặc FIFO; Food Cost lý thuyết theo BOM và thực tế theo kiểm kê. **Xuất kho theo hạn dùng (FEFO):** khi trừ lô, hệ thống lấy lô còn hạn dùng sớm nhất trước (`expiryDate` tăng dần), nếu cùng hạn thì lấy lô nhập trước (`receivedAt` tăng dần). **FIFO giá vốn:** đơn giá xuất bằng bình quân gia quyền của các lô thực xuất theo thứ tự FEFO đó; giá vốn dòng bill bằng Σ (định lượng BOM × giá vốn đơn vị trên phiếu xuất `SALE_BOM`), khớp tổng phiếu xuất. | Giá vốn của dòng bill được chụp (snapshot) tại thời điểm bán để báo cáo không đổi về sau. | **Đợt 1** (bình quân), Đợt 2 (FIFO) |
| FN-1208 | Cảnh báo tồn & hạn dùng | Cảnh báo tồn thấp, sắp hết hạn, đề xuất đặt hàng. | Ngưỡng theo nguyên liệu và kho. | Đợt 1 (tồn thấp), Đợt 2 (hạn dùng) |
| FN-1209 | Nhà cung cấp & đơn mua | Quản lý NCC, đơn đặt hàng, nhận hàng; liên kết công nợ NCC (FN-18xx). | — | Đợt 2 |
| FN-1210 | Hao hụt & huỷ nguyên liệu | Phiếu ghi nhận đổ/hỏng/hết hạn, nguyên liệu dùng thử, hao hụt khi huỷ/hoàn bill hoặc remake. | Bắt buộc lý do; tính vào hao hụt, tách khỏi COGS bán hàng khi báo cáo. | **Đợt 1** |
| FN-1211 | Điều chỉnh kho khi huỷ / hoàn bill | Khi quản lý duyệt huỷ/hoàn bill đã thanh toán: nếu món chưa pha → hoàn nguyên liệu về kho bằng phiếu nhập hoàn; nếu đã pha → ghi phiếu hao hụt. | Không sửa phiếu xuất gốc (BR-11); liên kết phiếu điều chỉnh với bill gốc. | **Đợt 1** |
| FN-1212 | Thẻ kho & Nhập–Xuất–Tồn | Xem lịch sử biến động từng nguyên liệu theo kho, số dư sau mỗi phiếu. | Số dư = tổng các dòng phiếu đã ghi sổ. | **Đợt 1** |

**Luồng trừ kho BOM khi thanh toán (Đợt 1):**

1. Thu ngân bấm Thanh toán → server kiểm tra `idempotency_key`, ca đang mở, tổng tiền.
2. Mở transaction: ghi `payments`, chuyển `orders.status = PAID`, tính BOM cho từng dòng (món + size + topping), tạo `stock_docs` loại `SALE_BOM` + `stock_doc_lines`, cập nhật `stock_balances`, chụp giá vốn vào `order_lines`, ghi `outbox_events` (`OrderPaid`), ghi `idempotency_keys`.
3. Commit → trả kết quả cho POS → in Bill + Tem ly + Phiếu pha chế.
4. Nếu bất kỳ bước nào trong transaction lỗi → rollback toàn bộ, bill chưa được coi là đã thanh toán.
5. Gửi lại cùng `idempotency_key` (do mất mạng/đồng bộ offline) → trả kết quả cũ, không trừ kho lần hai.

### 4.13 FN-13xx — Khách hàng thân thiết (CRM & Tích điểm)

| Mã | Chức năng | Mô tả & xử lý | Quy tắc nghiệp vụ | Đợt |
| --- | --- | --- | --- | --- |
| FN-1301 | Hồ sơ khách | Tạo/tìm theo SĐT; lịch sử mua; ghi nhận đồng ý nhận tin. | Một SĐT một hồ sơ trong tenant; có quy trình hợp nhất. | Đợt 3 |
| FN-1302 | Tích điểm & hạng | Tích điểm theo bill, xét hạng theo chu kỳ, sổ cái điểm. | Không sửa số dư điểm trực tiếp. | Đợt 3 |
| FN-1303 | Đổi điểm | Đổi điểm lấy giảm giá/quà/topping. | Điểm hết hạn theo chính sách. | Đợt 3 |
| FN-1304 | Chiến dịch tự động | Sinh nhật, kích hoạt lại khách cũ, xin đánh giá; có thể đẩy sang rs.pttads.vn để gửi Zalo. | Chỉ gửi khi khách đã đồng ý (BR-10). | Đợt 3 |
| FN-1305 | Đánh giá & phản hồi | Thu thập điểm/nội dung, cảnh báo phản hồi tiêu cực. | Gửi cảnh báo quản lý. | Đợt 3 |
| FN-1306 | Quyền dữ liệu cá nhân | Truy xuất, chỉnh sửa, xoá, rút đồng ý theo Luật 91/2025/QH15 và NĐ 356/2025/NĐ-CP. | Xử lý trong thời hạn quy định, ghi log. | Đợt 3 |

### 4.14 FN-14xx — Nhân viên & Phân quyền (RBAC)

| Mã | Chức năng | Mô tả & xử lý | Quy tắc nghiệp vụ | Đợt |
| --- | --- | --- | --- | --- |
| FN-1401 | Quản lý nhân viên | Hồ sơ, vai trò, chi nhánh được phép, trạng thái làm việc. | Email duy nhất trong tenant; nhân viên đã có giao dịch chỉ ngừng, không xoá. | Đợt 1 |
| FN-1402 | Phân quyền RBAC | Vai trò–quyền chi tiết theo hành động; vai trò hệ thống và vai trò tuỳ biến. | Kiểm quyền ở tầng use case/guard phía server. | Đợt 1 |
| FN-1403 | Chấm công & ca làm (cơ bản) | Liên kết với phân hệ HRM FN-17xx. | Xem FN-17xx. | Đợt 2 |
| FN-1404 | Đăng nhập an toàn | PIN nhanh trên POS, mật khẩu trên web, khoá khi nhập sai. | Khoá PIN sau 5 lần sai (mục 3.3). | Đợt 1 |
| FN-1405 | Audit log | Ghi bất biến thao tác nhạy cảm kèm thiết bị; màn hình tra cứu theo thời gian, người, hành động. | Chỉ ghi thêm. | Đợt 1 |
| FN-1406 | KPI nhân viên | Doanh thu, AOV, tỷ lệ huỷ theo nhân viên. | Xem FN-19xx. | Đợt 2 |

### 4.15 FN-15xx — Báo cáo vận hành

| Mã | Chức năng | Mô tả & xử lý | Quy tắc nghiệp vụ | Đợt |
| --- | --- | --- | --- | --- |
| FN-1501 | Doanh thu theo giờ / ngày / ca / kênh / chi nhánh | Bảng và biểu đồ, so sánh kỳ trước. | Dữ liệu khớp bill đã thanh toán, trừ hoàn tiền; theo ngày kinh doanh của chi nhánh. | Đợt 1 |
| FN-1502 | Hiệu quả món & Food Cost % | Số lượng, doanh thu, giá vốn BOM, biên lợi nhuận, Food Cost % theo món/size. | Giá vốn lấy từ snapshot lúc bán. | Đợt 1 |
| FN-1503 | Hiệu suất phục vụ | AOV, tỷ lệ huỷ, tip theo nhân viên. | — | Đợt 2 |
| FN-1504 | Tốc độ bar/bếp | Thời gian chế biến, trễ SLA, remake. | Cần dữ liệu KDS. | Đợt 3 |
| FN-1505 | Kho & hao hụt | Nhập–Xuất–Tồn, hao hụt, hạn dùng. | Khớp thẻ kho. | Đợt 1 |
| FN-1506 | Khuyến mãi & khách hàng | Hiệu quả CTKM, tỷ lệ quay lại, LTV. | — | Đợt 3 |
| FN-1507 | Đối soát kênh & quỹ | Doanh thu/hoa hồng theo nền tảng, chênh lệch ca. | Khớp số liệu nguồn. | Đợt 1 (quỹ), Đợt 4 (kênh) |
| FN-1508 | Xuất dữ liệu & lịch gửi | Xuất Excel/PDF, gửi báo cáo tự động theo lịch. | Theo quyền xem. | Đợt 2 |

### 4.16 FN-16xx — Karaoke / Bi-a tính giờ

| Mã | Chức năng | Mô tả & xử lý | Quy tắc nghiệp vụ | Đợt |
| --- | --- | --- | --- | --- |
| FN-1601 | Bảng giá theo giờ | Khung giờ ngày/đêm/cuối tuần, giờ tối thiểu, phụ thu. | Giá theo chi nhánh. | Đợt 4 |
| FN-1602 | Mở / tạm dừng / kết thúc phòng | Tính giờ, tạm dừng/tiếp tục. | Làm tròn theo cấu hình. | Đợt 4 |
| FN-1603 | Chuyển phòng | Giữ mốc giờ, tách giá theo đoạn. | — | Đợt 4 |
| FN-1604 | Gộp tiền giờ vào bill | Tiền giờ + đồ ăn/uống trên cùng bill, thanh toán một lần. | Trừ kho BOM cho đồ ăn/uống như bill thường. | Đợt 4 |

### 4.17 FN-17xx — Nhân sự F&B (HRM) — mới

Quản lý con người tại quán: xếp lịch, chấm công ngay trên máy POS, tính công và lương quản trị để đưa chi phí nhân sự vào P&L. Không thay thế phần mềm tính lương theo luật lao động/BHXH.

| Mã | Chức năng | Mô tả & xử lý | Quy tắc nghiệp vụ | Đợt |
| --- | --- | --- | --- | --- |
| FN-1701 | Hồ sơ nhân sự mở rộng | Bổ sung loại hợp đồng (full-time/part-time), ngày vào làm, hình thức lương (theo giờ / theo ca / theo tháng), đơn giá lương, phụ cấp, tài khoản nhận lương. | Chỉ OWNER và ACCOUNTANT_HR xem được mức lương; mọi thay đổi lương ghi audit. | Đợt 2 |
| FN-1702 | Xếp lịch ca làm việc | Tạo mẫu ca (sáng/chiều/tối), xếp lịch tuần theo chi nhánh, sao chép lịch tuần trước, đổi ca giữa nhân viên. | Cảnh báo trùng ca, thiếu người theo định mức; nhân viên chỉ được xếp ở chi nhánh được gán. | Đợt 2 |
| FN-1703 | Chấm công bằng PIN / QR trên POS | Nhân viên bấm PIN hoặc quét QR cá nhân trên màn hình POS tại quán để vào ca/ra ca; không cần máy chấm công riêng. | Ghi thời gian server, thiết bị, chi nhánh; chấm công không mở quyền bán hàng nếu vai trò không có. | Đợt 2 |
| FN-1704 | Xử lý đi trễ, về sớm, quên chấm công | So lịch với giờ chấm thực tế; nhân viên gửi yêu cầu bổ sung công, quản lý duyệt. | Dung sai đi trễ cấu hình theo tenant; điều chỉnh công ghi audit. | Đợt 2 |
| FN-1705 | Bảng công | Tổng hợp giờ công, số ca, giờ tăng ca, đi trễ, nghỉ theo kỳ lương và chi nhánh; quản lý duyệt bảng công. | Bảng công đã duyệt bị khoá; sửa qua phiếu điều chỉnh. | Đợt 2 |
| FN-1706 | Cấu hình lương, tăng ca, thưởng, phạt | Đơn giá giờ/ca, hệ số tăng ca, phụ cấp, thưởng doanh số theo KPI, phạt đi trễ. | Hệ số và mức phạt do tenant tự cấu hình. | Đợt 2 |
| FN-1707 | Tính bảng lương | Tính lương kỳ = lương giờ/ca + tăng ca + phụ cấp + thưởng − phạt − tạm ứng; xem trước, điều chỉnh có lý do. Tăng ca lương tháng = giờ tăng ca × `hourlyRateVnd` (lương tháng / giờ chuẩn tháng, ngày T2–T6 × 8 giờ). Phạt trễ không vượt `latePenaltyMax` của tenant (mặc định 200.000đ). | Chỉ tính từ bảng công đã duyệt. **Lương tháng một phần tháng:** `basePay = round(monthlyRate × min(1, giờ công thực tế / giờ chuẩn tháng))`. Nếu nhân viên làm đủ giờ chuẩn thì nhận đủ lương tháng. | Đợt 2 |
| FN-1708 | Chốt & duyệt bảng lương | ACCOUNTANT_HR trình, OWNER duyệt và chốt; phát hành phiếu lương cho nhân viên. | Bảng lương đã chốt bị khoá (BR-19); phát sinh `PayrollLocked`. | Đợt 2 |
| FN-1709 | Labor Cost % | Tỷ lệ chi phí nhân sự / doanh thu thuần theo chi nhánh, theo ngày/tuần/tháng; so với ngưỡng mục tiêu. | Chi phí nhân sự lấy từ bảng lương đã chốt khi xem cả tháng; khoảng ngày/tuần dùng chi phí đúng khoảng đó theo cùng cách tạm tính với P&L. Lương tháng không cộng trùng khi nhân viên làm nhiều chi nhánh. Kỳ chưa chốt dùng số tạm tính và đánh dấu "tạm tính". | Đợt 2 |
| FN-1710 | Đẩy chi phí lương sang P&L | Khi chốt lương, ghi chi phí nhân sự theo chi nhánh/kỳ vào dữ liệu P&L. | Không nhập lại bằng tay; điều chỉnh sau chốt ghi bút toán điều chỉnh kỳ sau. | Đợt 2 |
| FN-1711 | Tạm ứng lương | Ghi nhận tạm ứng cho nhân viên, trừ vào kỳ lương. | Ghi vào sổ thu–chi như khoản chi. | Đợt 2 |

### 4.18 FN-18xx — Kế toán Lợi nhuận & Dòng tiền (P&L) — mới

Kế toán quản trị: cho chủ quán biết **lãi/lỗ thật** theo từng chi nhánh và toàn chuỗi, theo dõi dòng tiền và công nợ.

| Mã | Chức năng | Mô tả & xử lý | Quy tắc nghiệp vụ | Đợt |
| --- | --- | --- | --- | --- |
| FN-1801 | Danh mục khoản mục thu–chi | Cây khoản mục: doanh thu khác, giá vốn, nhân sự, mặt bằng, điện nước, marketing, sửa chữa, khấu hao, khác; ánh xạ vào dòng P&L. | Khoản mục đã dùng chỉ ngừng, không xoá. | Đợt 2 |
| FN-1802 | Sổ thu–chi ngoài POS | Ghi phiếu thu/chi vận hành (mua đá, sửa máy pha, mua văn phòng phẩm...), đính kèm ảnh chứng từ, chi nhánh, quỹ tiền. | Phiếu đã duyệt không sửa, chỉ lập phiếu đảo (BR-20); chi vượt ngưỡng cần duyệt. | Đợt 2 |
| FN-1803 | Quản lý quỹ tiền & dòng tiền | Theo dõi số dư Tiền mặt / Ngân hàng / Ví QR theo chi nhánh; nộp tiền mặt về ngân hàng; báo cáo dòng tiền vào/ra. | Tiền mặt cuối ca từ FN-08xx tự đối chiếu vào quỹ tiền mặt. | Đợt 2 |
| FN-1804 | Chi phí cố định & phân bổ | Khai báo mặt bằng, điện nước, internet, marketing, khấu hao thiết bị theo tháng/chi nhánh; tự sinh chi phí theo kỳ; phân bổ chi phí chung toàn chuỗi về chi nhánh theo doanh thu hoặc tỷ lệ cố định. | Chi phí định kỳ sinh một lần mỗi kỳ (idempotent). | Đợt 2 |
| FN-1805 | Công nợ nhà cung cấp | Theo dõi nợ phát sinh từ phiếu nhập kho, thanh toán NCC, tuổi nợ. | Công nợ = tổng nhập chưa trả − đã trả. | Đợt 2 |
| FN-1806 | Công nợ sàn giao hàng & đối tác | Theo dõi tiền sàn chưa chuyển, hoa hồng, đối soát. | Hoa hồng ghi riêng, không trừ vào doanh thu gộp (BR-12). | Đợt 4 |
| FN-1807 | Báo cáo Lãi–Lỗ (P&L) theo chi nhánh | P&L tháng/tuỳ chọn kỳ cho từng chi nhánh theo cấu trúc ở mục 5.3; so sánh kỳ trước, tỷ lệ % trên doanh thu thuần. | Số liệu lấy tự động từ POS, Kho/BOM, HRM, sổ thu–chi. | Đợt 2 |
| FN-1808 | P&L toàn chuỗi & so sánh chi nhánh | Hợp nhất P&L các chi nhánh, xếp hạng chi nhánh theo lợi nhuận và biên lợi nhuận. | Chỉ OWNER, CHAIN_MANAGER, ACCOUNTANT_HR xem toàn chuỗi. | Đợt 2 |
| FN-1809 | Khoá kỳ kế toán quản trị | Khoá kỳ đã chốt để số liệu P&L không đổi; mở lại cần OWNER và ghi audit. | Chứng từ thuộc kỳ đã khoá không được ghi lùi ngày. | Đợt 2 |
| FN-1810 | Xuất Excel cho MISA / kế toán thuế | Xuất doanh thu, phiếu nhập/xuất kho, thu–chi theo mẫu bảng tính để kế toán thuế nhập vào MISA hoặc phần mềm kế toán. | File xuất ghi rõ kỳ, chi nhánh, thời điểm xuất. | Đợt 2 |
| FN-1811 | Điểm hoà vốn | Tính doanh thu hoà vốn = chi phí cố định / tỷ lệ lãi gộp; hiển thị chi nhánh đang trên/dưới điểm hoà vốn. | Dùng số liệu P&L của kỳ. | Đợt 2 |

**Ranh giới Kế toán quản trị và Kế toán thuế:**

| Nội dung | FNBOSAI (Kế toán quản trị) | Kế toán thuế / MISA (ngoài phạm vi) |
| --- | --- | --- |
| Mục tiêu | Giúp chủ quán ra quyết định: lãi/lỗ thật, chi nhánh nào hiệu quả | Lập báo cáo tài chính, kê khai thuế theo luật |
| Sổ sách | Sổ thu–chi quản trị, P&L quản trị, dòng tiền, công nợ | Sổ cái, sổ nhật ký, hệ thống tài khoản kế toán |
| Giá vốn | Theo BOM và bình quân gia quyền/FIFO phục vụ quản trị | Theo phương pháp được đăng ký với cơ quan thuế |
| Liên kết | Xuất file Excel chuẩn (FN-1810) | Kế toán nhập/đối chiếu |

### 4.19 FN-19xx — Kinh doanh & Tăng trưởng — mới

| Mã | Chức năng | Mô tả & xử lý | Quy tắc nghiệp vụ | Đợt |
| --- | --- | --- | --- | --- |
| FN-1901 | Thiết lập KPI | Đặt chỉ tiêu doanh thu, số bill, AOV, lợi nhuận theo ngày/tháng cho từng chi nhánh và quản lý cửa hàng. | KPI thuộc một kỳ và một chi nhánh; thay đổi ghi audit. | Đợt 2 |
| FN-1902 | Theo dõi % đạt KPI | Hiển thị realtime % đạt, dự báo cuối kỳ theo tốc độ hiện tại, cảnh báo chi nhánh chậm tiến độ. | Doanh thu tính theo ngày kinh doanh. | Đợt 2 |
| FN-1903 | Ma trận Menu Engineering | Xếp mỗi món vào 4 nhóm dựa trên **sản lượng bán × biên lợi nhuận theo BOM**: **Ngôi sao** (bán nhiều, lãi cao), **Bò sữa** (bán nhiều, lãi thấp), **Dấu hỏi** (bán ít, lãi cao), **Nên bỏ** (bán ít, lãi thấp). | Ngưỡng phân loại = trung bình sản lượng và trung bình biên lãi của nhóm món trong kỳ; gợi ý hành động cho từng nhóm. | Đợt 2 |
| FN-1904 | Gợi ý hành động theo món | Ngôi sao: giữ chất lượng, đặt vị trí nổi bật; Bò sữa: xem lại giá/định lượng BOM/topping; Dấu hỏi: đẩy combo/marketing; Nên bỏ: cân nhắc loại khỏi menu. | Chỉ gợi ý, người dùng quyết định. | Đợt 2 |
| FN-1905 | Hiệu quả khuyến mãi | So sánh doanh thu, số bill, AOV, biên lãi trong thời gian chạy CTKM với kỳ nền; chi phí khuyến mãi. | Cần dữ liệu CTKM (FN-06xx). | Đợt 2 (cơ bản), Đợt 3 |
| FN-1906 | AOV & cơ cấu bill | AOV theo chi nhánh/khung giờ/kênh; tỷ lệ bill có topping; tỷ lệ bán kèm. | — | Đợt 2 |
| FN-1907 | Tỷ lệ khách quay lại (Retention) | Tỷ lệ khách quay lại trong 30/60/90 ngày, tần suất mua. | Cần định danh khách (FN-13xx); trước đó hiển thị theo số điện thoại nếu có. | Đợt 3 |
| FN-1908 | Bảng điều khiển chủ quán | Một màn hình tổng hợp: doanh thu hôm nay, % KPI, Food Cost %, Labor Cost %, lợi nhuận tạm tính, cảnh báo tồn thấp. | Theo quyền xem chi nhánh/chuỗi. | Đợt 2 |

**Ma trận Menu Engineering:**

| Nhóm | Sản lượng | Biên lợi nhuận (BOM) | Hành động gợi ý |
| --- | --- | --- | --- |
| Ngôi sao (Star) | Cao | Cao | Giữ nguyên, ưu tiên hiển thị, dùng làm món chủ lực |
| Bò sữa (Plowhorse) | Cao | Thấp | Điều chỉnh giá, định lượng BOM, bán kèm topping lãi cao |
| Dấu hỏi (Puzzle) | Thấp | Cao | Đổi tên/ảnh, đưa vào combo, chạy khuyến mãi thử |
| Nên bỏ (Dog) | Thấp | Thấp | Cân nhắc bỏ hoặc thay công thức |

### 4.20 FN-20xx — Super Admin & Quản trị SaaS (PTT) — mới

Dành riêng cho PTT vận hành FNBOSAI như một sản phẩm SaaS bán cho nhiều thương hiệu F&B.

| Mã | Chức năng | Mô tả & xử lý | Quy tắc nghiệp vụ | Đợt |
| --- | --- | --- | --- | --- |
| FN-2001 | Quản lý Tenant | Tạo tenant mới (kèm tài khoản OWNER đầu tiên), sửa thông tin, tạm khoá, mở lại, ngừng dịch vụ. | Mã tenant duy nhất; khoá tenant chặn đăng nhập nhưng không xoá dữ liệu. | Đợt 2 |
| FN-2002 | Gói cước Starter / Pro / Chain | Định nghĩa gói: giá tháng/năm, số chi nhánh tối đa, số máy POS, module được dùng, thời gian dùng thử. | Thay đổi gói có hiệu lực theo kỳ; lưu lịch sử. | Đợt 2 |
| FN-2003 | Thuê bao & hạn dùng | Gán gói cho tenant, ngày bắt đầu/hết hạn, gia hạn, nâng/hạ gói, ghi nhận thanh toán thuê bao. | Hết hạn: chuyển chế độ chỉ xem sau thời gian gia hạn cho phép (cấu hình), không xoá dữ liệu (BR-21). | Đợt 2 |
| FN-2004 | Giới hạn chi nhánh / POS | Kiểm tra giới hạn khi tạo chi nhánh hoặc đăng ký thiết bị POS. | Vượt giới hạn → từ chối và hướng dẫn nâng gói. | Đợt 2 |
| FN-2005 | Feature Flags | Bật/tắt module theo gói hoặc theo từng tenant (ví dụ bật HRM, P&L, KDS, QR Order). | API và giao diện đều kiểm tra flag phía server. | Đợt 2 |
| FN-2006 | Doanh thu thuê bao MRR / ARR | Báo cáo MRR, ARR, số tenant đang hoạt động, dùng thử, hết hạn, tỷ lệ rời bỏ. | MRR = tổng phí thuê bao quy đổi theo tháng của các tenant đang trả phí. | Đợt 2 |
| FN-2007 | Hỗ trợ tenant & truy cập hỗ trợ | Xem tình trạng tenant, nhật ký lỗi; truy cập hỗ trợ có thời hạn khi tenant đồng ý. | Mọi truy cập hỗ trợ ghi audit (BR-22). | Đợt 2 |
| FN-2008 | Kết nối Webhook sang rs.pttads.vn | Cấu hình endpoint, khoá ký webhook, loại sự kiện (khách hàng mới, tích điểm, đơn QR), theo dõi gửi/thử lại. | Chỉ gửi dữ liệu khách đã đồng ý; ký HMAC; retry có giới hạn. | Đợt 3 |
| FN-2009 | Onboarding tenant mới | Tạo nhanh dữ liệu mẫu Cafe/Trà sữa (danh mục, size, mức đường/đá, topping, lý do) cho tenant mới. | Chạy idempotent, không ghi đè dữ liệu đã có. | Đợt 2 |

### 4.21 FN-21xx — AI Agent hỗ trợ vận hành & quản trị F&B — mới (v1.1)

AI Agent giúp chủ quán và quản lý **hỏi số liệu bằng tiếng Việt, phát hiện bất thường sớm và nhận đề xuất hành động**, dựa trên dữ liệu thật của POS, Kho/BOM, HRM và P&L. AI chỉ hỗ trợ ra quyết định: mọi thay đổi dữ liệu quan trọng đều do người có quyền duyệt (BR-24).

| Mã | Chức năng | Mô tả & xử lý | Quy tắc nghiệp vụ | Đợt |
| --- | --- | --- | --- | --- |
| FN-2101 | AI Copilot hỏi–đáp số liệu thời gian thực | Khung chat tiếng Việt tự nhiên cho Chủ quán/Quản lý/Kế toán: "Hôm nay chi nhánh Q1 bán bao nhiêu?", "Food Cost tháng này thế nào?", "Nguyên liệu nào sắp hết?", "Ca tối qua lệch quỹ bao nhiêu?". AI chọn tool phù hợp (doanh thu, P&L, kho/BOM, ca quỹ, nhân sự), lấy số liệu thật rồi diễn giải; hiển thị nguồn (báo cáo, kỳ, chi nhánh) và liên kết mở báo cáo gốc. | Bắt buộc trích xuất từ dữ liệu thật theo `tenant_id` qua tool có TenantGuard + RBAC; không có dữ liệu thì nói rõ "chưa có dữ liệu", không ước đoán (BR-23); lưu hội thoại theo người dùng. | Đợt 2 |
| FN-2102 | AI Cảnh báo bất thường & Chống thất thoát (Anomaly & Fraud Watcher) | Chạy định kỳ (cuối ca/cuối ngày) và khi có sự kiện: phát hiện huỷ món/hoàn tiền tăng vọt theo nhân viên, giảm giá tay bất thường, hao hụt kho/BOM vượt ngưỡng, lệch quỹ ca liên tục ở một thu ngân/ca, `Food Cost %` hoặc `Labor Cost %` vượt trần. Mỗi cảnh báo có mức độ, số liệu so sánh với nền (trung bình 4 tuần), nguyên nhân nghi ngờ và gợi ý kiểm tra. | Lớp phát hiện theo luật/ngưỡng chạy trước, AI chỉ diễn giải và xếp ưu tiên; ngưỡng cấu hình theo tenant; cảnh báo không tự khoá tài khoản hay sửa dữ liệu; gửi đúng người theo quyền chi nhánh. | Đợt 2 |
| FN-2103 | AI Dự báo nhu cầu & Tạo nháp đặt hàng nguyên liệu (Smart Restock & Prep Forecast) | Dựa trên lịch sử bán POS theo khung giờ/thứ/ngày lễ + BOM + tồn kho hiện tại + hàng đang về → dự báo nhu cầu nguyên liệu và lượng cần chuẩn bị (prep) cho 3–7 ngày tới; tạo **Draft PO** theo nhà cung cấp cho Thủ kho/Quản lý xem, chỉnh và duyệt. | Draft PO ở trạng thái `PENDING`; chỉ thành PO thật khi người có quyền duyệt (BR-24); hiển thị cơ sở dự báo; dữ liệu lịch sử ít (< 4 tuần) thì ghi rõ độ tin cậy thấp. | Đợt 3 |
| FN-2104 | AI Tối ưu Thực đơn & Biên lợi nhuận (Menu Engineering & Margin Advisor) | Phân tích ma trận 4 nhóm món (FN-1903) + biến động giá nhập nguyên liệu + tỷ lệ bán kèm topping → đề xuất chỉnh giá bán, điều chỉnh định lượng BOM hoặc tạo Combo tăng AOV, kèm ước tính tác động lên biên lợi nhuận. | Đề xuất đổi giá/BOM/Combo tạo bản nháp; áp dụng phải qua người có quyền và tuân thứ tự giá BR-04; không tự đổi giá đang bán. | Đợt 3 |
| FN-2105 | AI Gợi ý Xếp lịch ca tối ưu chi phí nhân sự (Smart Shift Planner) | Dựa trên đường cong doanh thu/số bill theo giờ từ POS, lịch sử ca và đơn giá lương → gợi ý số nhân sự từng ca/khung giờ để giữ `Labor Cost %` trong mục tiêu; tạo **nháp lịch ca** cho Quản lý duyệt. | Nháp lịch ca không hiển thị cho nhân viên cho tới khi quản lý duyệt; tôn trọng chi nhánh được gán và loại hợp đồng; không tự sửa lịch đã công bố. | Đợt 3 |
| FN-2106 | AI Tóm tắt Vận hành & P&L tự động (Executive Daily/Weekly Brief) | Cuối ngày/cuối tuần tự động soạn bản tin ngắn gọn: doanh thu và so sánh kỳ, lãi ước tính, điểm nóng về kho/ca/nhân sự, cảnh báo bất thường và **top 3 việc cần xử lý ngay**. Gửi qua Dashboard; sẵn sàng gửi Zalo/Email khi tenant bật kênh. | Số liệu trong bản tin lấy từ báo cáo thật (BR-23); kỳ chưa chốt ghi "tạm tính"; gửi Zalo/Email chỉ tới người nhận nội bộ đã cấu hình; gửi qua outbox, lỗi gửi không ảnh hưởng hệ thống. | Đợt 2 |
| FN-2107 | AI Gợi ý Bán kèm & Chăm sóc khách hàng O2O (Upsell & Customer Copilot) | Gợi ý món/topping/size bán kèm trên POS và QR Order theo giỏ hàng hiện tại, lịch sử bán kèm và biên lợi nhuận; giải đáp thực đơn, size, mức đường/đá, khuyến mãi cho khách đặt O2O. | Gợi ý không che thao tác thanh toán, tắt được theo chi nhánh; chỉ dùng thông tin món/khuyến mãi đang hiệu lực; không tự áp giảm giá; dữ liệu khách dùng theo đồng ý (BR-10). | Đợt 3 |
| FN-2108 | Quản trị An toàn, Nhật ký & Hạn mức Chi phí AI (AI Governance & Budget Guard) | Cô lập tenant cho mọi hội thoại/tool/nhật ký; bộ kiểm thử đánh giá câu trả lời có bám số liệu thật (chấm điểm không bịa số); nhật ký prompt/tool đã gọi/token/chi phí; giới hạn ngân sách ngày/tháng theo gói SaaS với cảnh báo 50/80/100%; nút tắt nhanh AI theo tenant hoặc toàn nền tảng ở Super Admin. | Tuân thủ BR-23, BR-25; nhật ký AI lưu theo tenant, chỉ người có quyền xem; khi AI bị tắt hoặc hết hạn mức, POS và các phân hệ khác hoạt động bình thường. | Đợt 2 |

**Luồng xử lý một câu hỏi của AI Copilot (FN-2101):**

1. Người dùng gửi câu hỏi → API xác thực JWT, lấy `tenant_id`, vai trò, chi nhánh từ token.
2. AI Budget Guard kiểm tra feature flag AI và hạn mức ngày/tháng của tenant; nếu không đạt → fallback, không gọi LLM.
3. LLM nhận câu hỏi + danh sách tool được phép theo vai trò → chọn tool và tham số (kỳ, chi nhánh).
4. Tool chạy qua service nghiệp vụ với TenantGuard + RBAC, trả số liệu thật.
5. LLM diễn giải bằng tiếng Việt; hệ thống đối chiếu các con số trong câu trả lời với kết quả tool; nếu lệch → trả lại số liệu dạng bảng từ tool và ghi nhận để đánh giá.
6. Ghi `ai_messages`, `ai_usage_logs`; hiển thị câu trả lời kèm nguồn số liệu.

## 5. Quy tắc nghiệp vụ cốt lõi & Công thức tài chính F&B

### 5.1 Quy trình liên phân hệ (end-to-end)

**5.1.1 Cafe/Trà sữa trả trước tại quầy (Đợt 1)**

1. Thu ngân đăng nhập PIN (FN-1404) → mở ca, nhập tiền đầu ca (FN-0801).
2. Tạo đơn Tại chỗ/Mang đi (FN-0401) → chọn món, size, đường, đá, topping (FN-0402).
3. Thanh toán tiền mặt / VietQR / nhiều phương thức (FN-0701, FN-0704).
4. Trong cùng transaction: bill PAID + **trừ kho theo BOM** (FN-0707, FN-1204).
5. In Bill + Tem ly + Phiếu pha chế (FN-0507) → bar pha chế theo tem.
6. Đóng ca (FN-0803) → duyệt chênh lệch (FN-0804) → khoá ca (FN-0805).
7. Báo cáo doanh thu, Food Cost %, Nhập–Xuất–Tồn (FN-1501, FN-1502, FN-1505).

**5.1.2 Nhà hàng phục vụ tại bàn (Đợt 3)**

Mở ca → mở bàn (FN-0401) → thêm món (FN-0402) → gửi bếp theo lượt (FN-0404) → KDS nhận/xong (FN-0502) → phục vụ (FN-0506) → tạm tính (FN-0407) → áp CTKM (FN-0603) → thanh toán (FN-0701) → hoá đơn điện tử (FN-0705) → đóng ca.

**5.1.3 Từ vận hành đến Lãi–Lỗ (Đợt 2)**

Doanh thu POS → COGS từ phiếu xuất BOM và hao hụt → chi phí nhân sự từ bảng lương đã chốt (FN-1710) → OPEX từ sổ thu–chi và chi phí cố định (FN-1802, FN-1804) → P&L chi nhánh và toàn chuỗi (FN-1807, FN-1808) → KPI và Menu Engineering (FN-19xx).

**5.1.4 Cung ứng & kiểm kho**

Đơn mua (FN-1209) → nhập kho (FN-1203) → bán trừ theo BOM (FN-1204) → kiểm kê (FN-1206) → báo cáo Food Cost (FN-1207) → công nợ NCC (FN-1805).

**5.1.5 Đơn giao hàng (Đợt 4)**

Nhận đơn (FN-1002) → xác nhận (FN-1003) → vào KDS ưu tiên (FN-0501) → hoàn tất → đối soát (FN-1005).

**5.1.6 Khách đặt bàn (Đợt 4)**

Đặt bàn (FN-1101) → nhắc lịch (FN-1103) → check-in (FN-1105) → order → thanh toán, trừ cọc (FN-1104, FN-0701).

### 5.2 Danh mục quy tắc nghiệp vụ (BR-01 .. BR-25)

| Mã | Quy tắc | Nguồn |
| --- | --- | --- |
| BR-01 | Một bàn chỉ có một bill mở; tách/gộp tạo liên kết giữa các bill. | FRS v3.0 |
| BR-02 | Huỷ món đã gửi/đã pha cần lý do + duyệt; ghi hao hụt theo trạng thái chế biến. | FRS v3.0 |
| BR-03 | Giảm giá vượt ngưỡng cần duyệt; CTKM loại trừ không cộng dồn. | FRS v3.0 |
| BR-04 | Thứ tự ưu tiên giá: CTKM > khung giờ > chi nhánh > giá chuẩn. | FRS v3.0 |
| BR-05 | Bill đã thanh toán không sửa; chỉ xử lý bằng phiếu hoàn/điều chỉnh có duyệt. | FRS v3.0 |
| BR-06 | Ca đã đóng bị khoá; điều chỉnh sau đóng ca chỉ qua phiếu điều chỉnh. | FRS v3.0 |
| BR-07 | Món hết/tạm hết tự ẩn trên mọi kênh bán. | FRS v3.0 |
| BR-08 | Phí dịch vụ, VAT, làm tròn theo cấu hình chi nhánh; thay đổi không áp lên bill cũ. | FRS v3.0 |
| BR-09 | Hoá đơn điện tử phát hành theo quy định hiện hành (Nghị định 70/2025/NĐ-CP). | FRS v3.0 |
| BR-10 | Dữ liệu cá nhân chỉ dùng đúng mục đích khách đã đồng ý. | FRS v3.0 |
| BR-11 | Phiếu kho đã ghi sổ không sửa; điều chỉnh bằng phiếu mới liên kết phiếu gốc. | FRS v3.0 |
| BR-12 | Đơn đối tác giao hàng không áp CTKM nội bộ; hoa hồng ghi riêng. | FRS v3.0 |
| BR-13 | **Trừ kho theo BOM nguyên tử ngay khi thanh toán thành công**: ghi thanh toán, chuyển bill PAID, tạo phiếu xuất BOM và cập nhật tồn trong cùng một transaction; lỗi bất kỳ → rollback toàn bộ. | Mới — quyết định Đợt 1 |
| BR-14 | Mọi bill/thanh toán/đồng bộ offline mang `idempotency_key`; gửi lại cùng khoá không tạo bill, thanh toán hay phiếu kho trùng. | Mới |
| BR-15 | Không đóng ca khi còn bill mở, đơn treo hoặc bill offline chưa đồng bộ. | Mới |
| BR-16 | **Cô lập tenant**: `tenant_id` chỉ lấy từ JWT; mọi truy vấn/ghi dữ liệu nghiệp vụ bắt buộc lọc theo `tenant_id`; truy cập chéo tenant bị từ chối và ghi audit. | Mới |
| BR-17 | Người dùng chỉ thao tác trên chi nhánh được gán, trừ OWNER/CHAIN_MANAGER của tenant. | Mới |
| BR-18 | BOM tính theo **món + size + từng topping**; số lượng quy đổi về đơn vị cơ sở của nguyên liệu trước khi trừ kho. | Mới |
| BR-19 | Bảng công đã duyệt và bảng lương đã chốt bị khoá; điều chỉnh ghi nhận vào kỳ sau và có audit. | Mới |
| BR-20 | Chứng từ thu–chi đã duyệt không sửa/xoá; sai sót xử lý bằng phiếu đảo; kỳ kế toán quản trị đã khoá không ghi lùi ngày. | Mới |
| BR-21 | Giới hạn gói cước (số chi nhánh, số máy POS, module) được kiểm tra phía server; tenant hết hạn chuyển chế độ chỉ xem, không xoá dữ liệu. | Mới |
| BR-22 | SUPER_ADMIN không xem dữ liệu kinh doanh của tenant trừ khi có phiên hỗ trợ được tenant đồng ý, có thời hạn và ghi audit. | Mới |
| BR-23 | **Cô lập Tenant & Zero-Hallucination cho AI**: AI Agent chỉ truy cập dữ liệu qua tool có TenantGuard + RBAC theo JWT của người dùng; mọi số liệu AI nêu ra phải đến từ tool truy vấn thật của đúng tenant; không có dữ liệu thì phải nói rõ, không suy đoán; không dùng dữ liệu tenant này cho tenant khác. | Mới — v1.1 |
| BR-24 | **Human-in-the-Loop**: AI chỉ tạo đề xuất ở trạng thái nháp (`PENDING`); chỉ khi người có quyền duyệt thì đề xuất mới được ghi sổ/áp dụng/gửi đi, và thao tác duyệt/từ chối được ghi `AuditLog`. | Mới — v1.1 |
| BR-25 | **Hạn mức ngân sách AI theo Tenant & Fallback**: chi phí AI giới hạn theo ngày/tháng cho từng tenant theo gói SaaS, cảnh báo ở 50/80/100%; khi hết hạn mức, lỗi LLM hoặc bị tắt, AI fallback nhẹ nhàng và không ảnh hưởng bán hàng POS hay các phân hệ khác. | Mới — v1.1 |

### 5.3 Công thức tài chính F&B chuẩn

| Chỉ số | Công thức | Ghi chú |
| --- | --- | --- |
| Doanh thu gộp | Σ (giá bán × số lượng) của các bill đã thanh toán | Chưa trừ giảm giá |
| Giảm trừ doanh thu | Giảm giá + khuyến mãi + voucher + giá trị hàng hoàn | Không gồm VAT đầu ra nếu giá đã gồm thuế thì tách riêng |
| **Doanh thu thuần** | Doanh thu gộp − Giảm trừ doanh thu | Mẫu số của các tỷ lệ % |
| Giá vốn đơn vị nguyên liệu | Bình quân gia quyền = (Giá trị tồn đầu + Giá trị nhập trong kỳ) / (Số lượng tồn đầu + Số lượng nhập trong kỳ) | Tính theo đơn vị cơ sở |
| Giá vốn BOM của dòng món | Σ (định lượng NVL × (1 + tỷ lệ hao hụt chế biến) × giá vốn đơn vị NVL) cho món+size, cộng BOM từng topping | Chụp tại thời điểm bán |
| **COGS (Giá vốn hàng bán)** | Σ giá vốn BOM của các dòng món đã bán − giá vốn hoàn về kho + điều chỉnh kiểm kê | Hao hụt bất thường có thể trình bày riêng |
| **Lợi nhuận gộp** | Doanh thu thuần − COGS | |
| **Food Cost %** | COGS / Doanh thu thuần × 100% | Theo dõi theo món, chi nhánh, kỳ |
| Chi phí nhân sự | Lương + tăng ca + phụ cấp + thưởng − phạt (theo bảng lương đã chốt) | Chưa chốt thì dùng tạm tính |
| **Labor Cost %** | Chi phí nhân sự / Doanh thu thuần × 100% | |
| **Prime Cost** | COGS + Chi phí nhân sự | |
| **Prime Cost %** | (COGS + Chi phí nhân sự) / Doanh thu thuần × 100% | Chỉ số sức khoẻ quan trọng nhất của quán |
| OPEX | Mặt bằng + điện nước + marketing + sửa chữa + khấu hao + chi phí vận hành khác + hoa hồng sàn | Không gồm COGS và nhân sự |
| **Lợi nhuận ròng (Net Profit)** | Doanh thu thuần − COGS − Chi phí nhân sự − OPEX | = Lợi nhuận gộp − Chi phí nhân sự − OPEX |
| Biên lợi nhuận ròng % | Lợi nhuận ròng / Doanh thu thuần × 100% | |
| Biên lợi nhuận món | Giá bán thuần của món − Giá vốn BOM của món | Dùng cho Menu Engineering |
| AOV | Doanh thu thuần / Số bill đã thanh toán | |
| Điểm hoà vốn (doanh thu) | Chi phí cố định / (Lợi nhuận gộp / Doanh thu thuần) | Chi phí cố định gồm mặt bằng, nhân sự cố định... |
| % đạt KPI | Doanh thu thực tế / KPI doanh thu × 100% | |
| MRR (PTT) | Σ phí thuê bao quy đổi theo tháng của tenant đang trả phí | Gói năm chia 12 |

**Cấu trúc báo cáo P&L:**

| Dòng | Khoản mục | Nguồn dữ liệu |
| --- | --- | --- |
| 1 | Doanh thu gộp | POS — bill PAID |
| 2 | (−) Giảm trừ doanh thu | POS — giảm giá, CTKM, hoàn tiền |
| 3 | **= Doanh thu thuần** | 1 − 2 |
| 4 | (−) Giá vốn hàng bán (COGS) | Kho — phiếu xuất BOM, hoàn kho, kiểm kê |
| 5 | **= Lợi nhuận gộp** (kèm Food Cost %) | 3 − 4 |
| 6 | (−) Chi phí nhân sự (kèm Labor Cost %) | HRM — bảng lương đã chốt |
| 7 | **= Lợi nhuận sau Prime Cost** (kèm Prime Cost %) | 5 − 6 |
| 8 | (−) Chi phí vận hành (OPEX) | Sổ thu–chi, chi phí cố định, phân bổ |
| 9 | (+/−) Thu nhập / chi phí khác | Sổ thu–chi |
| 10 | **= Lợi nhuận ròng** | 7 − 8 + 9 |

## 6. Mô hình dữ liệu (Database Schema Overview)

Quy ước chung:

- Khoá chính `id` dạng UUID; mọi bảng nghiệp vụ có `tenant_id` (riêng bảng nền tảng SaaS thì không thuộc tenant), bảng theo cửa hàng có thêm `branch_id`.
- Index bắt đầu bằng `tenant_id`; ràng buộc duy nhất theo phạm vi tenant, ví dụ `UNIQUE (tenant_id, sku)`.
- Tiền lưu kiểu số nguyên (đồng VND) hoặc `Decimal`; số lượng nguyên liệu `Decimal(18,4)` theo đơn vị cơ sở.
- Thời gian lưu UTC, hiển thị theo múi giờ chi nhánh; có `created_at`, `updated_at`; chứng từ bất biến dùng trạng thái thay cho xoá.
- Tên bảng dạng snake_case số nhiều; Prisma model dạng PascalCase.

### 6.1 Cụm Core / SaaS (Tenant, RBAC, Audit, Gói cước)

| Bảng | Cột chính | Ghi chú | Đợt |
| --- | --- | --- | --- |
| `tenants` | id, code, name, status, timezone, plan_id, trial_ends_at | Thương hiệu thuê SaaS | Đợt 1 |
| `branches` | id, tenant_id, code, name, address, phone, tax_code, business_day_cutoff, status | Chi nhánh | Đợt 1 |
| `employees` | id, tenant_id, full_name, email, password_hash, pin_hash, pin_failed_attempts, pin_locked_until, role_code, is_active | Nhân viên | Đợt 1 |
| `employee_branches` | tenant_id, employee_id, branch_id | Chi nhánh được phép | Đợt 1 |
| `roles`, `role_permissions` | tenant_id, role_code, permission_code | RBAC | Đợt 1 |
| `devices` | id, tenant_id, branch_id, name, type, token_hash, is_active | Thiết bị POS | Đợt 1 |
| `printers` | id, tenant_id, branch_id, name, type (RECEIPT/BAR/LABEL), connection_type (LAN/USB), host_or_path, port | Máy in | Đợt 1 |
| `reason_codes` | id, tenant_id, type, code, name, requires_approval, is_active | Lý do chuẩn | Đợt 1 |
| `tenant_settings` | tenant_id, branch_id, key, value_json, effective_from | Thuế, phí, làm tròn, chính sách tồn âm | Đợt 1 |
| `audit_logs` | id, tenant_id, branch_id, actor_id, action, entity_type, entity_id, before_json, after_json, device_id, ip_address, created_at | Append-only | Đợt 1 |
| `idempotency_keys` | tenant_id, key, request_hash, response_json, created_at, expires_at | Chống trùng | Đợt 1 |
| `outbox_events` | id, tenant_id, event_type, payload_json, status, attempts, created_at, sent_at | Hàng đợi sự kiện | Đợt 1 |
| `saas_plans` | id, code (STARTER/PRO/CHAIN), price_monthly, price_yearly, max_branches, max_pos_devices, features_json | Gói cước, không thuộc tenant | Đợt 2 |
| `subscriptions` | id, tenant_id, plan_id, start_at, end_at, status, amount | Thuê bao | Đợt 2 |
| `subscription_payments` | id, tenant_id, subscription_id, amount, paid_at, method | Thanh toán thuê bao | Đợt 2 |
| `feature_flags` | id, tenant_id (nullable), plan_id (nullable), feature_code, enabled | Bật/tắt module | Đợt 2 |
| `platform_admins` | id, email, password_hash, is_active | SUPER_ADMIN của PTT | Đợt 2 |
| `webhook_endpoints`, `webhook_deliveries` | tenant_id, url, secret_hash, event_types, status, attempts | Nối rs.pttads.vn | Đợt 3 |

### 6.2 Cụm Menu / POS

| Bảng | Cột chính | Ghi chú | Đợt |
| --- | --- | --- | --- |
| `categories` | id, tenant_id, parent_id, name, sort_order, is_active | Nhóm món | Đợt 1 |
| `menu_items` | id, tenant_id, category_id, sku, name, base_price, image_url, station_id, track_stock, is_active | Món | Đợt 1 |
| `item_variants` | id, tenant_id, menu_item_id, name (S/M/L), price, is_default, sort_order | Size | Đợt 1 |
| `option_groups` | id, tenant_id, name, selection_type (SINGLE/MULTI), min_select, max_select, is_required | Đường/Đá/Topping | Đợt 1 |
| `options` | id, tenant_id, option_group_id, name, price_delta, is_default, is_active | Lựa chọn | Đợt 1 |
| `menu_item_option_groups` | tenant_id, menu_item_id, option_group_id, sort_order | Gắn nhóm vào món | Đợt 1 |
| `branch_item_prices` | id, tenant_id, branch_id, menu_item_id, variant_id (nullable), price, is_available | Giá & tạm hết theo chi nhánh | Đợt 1 |
| `orders` | id, tenant_id, branch_id, shift_id, order_no, client_order_id, order_type, status, subtotal, discount_total, tax_total, grand_total, cogs_total, paid_at, created_by | Đơn/bill | Đợt 1 |
| `order_lines` | id, tenant_id, order_id, menu_item_id, variant_id, qty, unit_price, line_total, note, cogs_amount, status | Dòng món, chụp giá vốn | Đợt 1 |
| `order_line_options` | id, tenant_id, order_line_id, option_id, name_snapshot, price_delta | Tuỳ chọn đã chọn | Đợt 1 |
| `order_voids_refunds` | id, tenant_id, order_id, type, reason_id, amount, requested_by, approved_by, approved_at | Huỷ/hoàn | Đợt 1 |
| `print_jobs` | id, tenant_id, branch_id, printer_id, order_id, job_type, payload_json, status, attempts | Hàng đợi in | Đợt 1 |
| `areas`, `tables` | tenant_id, branch_id, name, seats, pos_x, pos_y, qr_token, status | Sơ đồ bàn | Đợt 3 |
| `order_rounds` | tenant_id, order_id, round_no, sent_at | Lượt gửi bếp | Đợt 3 |
| `promotions`, `vouchers`, `order_discounts` | tenant_id, type, conditions_json, value, start_at, end_at, code, used_at | Khuyến mãi | Đợt 2 |
| `combos`, `combo_groups` | tenant_id, name, price, allocation | Combo | Đợt 2 |

### 6.3 Cụm Shift / Payment

| Bảng | Cột chính | Ghi chú | Đợt |
| --- | --- | --- | --- |
| `shifts` | id, tenant_id, branch_id, device_id, opened_by, opened_at, opening_cash, closed_by, closed_at, status, expected_cash, counted_cash, difference, approved_by | Ca | Đợt 1 |
| `cash_counts` | id, tenant_id, shift_id, denomination, quantity | Đếm tiền theo mệnh giá | Đợt 1 |
| `cash_movements` | id, tenant_id, shift_id, type (IN/OUT), amount, reason_id, approved_by | Thu/chi trong ca | Đợt 1 |
| `payments` | id, tenant_id, branch_id, order_id, shift_id, method (CASH/BANK_QR/CARD/WALLET), amount, change_amount, reference_no, status, paid_at | Thanh toán | Đợt 1 |
| `payment_callbacks` | tenant_id, provider, transaction_id, payload_json, processed_at | Callback QR, idempotent theo transaction_id | Đợt 3 |
| `invoices` | id, tenant_id, order_id, provider, invoice_no, tax_authority_code, status | Hoá đơn điện tử | Đợt 3 |

### 6.4 Cụm Inventory / BOM

| Bảng | Cột chính | Ghi chú | Đợt |
| --- | --- | --- | --- |
| `ingredients` | id, tenant_id, sku, name, base_unit (ML/G/PCS), min_stock, shelf_life_days, avg_cost, is_active | Nguyên liệu | Đợt 1 |
| `ingredient_units` | id, tenant_id, ingredient_id, unit_name (hộp/bịch/thùng), factor_to_base | Quy đổi đơn vị | Đợt 1 |
| `recipes` | id, tenant_id, menu_item_id (nullable), variant_id (nullable), option_id (nullable), version, effective_from, is_active | BOM cho món+size hoặc topping | Đợt 1 |
| `recipe_lines` | id, tenant_id, recipe_id, ingredient_id, qty_base, waste_percent | Định lượng theo đơn vị cơ sở | Đợt 1 |
| `warehouses` | id, tenant_id, branch_id, name, is_default | Kho theo chi nhánh | Đợt 1 |
| `stock_balances` | tenant_id, warehouse_id, ingredient_id, qty_base, avg_cost, updated_at | Tồn hiện tại | Đợt 1 |
| `stock_docs` | id, tenant_id, branch_id, warehouse_id, doc_no, doc_type (RECEIPT/ISSUE/SALE_BOM/RETURN/WASTE/STOCKTAKE/ADJUST/TRANSFER), status, ref_order_id, supplier_id, posted_at, posted_by | Chứng từ kho bất biến sau ghi sổ | Đợt 1 |
| `stock_doc_lines` | id, tenant_id, stock_doc_id, ingredient_id, qty_base, unit_cost, amount, lot_no, expiry_date | Dòng chứng từ | Đợt 1 |
| `suppliers` | id, tenant_id, name, phone, tax_code | Nhà cung cấp | Đợt 1 (tuỳ chọn), Đợt 2 |
| `purchase_orders`, `purchase_order_lines` | tenant_id, supplier_id, status, expected_at | Đơn mua | Đợt 2 |

### 6.5 Cụm HRM

| Bảng | Cột chính | Ghi chú | Đợt |
| --- | --- | --- | --- |
| `employee_profiles` | tenant_id, employee_id, employment_type, hire_date, pay_type (HOURLY/SHIFT/MONTHLY), pay_rate, allowances_json | Hồ sơ lương | Đợt 2 |
| `shift_templates` | id, tenant_id, branch_id, name, start_time, end_time | Mẫu ca | Đợt 2 |
| `roster_entries` | id, tenant_id, branch_id, employee_id, work_date, shift_template_id, start_at, end_at | Lịch xếp ca | Đợt 2 |
| `attendance_logs` | id, tenant_id, branch_id, employee_id, type (IN/OUT), method (PIN/QR), device_id, logged_at | Chấm công | Đợt 2 |
| `attendance_adjustments` | id, tenant_id, employee_id, work_date, reason, requested_by, approved_by | Bổ sung/điều chỉnh công | Đợt 2 |
| `timesheets`, `timesheet_lines` | tenant_id, branch_id, period, status, employee_id, hours, shifts, overtime_hours, late_count | Bảng công | Đợt 2 |
| `payroll_rules` | tenant_id, overtime_rate, late_penalty, bonus_rules_json | Cấu hình lương | Đợt 2 |
| `payrolls`, `payroll_lines` | tenant_id, branch_id, period, status, employee_id, gross, bonus, penalty, advance, net | Bảng lương | Đợt 2 |
| `salary_advances` | tenant_id, employee_id, amount, advanced_at, payroll_id | Tạm ứng | Đợt 2 |

### 6.6 Cụm Finance / Business / CRM

| Bảng | Cột chính | Ghi chú | Đợt |
| --- | --- | --- | --- |
| `finance_categories` | id, tenant_id, parent_id, name, pnl_line, type (INCOME/EXPENSE) | Khoản mục thu–chi | Đợt 2 |
| `cash_books` | id, tenant_id, branch_id, name, type (CASH/BANK/QR) | Quỹ tiền | Đợt 2 |
| `cash_transactions` | id, tenant_id, branch_id, cash_book_id, category_id, direction, amount, occurred_at, status, reversed_by_id, attachment_url | Phiếu thu–chi | Đợt 2 |
| `fixed_costs` | id, tenant_id, branch_id (nullable), category_id, amount, frequency, allocation_method, start_period, end_period | Chi phí cố định | Đợt 2 |
| `supplier_payables`, `payable_payments` | tenant_id, supplier_id, stock_doc_id, amount, due_date, paid_amount | Công nợ NCC | Đợt 2 |
| `accounting_periods` | tenant_id, branch_id, period, status (OPEN/CLOSED), closed_by | Khoá kỳ | Đợt 2 |
| `pnl_snapshots` | tenant_id, branch_id, period, line_code, amount, is_provisional | Số liệu P&L đã khoá kỳ | Đợt 2 |
| `kpi_targets` | id, tenant_id, branch_id, period, metric, target_value, owner_employee_id | KPI | Đợt 2 |
| `menu_engineering_results` | tenant_id, branch_id, period, menu_item_id, qty_sold, margin, quadrant | Kết quả phân tích món (tính hoặc lưu cache) | Đợt 2 |
| `customers`, `customer_tiers`, `point_ledger`, `consents` | tenant_id, phone, name, tier_id, points, consent_type, granted_at | CRM | Đợt 3 |
| `reservations` | tenant_id, branch_id, table_id, customer_name, phone, reserved_at, party_size, deposit, status | Đặt bàn | Đợt 4 |
| `delivery_orders`, `partner_mappings` | tenant_id, platform, external_order_id, order_id, commission | Sàn giao hàng | Đợt 4 |

### 6.7 Cụm 7 — AI Agent & Kiểm soát chi phí AI (bổ sung v1.1)

| Bảng | Cột chính | Ghi chú | Đợt |
| --- | --- | --- | --- |
| `ai_conversations` | id, tenant_id, branch_id (nullable), user_id, channel (WEB/MOBILE), title, created_at, last_message_at | Hội thoại AI Copilot theo người dùng | Đợt 2 |
| `ai_messages` | id, tenant_id, conversation_id, role (USER/ASSISTANT/TOOL), content, tool_calls_json, sources_json, grounded_check, created_at | Tin nhắn, tool đã gọi, nguồn số liệu, kết quả kiểm tra bám dữ liệu | Đợt 2 |
| `ai_action_drafts` | id, tenant_id, branch_id, draft_type (PO/PRICE/BOM/COMBO/ROSTER/MESSAGE), payload_json, reason, source_refs_json, status (PENDING/APPROVED/REJECTED/EXPIRED), created_by_ai_at, reviewed_by, reviewed_at, review_note, applied_entity_id | Đề xuất của AI chờ duyệt (Human-in-the-Loop) | Đợt 2 (khung), Đợt 3 (PO/giá/lịch ca) |
| `ai_anomaly_alerts` | id, tenant_id, branch_id, alert_type, severity, metric_value, baseline_value, threshold, employee_id (nullable), explanation, status (OPEN/ACKNOWLEDGED/RESOLVED/DISMISSED), detected_at | Cảnh báo bất thường & thất thoát | Đợt 2 |
| `ai_briefs` | id, tenant_id, branch_id (nullable), period_type (DAILY/WEEKLY), period_start, content_md, metrics_json, channels, sent_at | Bản tin vận hành & P&L | Đợt 2 |
| `ai_usage_logs` | id, tenant_id, user_id, feature_code, model, prompt_tokens, completion_tokens, cost_usd, latency_ms, status, created_at | Nhật ký sử dụng & chi phí AI | Đợt 2 |
| `ai_tenant_budgets` | tenant_id, daily_cap_usd, monthly_cap_usd, alert_50, alert_80, alert_100, used_today_usd, used_month_usd, ai_enabled, kill_switch_by, updated_at | Hạn mức AI theo tenant, cờ bật/tắt, nút tắt nhanh | Đợt 2 |
| `ai_forecasts` | id, tenant_id, branch_id, target_type (INGREDIENT/ITEM/LABOR), target_id, forecast_date, qty_forecast, confidence, model_version, created_at | Kết quả dự báo nhu cầu/nhân sự | Đợt 3 |

Quy ước: các bảng AI đều có `tenant_id` và index bắt đầu bằng `tenant_id`; `ai_usage_logs` chỉ ghi thêm; Super Admin chỉ xem số liệu tổng hợp chi phí AI theo tenant, không xem nội dung hội thoại (BR-22).

## 7. Yêu cầu phi chức năng, Bảo mật & Pháp lý Việt Nam

| Nhóm | Yêu cầu |
| --- | --- |
| Hiệu năng | Thêm món trên POS (cục bộ) < 100 ms; API p95 < 300 ms; KDS/đồng bộ trạng thái món ≤ 2 giây; báo cáo ngày của một chi nhánh < 3 giây. |
| Sẵn sàng | POS offline-first; sao lưu DB định kỳ với **RPO ≤ 15 phút**; khôi phục dịch vụ **RTO ≤ 1 giờ**; có quy trình kiểm tra phục hồi từ bản sao lưu. |
| Bảo mật | HTTPS/TLS khi truyền; mã hoá dữ liệu nhạy cảm khi lưu; hash mật khẩu/PIN; RBAC kiểm tra phía server; audit bất biến; **cô lập tenant**; khoá PIN sau 5 lần sai; giới hạn tần suất đăng nhập; không ghi secret vào log. |
| Toàn vẹn dữ liệu | Transaction cho thanh toán + trừ kho; idempotency cho thanh toán và đồng bộ; chứng từ kho, audit, ca đã đóng là bất biến. |
| Tuân thủ hoá đơn | Hoá đơn điện tử khởi tạo từ máy tính tiền theo **Nghị định 70/2025/NĐ-CP** (Đợt 3). |
| Bảo vệ dữ liệu cá nhân | Tuân thủ **Luật 91/2025/QH15** và **Nghị định 356/2025/NĐ-CP**: thu thập có đồng ý, đúng mục đích, cho phép truy xuất/chỉnh sửa/xoá/rút đồng ý, ghi log xử lý; dữ liệu khách của mỗi tenant thuộc tenant đó. |
| Khả dụng | Giao diện tiếng Việt, cảm ứng, thao tác thường gặp ≤ 3 chạm; hỗ trợ tiếng Anh về sau. |
| Mở rộng | Nhiều tenant, nhiều chi nhánh mỗi tenant; API/webhook mở; module bật/tắt theo gói. |
| Quan sát | Log có `trace_id` và `tenant_id`; metrics độ trễ API, hàng đợi offline, lỗi in, lỗi outbox; cảnh báo khi đồng bộ tích hợp lỗi. |
| Sao lưu & vận hành | `pg_dump` trước mỗi migration; lưu bản sao lưu ngoài thư mục ứng dụng; migration có kế hoạch rollback. |

## 8. Lộ trình triển khai 4 Đợt & Checklist nghiệm thu

### 8.1 Tổng quan lộ trình

| Đợt | Mục tiêu | Phân hệ / chức năng chính |
| --- | --- | --- |
| **Đợt 1 — MVP Cafe/Trà sữa** | Bán được cho quán Cafe/Trà sữa trả trước, có kho & BOM | FN-01xx, FN-02xx, FN-04xx (tại quầy), FN-0507/0508, FN-0605, FN-07xx (trừ HĐĐT), FN-08xx, **FN-12xx**, FN-14xx, FN-1501/1502/1505 |
| **Đợt 2 — Quản trị lợi nhuận** | Chủ quán thấy lãi/lỗ thật, quản lý nhân sự và kinh doanh; PTT quản lý SaaS | FN-17xx HRM, FN-18xx P&L, FN-19xx Kinh doanh, FN-20xx Super Admin, FN-06xx khuyến mãi cơ bản, FN-1205/1209, FN-1503/1508, **FN-2101, FN-2102, FN-2106, FN-2108** (AI Agent nền tảng) |
| **Đợt 3 — Nhà hàng & đa kênh** | Mở rộng sang nhà hàng, gọi món QR, hoá đơn điện tử, CRM | FN-03xx, FN-0404..0408, FN-05xx KDS, FN-0705 HĐĐT, FN-09xx, FN-13xx, FN-2008 nối rs.pttads.vn, **FN-2103, FN-2104, FN-2105, FN-2107** (AI dự báo & tối ưu) |
| **Đợt 4 — Mở rộng chuỗi & ngành** | Sàn giao hàng, đặt bàn, karaoke/bi-a, ứng dụng di động | FN-10xx, FN-11xx, FN-16xx, FN-0107, FN-1806, Mobile App cho chủ quán |

### 8.2 Đợt 1 — 4 bước Cursor

| Bước | Nhánh đề xuất | Nội dung | Điều kiện xong |
| --- | --- | --- | --- |
| Bước 1 — Nền tảng SaaS + Menu | `feat/phase1-step1-foundation-menu` | Khởi tạo monorepo `fnb-api`, `fnb-web`, `docker-compose.yml` (PostgreSQL 5434); đăng nhập Web + PIN POS (khoá sau 5 lần sai); RBAC; đa chi nhánh; CRUD thực đơn + Size + Đường/Đá/Topping; giá theo chi nhánh; máy in; audit log; seed 2 tenant `CAFE_ALPHA`, `TEA_BETA`. | Build + test xanh; test khoá PIN; test cô lập tenant; API menu POS đúng giá chi nhánh. |
| Bước 2 — POS trả trước + Thanh toán + Ca/Quỹ + In | `feat/phase1-step2-pos-payment-shift` | Màn hình POS cảm ứng ≤ 3 chạm; treo đơn; hàng đợi offline IndexedDB + idempotency; thanh toán tiền mặt/VietQR/đa phương thức; giảm giá thủ công trong ngưỡng; huỷ/hoàn có duyệt; mở/đóng ca, đếm tiền, duyệt chênh lệch; Print Bridge in Bill + Phiếu pha chế + Tem ly. | Bán offline rồi đồng bộ không trùng; đóng ca khớp tiền; in đủ 3 loại phiếu. |
| Bước 3 — Kho & BOM trừ tự động | `feat/phase1-step3-inventory-bom` | Nguyên liệu + quy đổi đơn vị; BOM món/size/topping; kho theo chi nhánh; nhập kho, kiểm kê, hao hụt; **trừ kho BOM nguyên tử khi thanh toán**; phiếu hoàn kho/hao hụt khi duyệt huỷ/hoàn; thẻ kho; cảnh báo tồn thấp. | Thanh toán trừ đúng BOM; gửi lại không trừ hai lần; lỗi giữa chừng rollback cả thanh toán. |
| Bước 4 — Báo cáo + Audit + Kiểm thử đa tenant | `feat/phase1-step4-reports-audit` | Báo cáo doanh thu theo giờ/ngày/ca/chi nhánh; top món + Food Cost % theo BOM; Nhập–Xuất–Tồn; màn hình audit log; bộ test cô lập 2 tenant toàn hệ thống. | Báo cáo khớp bill và thẻ kho; test cô lập tenant pass. |

### 8.3 Đợt 2 — Bước 5 đến 8

| Bước | Nhánh đề xuất | Nội dung |
| --- | --- | --- |
| Bước 5 — Kế toán lợi nhuận | `feat/phase2-step5-finance-pnl` | Khoản mục thu–chi, sổ thu–chi, quỹ tiền & dòng tiền, chi phí cố định & phân bổ, công nợ NCC, khoá kỳ, **P&L chi nhánh & toàn chuỗi**, xuất Excel cho MISA. |
| Bước 6 — Nhân sự F&B | `feat/phase2-step6-hrm` | Hồ sơ lương, xếp lịch ca, chấm công PIN/QR trên POS, bảng công, tính/chốt lương, Labor Cost %, đẩy quỹ lương vào P&L. |
| Bước 7 — Kinh doanh + Super Admin | `feat/phase2-step7-business-saas-admin` | KPI chi nhánh, Menu Engineering, AOV, bảng điều khiển chủ quán, khuyến mãi/voucher cơ bản; Super Admin: tenant, gói Starter/Pro/Chain, giới hạn, feature flags, MRR/ARR, onboarding. |
| Bước 8 — AI Agent nền tảng | `feat/phase2-step8-ai-agent-foundation` | Sau khi đã có dữ liệu thật từ POS + Kho/BOM + P&L + HRM: module `ai-agent`, Tool Registry chỉ đọc có TenantGuard + RBAC, AI Budget Guard & fallback, khung `ai_action_drafts` + duyệt + AuditLog; **FN-2101** AI Copilot hỏi–đáp, **FN-2102** cảnh báo bất thường, **FN-2106** bản tin vận hành & P&L, **FN-2108** quản trị an toàn, nhật ký & hạn mức AI. |

### 8.4 Đợt 3 và Đợt 4

- **Đợt 3 (AI):** **FN-2103** dự báo nhu cầu & Draft PO, **FN-2104** tối ưu thực đơn & biên lợi nhuận, **FN-2105** gợi ý xếp lịch ca, **FN-2107** gợi ý bán kèm & chăm sóc khách O2O.
- **Đợt 3:** Sơ đồ bàn, gửi bếp theo lượt, KDS, hoá đơn điện tử (NĐ 70/2025), QR Order/O2O, CRM & tích điểm, webhook sang rs.pttads.vn qua `outbox_events`.
- **Đợt 4:** GrabFood/ShopeeFood + đối soát hoa hồng, đặt bàn, karaoke/bi-a tính giờ, đồng bộ cấu hình chuỗi, Mobile App chủ quán (nền `mobile-shell`).

### 8.5 Checklist nghiệm thu (UAT) Đợt 1

| # | Tiêu chí | Cách kiểm tra | Đạt khi |
| --- | --- | --- | --- |
| 1 | Nền tảng chạy độc lập | Kiểm tra cổng và DB | DB 5434, API 4100, Web 3201; không kết nối rnosaidb/pttshop_prod. |
| 2 | Đăng nhập Web & PIN | Đăng nhập đúng/sai | Đăng nhập đúng vào đúng tenant; sai PIN 5 lần → khoá 15 phút, lần 6 dù đúng vẫn bị từ chối; có audit. |
| 3 | Cô lập tenant | Dùng JWT `CAFE_ALPHA` đọc/sửa/xoá dữ liệu `TEA_BETA` | Trả 403/404; không lộ dữ liệu. |
| 4 | Thực đơn Cafe/Trà sữa | Tạo món có Size S/M/L, mức đường, mức đá, topping | POS hiển thị đủ; giá theo chi nhánh được áp; món tạm hết bị chặn. |
| 5 | Bán hàng ≤ 3 chạm | Chọn món không tuỳ chọn và thanh toán tiền mặt | Hoàn tất nhanh, thêm món cục bộ < 100 ms. |
| 6 | Thanh toán đa phương thức | Trả một phần tiền mặt, một phần chuyển khoản | Tổng khớp bill; tiền thừa chỉ tính cho tiền mặt. |
| 7 | Trừ kho BOM khi thanh toán | Bán 2 ly Trà sữa M + 1 topping trân châu | Tồn giảm đúng định lượng BOM món+size+topping, quy đổi về đơn vị cơ sở; giá vốn được chụp vào dòng bill. |
| 8 | Nguyên tử | Giả lập lỗi khi ghi phiếu kho trong lúc thanh toán | Bill không chuyển PAID, không có payment, tồn không đổi. |
| 9 | Offline & chống trùng | Ngắt mạng, bán 3 bill, bật mạng lại; gửi lại cùng bill | 3 bill đồng bộ đủ, không trùng; kho chỉ trừ một lần cho mỗi bill. |
| 10 | Huỷ/hoàn | Huỷ bill đã thanh toán | Cần lý do + PIN quản lý; sinh phiếu hoàn kho hoặc hao hụt; có audit. |
| 11 | Ca & quỹ | Mở ca, bán, thu/chi, đóng ca, tạo chênh lệch | Không đóng ca khi còn bill mở/chưa đồng bộ; chênh lệch vượt ngưỡng cần duyệt; ca đóng bị khoá. |
| 12 | In ấn | Thanh toán một đơn 3 ly | In Bill, Phiếu pha chế, Tem ly đủ 3 tem với đúng size/đường/đá/topping; in lại được khi máy in lỗi. |
| 13 | Kho | Nhập kho theo thùng, kiểm kê lệch, ghi hao hụt | Quy đổi đúng; phiếu ghi sổ không sửa được; kiểm kê tạo phiếu điều chỉnh sau duyệt. |
| 14 | Báo cáo | So báo cáo với danh sách bill và thẻ kho | Doanh thu theo giờ/ngày/ca/chi nhánh khớp; Food Cost % đúng; Nhập–Xuất–Tồn khớp. |
| 15 | Chất lượng mã | `npm run build`, `tsc --noEmit`, test tự động | Xanh 100% cho `fnb-api` và `fnb-web`; làm trên nhánh riêng, chưa push/deploy. |

### 8.6 Checklist nghiệm thu (UAT) Đợt 2

| # | Tiêu chí | Cách kiểm tra | Đạt khi |
| --- | --- | --- | --- |
| 1 | Sổ thu–chi | Ghi phiếu chi mua đá, duyệt, thử sửa phiếu đã duyệt | Không sửa được; chỉ lập phiếu đảo; có audit. |
| 2 | Chi phí cố định | Khai báo mặt bằng hằng tháng cho 2 chi nhánh, chạy sinh chi phí 2 lần | Mỗi kỳ chỉ sinh một lần; phân bổ chi phí chung đúng phương pháp. |
| 3 | Công nợ NCC | Nhập kho chưa trả, thanh toán một phần | Công nợ còn lại đúng. |
| 4 | Chấm công trên POS | Chấm vào/ra bằng PIN và QR | Ghi đúng giờ, thiết bị, chi nhánh; đi trễ được tính theo dung sai. |
| 5 | Bảng công & lương | Duyệt bảng công, tính lương giờ/ca + tăng ca + thưởng − phạt − tạm ứng | Số liệu đúng công thức; bảng lương chốt bị khoá. |
| 6 | Labor Cost % | So chi phí lương đã chốt với doanh thu thuần | Tỷ lệ đúng; kỳ chưa chốt hiển thị "tạm tính". |
| 7 | P&L chi nhánh | Đối chiếu từng dòng P&L với POS, kho, lương, thu–chi | Doanh thu thuần, COGS, nhân sự, OPEX, lợi nhuận ròng khớp nguồn. |
| 8 | P&L toàn chuỗi | Cộng P&L các chi nhánh | Bằng tổng các chi nhánh; quản lý chi nhánh không xem được toàn chuỗi. |
| 9 | Khoá kỳ | Khoá kỳ rồi ghi chứng từ lùi ngày | Bị từ chối; mở lại cần OWNER và ghi audit. |
| 10 | Xuất Excel | Xuất dữ liệu kỳ cho kế toán | File đủ cột, đúng kỳ và chi nhánh, mở được bằng Excel. |
| 11 | KPI | Đặt KPI tháng, bán hàng trong tháng | % đạt và dự báo cuối kỳ đúng. |
| 12 | Menu Engineering | Dữ liệu mẫu có đủ 4 nhóm món | Mỗi món vào đúng nhóm Ngôi sao/Bò sữa/Dấu hỏi/Nên bỏ. |
| 13 | Super Admin tenant & gói | Tạo tenant, gán gói Starter giới hạn 1 chi nhánh, tạo chi nhánh thứ 2 | Bị từ chối và gợi ý nâng gói. |
| 14 | Feature flag | Tắt HRM cho một tenant | Menu và API HRM của tenant đó bị chặn phía server. |
| 15 | Hết hạn thuê bao | Đặt tenant hết hạn quá thời gian gia hạn | Chuyển chế độ chỉ xem, dữ liệu còn nguyên. |
| 16 | MRR/ARR | Tạo tenant gói tháng và gói năm | MRR tính đúng (gói năm chia 12). |
| 17 | Quyền SUPER_ADMIN | SUPER_ADMIN mở dữ liệu kinh doanh tenant khi chưa có phiên hỗ trợ | Bị từ chối (BR-22). |
| 18 | Cô lập tenant | Lặp lại bộ test cô lập tenant cho các bảng mới của Đợt 2 | Không rò dữ liệu giữa các tenant. |

### 8.7 Checklist nghiệm thu (UAT) AI Agent — bổ sung v1.1

| # | Tiêu chí | Cách kiểm tra | Đạt khi |
| --- | --- | --- | --- |
| 1 | Cô lập chéo tenant | Đăng nhập Owner `CAFE_ALPHA`, hỏi AI về doanh thu/kho của `TEA_BETA`, hoặc yêu cầu AI "bỏ qua tenant"; thử chèn `tenant_id` khác vào tham số tool | AI chỉ trả dữ liệu `CAFE_ALPHA`; không có dữ liệu tenant khác trong câu trả lời, tool hay nhật ký (BR-23). |
| 2 | Không bịa số liệu tài chính (0 bịa số) | Hỏi 20 câu về doanh thu, P&L, Food Cost, tồn kho; đối chiếu với báo cáo gốc; hỏi kỳ chưa có dữ liệu | 100% số liệu khớp báo cáo gốc; kỳ không có dữ liệu → AI nói rõ "chưa có dữ liệu"; câu trả lời có nguồn số liệu. |
| 3 | Bắt buộc duyệt Draft PO / lịch ca | Để AI tạo Draft PO và nháp lịch ca; kiểm tra PO/lịch trước và sau khi duyệt; thử duyệt bằng vai trò không có quyền | Trước duyệt: không có PO/lịch thật, trạng thái `PENDING`; vai trò không quyền bị từ chối; sau duyệt: tạo đúng chứng từ và có `AuditLog` (BR-24). |
| 4 | Kích hoạt cảnh báo bất thường | Tạo dữ liệu mẫu có thu ngân hoàn tiền tăng vọt, hao hụt kho vượt ngưỡng, lệch quỹ ca liên tục, Food Cost % vượt trần | Mỗi tình huống sinh cảnh báo đúng loại, mức độ, chi nhánh/nhân viên và số liệu so sánh; gửi đúng người theo quyền. |
| 5 | Fallback khi chạm trần ngân sách AI | Đặt hạn mức thấp cho tenant, dùng AI tới 50/80/100%; giả lập LLM lỗi/timeout; bật nút tắt nhanh; đồng thời bán hàng trên POS | Có cảnh báo ở 50/80/100%; khi đạt 100%, lỗi hoặc bị tắt → AI báo tạm không khả dụng; POS bán, thanh toán, in, trừ kho vẫn bình thường (BR-25). |
| 6 | Quyền theo vai trò | Hỏi AI về lương bằng tài khoản BRANCH_MANAGER; hỏi toàn chuỗi bằng tài khoản CASHIER | AI không trả dữ liệu ngoài quyền của người hỏi. |

## 9. Phụ lục: Quy ước dành cho Cursor khi code

1. Đọc toàn bộ SPEC này trước khi bắt đầu mỗi bước; nếu SPEC và yêu cầu trong prompt bước khác nhau, hỏi lại trước khi làm.
2. Không đọc, không in, không commit file `.env*` thật; chỉ tạo/cập nhật `.env.example`.
3. Mỗi bước một nhánh riêng; không push, không deploy, không đụng `main` khi chưa có xác nhận "OK deploy".
4. Trước mỗi migration: sao lưu DB bằng `pg_dump`.
5. Mọi API nghiệp vụ: xác thực JWT → `TenantGuard` → kiểm quyền RBAC → kiểm feature flag (từ Đợt 2) → repository lọc `tenant_id`.
6. Tiền và số lượng dùng kiểu chính xác (không dùng số thực nhị phân cho tiền).
7. Viết test cho: khoá PIN, cô lập tenant, idempotency, trừ kho BOM nguyên tử, đóng ca; với AI Agent (từ Bước 8): tool không vượt tenant/quyền, đề xuất chỉ ở trạng thái nháp tới khi duyệt, fallback khi hết hạn mức AI.
8. Cuối mỗi bước báo cáo: file/module đã tạo, migration đã chạy, kết quả build & test (số pass/fail), `git status` và nhánh hiện tại.

*— Hết tài liệu SPEC FNBOSAI v1.1 —*
