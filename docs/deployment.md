# Deploy dashboard to Firebase Hosting

Dashboard เป็นเว็บ static ที่ส่ง source และ client bundles ไปยัง browser โดยตรง. ผู้เข้าชมสามารถตรวจดู frontend code ได้. ห้ามใส่ service-account credentials, API secrets, MQTT/OTA passwords หรือ tokens ใน source, URLs หรือ logs

## Firebase project และ Hosting target

ใช้ Firebase project `lungna-smart-farm-2026-auth` เท่านั้น. Firebase CLI default project ใน `.firebaserc` และ client configuration ชี้ไปยัง project ใหม่นี้. อย่าเลือกหรือ deploy ไปยัง project เดิม `lungna-smart-farm`.

Firebase Hosting เผยแพร่ไฟล์จาก `dashboard/` ที่ <https://lungna-smart-farm-2026-auth.web.app/>. RTDB rules สำหรับ project ใหม่นี้เผยแพร่แล้ว. การแก้ source code ต้อง deploy Hosting อีกครั้งหลังตรวจสอบ; branch ที่กำลังแก้ไขยังไม่ได้ deploy และคู่มือนี้ไม่ได้รัน deploy ให้

## ตรวจสอบก่อน deploy

จาก root ของ repository ให้ตรวจ branch และรัน checks ทั้งสามรายการ:

```sh
git status --short
python3 -m json.tool database.rules.json >/dev/null
node --test tests/auth-policy.test.cjs
./scripts/pre-deploy-check.sh
```

ยืนยันว่า CLI จะใช้ project `lungna-smart-farm-2026-auth` และตรวจว่า source ไม่มี secret ก่อนเผยแพร่. การตรวจในเครื่องไม่ยืนยันสถานะบัญชีจริง, Firebase Authentication authorized domains, RTDB rules ที่ deploy แล้ว หรือ membership ของผู้ใช้

## Deploy Hosting

ผู้ดูแลที่ได้รับอนุญาตสามารถ deploy Hosting หลัง review changes และตรวจ Firebase CLI authentication แล้ว:

```sh
firebase deploy --project lungna-smart-farm-2026-auth --only hosting
```

คำสั่งนี้ deploy Hosting เท่านั้น. ไม่ deploy RTDB rules และไม่เปลี่ยนบัญชีหรือ membership. อย่ารันจากงานแก้ไขนี้; การ deploy เป็นขั้นตอนติดตามที่ผู้ใช้ดำเนินการเอง

## ตรวจสอบหลัง deploy

1. ใน Firebase Console ตรวจ Email/Password authentication และ authorized domains ของ project ใหม่. ห้ามเปิด public sign-up
2. ใช้บัญชี admin เดิมที่ได้รับอนุมัติและมี `/members/{UID}` เป็น `{ "active": true, "role": "admin" }` เพื่อลงชื่อเข้าใช้
3. ทดสอบบัญชีที่ไม่มี membership และบัญชีที่ membership ถูกปิดหรือเพิกถอน. ต้องไม่แสดงแอป และต้องตัด MQTT client หากเชื่อมอยู่
4. ตรวจ MQTT Broker ACL แยกตาม EMQX users. UI role checks ไม่ใช่การควบคุมสิทธิ์ publish/subscribe แทน broker
5. ตรวจในหน้า browser ว่า role matrix จำกัด `settings`/`finance` สำหรับ admin กับ legacy owner เท่านั้น, operator เข้าถึง telemetry/control/MQTT connection ได้, viewer อ่าน telemetry ได้อย่างเดียว

อย่าทดสอบด้วยการเปิด public sign-up. RTDB client ยังคงอ่าน membership ได้เฉพาะ UID ของตัวเองและเขียน membership ไม่ได้
