# FNBOSAI — Đợt 1 / Bước 1

Nền tảng POS & quản trị chuỗi F&B Multi-Tenant SaaS. Bước này gồm nền tảng tenant, đăng nhập Web/PIN, RBAC và thực đơn Cafe/Trà sữa.

## Cổng & cơ sở dữ liệu (độc lập)

| Thành phần | Cổng |
| --- | --- |
| PostgreSQL 15 (`fnbosai_dev`) | host **5434** |
| `fnb-api` | **4100** |
| `fnb-web` | **3200** |

Không dùng cổng 5432 / 5433 của dự án khác.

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
npm run prisma:migrate --workspace=fnb-api
npm run prisma:seed --workspace=fnb-api

# 5. Chạy API + Web
npm run start:dev --workspace=fnb-api
npm run dev --workspace=fnb-web
```

- Web Admin: http://localhost:3200/login  
- POS PIN: http://localhost:3200/pos/pin  
- API health: http://localhost:4100/api/health  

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
npx tsc --noEmit -p apps/fnb-api
npx tsc --noEmit -p apps/fnb-web
npm run test --workspace=fnb-api
```
