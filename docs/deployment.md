# คู่มือ Deploy Dashboard

Dashboard เป็นเว็บ static ไฟล์ที่ส่งไปยัง browser โดยตรง ดังนั้นค่าที่อยู่ใน JavaScript หรือไฟล์ build สามารถมองเห็นได้จากผู้เข้าชม ห้ามใส่ API secret, รหัสผ่าน หรือ private key ลงใน frontend

## เลือกที่เผยแพร่

- **GitHub Pages** — ใช้ workflow ที่เตรียมไว้แล้ว เหมาะกับการเผยแพร่ผ่าน repository; push ไป `main` แล้ว workflow จะ deploy อัตโนมัติ
- **Firebase Hosting** — เผยแพร่ไฟล์จาก `dashboard/` ไปยัง Firebase project `lungna-smart-farm`

ทั้งสองช่องทางเผยแพร่หน้าเว็บต่อสาธารณะ และใช้ dashboard ชุดเดียวกัน URL [GitHub Pages](https://klanarong156-pixel.github.io/lungna-smart-farm/) และ [Firebase Hosting](https://lungna-smart-farm.web.app/) เป็น deployment เดิม; source ที่เพิ่ม Firebase-authenticated MQTT Gateway ยังไม่ได้เผยแพร่ และจะใช้งาน MQTT ไม่ได้จนกว่า Gateway จะถูก deploy และกำหนด URL จริงใน `dashboard/js/config.js`.

## ก่อน deploy

ใช้ Node.js และ npm จาก root ของ repository แล้วตรวจสถานะไฟล์และรันทดสอบ:

```sh
git status --short
./scripts/pre-deploy-check.sh
```

การตรวจนี้ครอบคลุม JavaScript, config, Auth policy, dashboard, MQTT/state contract และ firmware contract ส่วน MQTT hardware check จะข้ามโดยปริยาย หากต้องการให้เชื่อม broker จริง ให้อ่านหัวข้อ “MQTT hardware check” ด้านล่าง

## เผยแพร่ผ่าน GitHub Pages

1. ใน GitHub เปิด **Settings → Pages** แล้วเลือก Source เป็น **GitHub Actions**
2. push commit ไป branch `main`; workflow `.github/workflows/pages.yml` จะ build ตรวจ และ deploy หน้าเว็บ
3. ติดตามผลที่ **Actions → Deploy dashboard to GitHub Pages**

ต้องการสั่ง deploy ด้วยตนเอง ให้เปิด workflow เดียวกันใน **Actions → Run workflow** แล้วเลือก `main` เท่านั้น Pull request จะรันการตรวจสอบแต่ไม่เผยแพร่

## เผยแพร่ผ่าน Firebase Hosting

ใน `firebase.json` ตั้ง Hosting public directory เป็น `dashboard/` ไว้แล้ว หากต้องการ deploy จากเครื่องที่ล็อกอินบัญชี Google ซึ่งมีสิทธิ์ใน Firebase project ให้รันจาก root repository:

```sh
npx firebase-tools login
npx firebase-tools projects:list
./scripts/pre-deploy-check.sh
npx firebase-tools deploy --only hosting --project lungna-smart-farm
```

คำสั่ง `--only hosting` เผยแพร่เฉพาะเว็บ ไม่ deploy หรือแก้ Realtime Database Rules URL หลัง deploy คือ `https://lungna-smart-farm.web.app/` คำสั่งจำลอง Hosting ในเครื่องคือ:

```sh
npx firebase-tools emulators:start --only hosting --project lungna-smart-farm
```

## Firebase Auth และ membership

Dashboard บังคับ Firebase Email/Password Authentication และตรวจ `/members/{uid}` ก่อนโหลด app modules; หากไม่มี membership ที่ `active: true` หรือ role ไม่ถูกต้อง ระบบจะปิดหน้า Dashboard. Login จะไม่สร้างบัญชีหรือ membership ให้อัตโนมัติ และการ deploy static site ไม่ได้ deploy RTDB Rules ให้เอง.

ใน Firebase Console เปิด **Authentication → Sign-in method → Email/Password** แล้วเพิ่ม hostname ของเว็บที่ใช้ใน **Authentication → Settings → Authorized domains**:

- GitHub Pages: `klanarong156-pixel.github.io` — ใส่เฉพาะ hostname ไม่ใส่ `/lungna-smart-farm/`
- Firebase Hosting: `lungna-smart-farm.web.app` และ/หรือ `lungna-smart-farm.firebaseapp.com`
- Custom domain: เพิ่ม hostname ของโดเมนนั้น

สร้าง Firebase Auth user และกำหนด membership `/members/{uid}` ที่ active ตาม role ที่ต้องการด้วยช่องทางผู้ดูแลที่เชื่อถือได้; ใช้ `database.rules.json` และทำตาม [`firebase-auth-setup.md`](firebase-auth-setup.md). Role ใน Firebase ถูกตรวจซ้ำใน MQTT Gateway ก่อนอนุญาต subscribe/publish; EMQX ACL จำกัด gateway service identity และ ESP device identity อีกชั้นหนึ่ง.

## ตั้งค่า public config และ secrets

Firebase Web SDK จะถูกโหลดโดย Auth gate ก่อนเปิด Dashboard. ค่าใน `dashboard/js/firebase-config.mjs` เช่น `apiKey`, `authDomain`, `databaseURL`, `projectId` และ `appId` เป็น public client config ไม่ใช่ service-account key; ห้ามนำ Admin SDK credential มาใส่ frontend

- Turnstile Site Key และ Worker URL เป็นค่าที่เปิดเผยใน browser ได้ แต่ต้องกำหนด hostname/origin ให้ตรงกับเว็บ
- `AI_API_KEY` และ `TURNSTILE_SECRET` ต้องอยู่ใน Cloudflare Worker Secrets เท่านั้น
- ห้ามเผยแพร่ service-account JSON/private key, MQTT password หรือ OTA password ใน Git, frontend, GitHub Pages หรือไฟล์ build
- Worker vars เช่น `AI_MODEL`, `ALLOWED_ORIGIN` และ `TURNSTILE_HOSTNAME` เป็นค่ากำหนดการทำงานที่ไม่ใช่ credentials

หากต้องเปิดหรือ deploy AI Worker ให้ดำเนินการแยกจากการ deploy dashboard:

```sh
cd ai-worker
npx wrangler login
npx wrangler secret put AI_API_KEY
npx wrangler secret put TURNSTILE_SECRET
npx wrangler deploy
```

ป้อน secret ใน prompt ของ CLI อย่าใส่ค่าจริงในคำสั่งหรือ `wrangler.toml`; ตรวจ URL, origin, hostname, model และ usage budget ก่อนเปิดให้ผู้ใช้

## MQTT hardware check แบบอ่านอย่างเดียว

การตรวจนี้เชื่อม broker และ subscribe สถานะเท่านั้น ไม่ publish relay, mode หรือ schedule command ระบบเช็ก heartbeat จริง, firmware version, RSSI, heap, clock/RTC, ค่า DHT11 และสถานะ relay 4 ช่อง

ต้องมี `MQTT_URL`, `MQTT_USERNAME` และ `MQTT_PASSWORD` ที่ใช้กับ broker จริงก่อน สคริปต์รองรับ `mqtts://` หรือ `wss://` เท่านั้น ใช้บัญชีที่มีสิทธิ์อ่าน status topics ที่จำเป็น และไม่ควรนำ credential ควบคุมอุปกรณ์มาใช้ซ้ำ หากยังไม่มี `node_modules/mqtt` ให้ติดตั้ง dependency ก่อนด้วย `npm ci`

ตัวอย่าง Bash (Linux, macOS, WSL หรือ Git Bash) ให้ป้อนรหัสผ่านแบบไม่แสดงบนหน้าจอและไม่ใส่ไว้ในคำสั่ง:

```sh
export MQTT_HEALTHCHECK=1
read -rp 'MQTT URL (mqtts://host:8883 หรือ wss://host:8084/mqtt): ' MQTT_URL
read -rp 'MQTT username: ' MQTT_USERNAME
read -rsp 'MQTT password: ' MQTT_PASSWORD; printf '\n'
export MQTT_URL MQTT_USERNAME MQTT_PASSWORD
export EXPECTED_FIRMWARE='V7.3.0-MQTT-V2-PINMAP'
./scripts/pre-deploy-check.sh
unset MQTT_HEALTHCHECK MQTT_URL MQTT_USERNAME MQTT_PASSWORD EXPECTED_FIRMWARE
```

เมื่อทุกอย่างพร้อม สคริปต์จะแสดง `connected; subscribed read-only ...` แล้วรายงาน `PASS` หรือสาเหตุที่ตรวจไม่ผ่าน หากขาด URL หรือ credential จะหยุดก่อนเชื่อมต่อ broker; หากเชื่อมไม่ได้หรือไม่ได้รับ live heartbeat/telemetry ภายในเวลาที่กำหนด จะรายงาน `FAILED` โดยไม่ส่งคำสั่งควบคุม

## ตรวจหลัง deploy

1. เปิด URL ผ่าน HTTPS แล้วตรวจว่า unauthenticated session เห็นหน้า Login เท่านั้น และ HTML/CSS/JavaScript/รูปภาพ/manifest โหลดได้โดยไม่มี 404
2. ตรวจว่า active member ผ่านเข้าได้, บัญชีที่ไม่มี/ปิด membership ถูกปฏิเสธ และ role/route/action ตรงตาม policy; หลังเข้าแล้วทดสอบ telemetry/commands เฉพาะบนอุปกรณ์ทดสอบ
3. Dashboard เชื่อมเฉพาะ WSS Gateway ด้วย Firebase ID token; ตรวจ Viewer อ่านอย่างเดียว, Operator/Owner ตามสิทธิ์, disabled membership ถูกปฏิเสธ และ Gateway ปฏิเสธ retained/invalid commands. EMQX credential ต้องไม่ปรากฏใน browser.
4. ถ้าต้องตรวจฮาร์ดแวร์ ให้รัน MQTT hardware check ตามด้านบน; การ deploy ไม่ได้ยืนยันว่า broker หรือ ESP เชื่อมต่อปกติ
5. หากเปิด AI ให้ทดสอบ Turnstile, origin และ rate limit พร้อมกำหนด usage budget ที่ผู้ให้บริการ AI

## เอกสารทางการ

- [GitHub Pages with GitHub Actions](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
- [Firebase Hosting quickstart](https://firebase.google.com/docs/hosting/quickstart)
- [GitHub Actions variables](https://docs.github.com/actions/learn-github-actions/variables)
- [GitHub Actions secrets](https://docs.github.com/actions/security-guides/using-secrets-in-github-actions)
- [Cloudflare Workers secrets](https://developers.cloudflare.com/workers/configuration/secrets/)


## MQTT Gateway (Cloud Run)

Dashboard source รุ่น gateway ไม่เชื่อม EMQX โดยตรงแล้ว. ก่อน deploy Dashboard รุ่นนี้ ให้ deploy `backend/mqtt-gateway/` ตาม [`คู่มือ gateway`](../backend/mqtt-gateway/README.md), ตั้ง Firebase Admin ADC, Secret Manager สำหรับ EMQX, `ALLOWED_ORIGINS` และ EMQX deny-by-default ACL. จากนั้นเปลี่ยน `gatewayUrl` ใน `dashboard/js/config.js` เป็น `wss://<cloud-run-service>/ws` แล้ว deploy frontend. ถ้า URL ยังเป็น placeholder, MQTT Gateway connection จะไม่ทำงาน. หน้า GitHub Pages/Firebase Hosting ที่อยู่เดิมยังไม่อัปเดตจนกว่าจะ publish source changes.
