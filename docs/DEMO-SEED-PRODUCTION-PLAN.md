# Kế hoạch seed DEMO_FNB trên production (chưa thực hiện)

## Điều kiện trước khi chạy

- Bước 2 dev **PASS** trên nhánh `feat/demo-seed` (hai lần `--reset --days=14` idempotent, `npm test` 186/186).
- Anh Tuấn xác nhận chấp nhận thay đổi chỉ tenant `DEMO_FNB`.
- Kiểm tra tài nguyên server `deploy@66.42.49.162`:
  - `free -m` — nếu `available` < 300 MB thì dừng và báo.
  - `df -h /var/backups/pttfnb` (hoặc `/var/backups/fnbosai`) — disk đang ~92%; cần đủ chỗ cho dump (ước ~500 MB–2 GB tùy DB).

## 1. Backup production (trên server, không sudo)

```bash
TS=$(date +%Y%m%d-%H%M%S)
pg_dump -h localhost -U <owner_user> -d fnbosai_prod -Fc \
  -f "/var/backups/pttfnb/fnbosai_prod-pre-demo-${TS}.dump"
```

Ghi lại đường dẫn file backup trong báo cáo.

## 2. Đếm tenant thật (PTTFNB) trước seed

```bash
# Trong subshell, không echo biến môi trường
set -a; source /var/www/pttfnb/shared/api.env; set +a
BASE="${MIGRATE_DATABASE_URL%%\?*}"
psql "$BASE" -t -A -c "
  SELECT 'orders:' || COUNT(*)::text FROM orders o
  JOIN tenants t ON t.id = o.tenant_id WHERE t.code = 'PTTFNB';"
```

Lặp lại **sau** seed; số liệu PTTFNB phải **không đổi**.

## 3. Build script trên Mac

```bash
cd apps/fnb-api
npm run seed:demo:build
# artefact: apps/fnb-api/dist/scripts/seed-demo.js
```

## 4. SSH tunnel + chạy seed từ Mac (không đổi release app, không restart service)

Mở tunnel (điều chỉnh cổng local/remote theo Postgres trên server — thường 5432):

```bash
ssh -N -L 15432:127.0.0.1:5432 deploy@66.42.49.162
```

Terminal khác:

```bash
set -a
source /var/www/pttfnb/shared/api.env   # trên server: ssh deploy@... 'set -a; source ...; env | grep MIGRATE' KHÔNG — copy URL thủ công hoặc ssh heredoc an toàn
set +a
export DATABASE_URL="<MIGRATE_DATABASE_URL với host localhost port 15432, không in ra>"
export JWT_SECRET="<từ api.env>"
export PRINT_SIMULATOR=1
export PRINT_BRIDGE_TOKEN="<từ api.env>"

node apps/fnb-api/dist/scripts/seed-demo.js --dry-run
node apps/fnb-api/dist/scripts/seed-demo.js --days=14
```

**Ước lượng thời gian (dev local, ~880 đơn):** ~3,5 phút / lần `--days=14`. Qua SSH tunnel nhân hệ số **1,5–2,5** → **~5–9 phút**. Nếu vượt **45 phút** (mạng/DB chậm), chạy `--days=7` rồi bổ sung sau.

Tuỳ chọn copy `seed-demo.js` lên release hiện tại (như bản kế hoạch cũ) nếu không muốn kéo repo trên server:

```bash
scp apps/fnb-api/dist/scripts/seed-demo.js \
  deploy@66.42.49.162:/var/www/pttfnb/releases/<RELEASE>/scripts/
```

## 5. Xác nhận sau seed

- Đếm lại PTTFNB (mục 2).
- Đăng nhập `https://fnb.pttads.vn` — tenant `DEMO_FNB`, credentials từ file backup Mac.
- Spot-check: P&L / báo cáo 14 ngày có doanh thu từng ngày; kho không âm; KDS + ca mở hôm nay.

## 6. Xóa demo (khi cần)

```bash
node .../seed-demo.js --reset --delete-only
```

## 7. Rollback

- Khôi phục DB từ `fnbosai_prod-pre-demo-<TS>.dump` nếu cần (chỉ ảnh hưởng nếu seed lỗi ngoài tenant DEMO_FNB — quy trình seed chỉ xoá/tạo `DEMO_FNB`).