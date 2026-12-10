# E25YMZ LogBook

เว็บ LogBook สำหรับสถานี **E25YMZ** (ชมรมวิทยุสมัครเล่น มหาวิทยาลัยศรีปทุม) รันบน **Cloudflare Workers + D1** ใช้ได้ฟรี

## ฟีเจอร์

| หน้า | URL | ใครใช้ |
|---|---|---|
| ค้นหา log สาธารณะ | `/` | คนนอกพิมพ์ callsign ของตัวเองเพื่อดูว่าอยู่ใน log หรือไม่ (เห็นเฉพาะวันที่ เวลา band mode RST ไม่แสดงชื่อหรือหมายเหตุ) |
| LogBook (ต้องล็อกอิน) | `/log` | ผู้ดูแล ใช้รหัสผ่านเดียว |

- **บันทึก QSO**: เวลา UTC อัตโนมัติ, ใส่ความถี่แล้วเลือก band ให้เอง, RST ตั้งต้นตาม mode (59 / 599 / -10), กด Enter เพื่อบันทึก, Esc เพื่อล้าง
- **ประวัติ callsign**: พิมพ์ call แล้วระบบบอกว่าเคยติดต่อกี่ครั้ง (NEW / WORKED / DUPE) และเติมชื่อ, QTH, Grid จากครั้งก่อนให้
- **Contest / Portable mode**: ตั้งชื่อ contest, STX (เลข serial ที่ส่ง) เพิ่มอัตโนมัติ, ช่อง SRX, ตัวจับเวลา session, QSO rate ต่อชั่วโมง, เตือน DUPE เฉพาะใน contest นั้น
- **Log ทั้งหมด**: ค้นหาและกรองตาม band / mode / contest / ช่วงวันที่, แก้ไขและลบ
- **Import ADIF**: จาก LoTW, QRZ, N1MM, Log4OM, WSJT-X โดยข้าม QSO ที่ซ้ำ
- **Export ADIF / CSV**: ADIF 3.1.4 (FT4 → MFSK/FT4 ตามมาตรฐาน) ส่วน CSV เปิดใน Excel ภาษาไทยไม่เพี้ยน

## โครงสร้างไฟล์

```
e25ymz-logbook/
├── wrangler.toml        ตั้งค่า Worker, D1, ไฟล์ static
├── schema.sql           ตาราง qso ใน D1
├── src/
│   ├── index.js         API ทั้งหมด (/api/*)
│   └── auth.js          ล็อกอินด้วยรหัสผ่าน + cookie ที่เซ็นด้วย HMAC
├── public/
│   ├── index.html       หน้าค้นหาสาธารณะ
│   ├── log.html         หน้า LogBook
│   ├── css/style.css
│   └── js/
│       ├── adif.js      อ่าน/เขียน ADIF + CSV (ใช้ร่วมกันทั้ง Worker และเบราว์เซอร์)
│       ├── log.js
│       └── search.js
└── test/run.mjs         ทดสอบ API กับ SQLite (npm test)
```

## Deploy อัตโนมัติด้วย GitHub Actions (แนะนำ)

ทุกครั้งที่ push ขึ้น `main` ไฟล์ `.github/workflows/deploy.yml` จะทำงานตามลำดับนี้
1. รันทดสอบ ถ้าไม่ผ่านจะไม่ deploy
2. สร้างฐานข้อมูล D1 ชื่อ `e25ymz-logbook` ถ้ายังไม่มี แล้วสร้างตาราง
3. Deploy Worker
4. ตั้งรหัสผ่าน และสร้าง `SESSION_SECRET` ให้เองในครั้งแรก

ตั้งค่าครั้งเดียวที่ GitHub → repo → **Settings → Secrets and variables → Actions → New repository secret**

| Secret | ค่า |
|---|---|
| `CLOUDFLARE_API_TOKEN` | สร้างที่ Cloudflare → My Profile → API Tokens → Create Token → template **Edit Cloudflare Workers** แล้วเพิ่มสิทธิ์ **Account → D1 → Edit** |
| `CLOUDFLARE_ACCOUNT_ID` | ดูได้ที่ Cloudflare Dashboard หน้า Workers & Pages (ด้านขวา "Account ID") |
| `ADMIN_PASSWORD` | รหัสผ่านเข้าหน้า `/log` |

จากนั้นไปที่แท็บ **Actions → Deploy to Cloudflare → Run workflow** (หรือ push อะไรก็ได้) เมื่อเสร็จ เว็บจะอยู่ที่ `https://e25ymz-logbook.<subdomain>.workers.dev`

## วิธี Deploy ด้วยมือ (ครั้งแรก)

ต้องมี Node.js 20 ขึ้นไป และบัญชี Cloudflare (ฟรี)

```bash
# 1) ติดตั้ง
npm install
npx wrangler login

# 2) สร้างฐานข้อมูล D1 แล้วคัดลอก database_id ที่ได้ไปใส่ใน wrangler.toml
npx wrangler d1 create e25ymz-logbook

# 3) สร้างตาราง
npm run db:init

# 4) ตั้งรหัสผ่านและ secret (ระบบจะถามให้พิมพ์ค่า)
npx wrangler secret put ADMIN_PASSWORD     # รหัสผ่านเข้า /log ควรยาวและเดายาก
npx wrangler secret put SESSION_SECRET     # สุ่มยาวๆ เช่นผลจาก: openssl rand -base64 32

# 5) ขึ้นเว็บ
npm run deploy
```

จะได้ URL แบบ `https://e25ymz-logbook.<ชื่อบัญชี>.workers.dev` ถ้าจะใช้โดเมนของชมรม (เช่น `log.spu-arec.org`) ให้ไปเพิ่มที่ Cloudflare Dashboard → Workers → e25ymz-logbook → Settings → Domains & Routes (โดเมนต้องอยู่ใน Cloudflare)

ถ้าจะใส่ grid ของสถานีลงไฟล์ ADIF ด้วย ให้แก้ `MY_GRIDSQUARE` ใน `wrangler.toml` แล้ว deploy ใหม่

## รันบนเครื่องตัวเอง

```bash
# สร้างไฟล์ .dev.vars (ห้าม commit ขึ้น git)
echo 'ADMIN_PASSWORD="test"'   >  .dev.vars
echo 'SESSION_SECRET="dev-secret"' >> .dev.vars

npm run db:init:local
npm run dev            # เปิด http://localhost:8787/log
```

## ทดสอบ

```bash
npm test
```

ทดสอบ API ทั้งหมด (ล็อกอิน, บันทึก/แก้/ลบ, contest serial, dupe, ค้นหาสาธารณะ, import/export ADIF ภาษาไทย) กับฐานข้อมูล SQLite จำลอง

## หมายเหตุ

- **ออกจากระบบทุกเครื่อง**: เปลี่ยนค่า `SESSION_SECRET` แล้ว deploy ใหม่
- **สำรองข้อมูล**: กด Export ADIF เป็นระยะ หรือใช้ `npx wrangler d1 export e25ymz-logbook --remote --output=backup.sql`
- **ไฟล์ ADIF ขนาดใหญ่**: เบราว์เซอร์อ่านไฟล์เองแล้วส่งครั้งละ 300 QSO จึงไม่ชนเพดาน CPU ของ Workers แพ็กเกจฟรี
- **API**: ทุกคำสั่งที่ไม่ใช่ GET ต้องมี header `X-LogBook: 1` (กัน CSRF)
