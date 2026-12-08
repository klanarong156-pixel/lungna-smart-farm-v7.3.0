# Firebase Authentication and membership

Dashboard เข้าสู่ระบบด้วย Firebase Email/Password และเปิดหน้าแอปหลังตรวจ `/members/{uid}` ว่า `active: true` และ `role` เป็น `owner`, `operator` หรือ `viewer` เท่านั้น หากอ่านไม่ได้, ไม่มีสมาชิก, membership ถูกปิด/เปลี่ยนระหว่าง session หรือ Firebase เริ่มต้นไม่ได้ ระบบจะไม่เปิดแอปและตัด MQTT client เมื่อมีอยู่

## เตรียมบัญชี

1. ใน Firebase Console → **Authentication → Users** เพิ่มบัญชี Email/Password เฉพาะสมาชิกที่เชิญเท่านั้น; ไม่มี public sign-up
2. คัดลอก UID แล้วสร้าง `members/{UID}` ใน Realtime Database เช่น:

   ```json
   { "active": true, "role": "owner" }
   ```

3. ใช้ `operator` สำหรับผู้ปฏิบัติงาน หรือ `viewer` สำหรับผู้ชม. Client อ่านได้เฉพาะ membership ของ UID ตัวเองและเขียน membership ไม่ได้; ใช้ Firebase Console หรือ trusted Admin SDK สำหรับเพิ่ม/เปลี่ยนสิทธิ์
4. ตรวจ `database.rules.json` ก่อน deploy rules. การแก้ source ในโปรเจกต์นี้ยังไม่ได้ deploy hosting หรือ RTDB rules ไป Firebase

บัญชีแรกต้องถูกสร้างผ่าน Firebase Console/เครื่องมือ provisioning ที่เชื่อถือได้ตาม [firebase-admin-provisioning.md](firebase-admin-provisioning.md); ห้ามฝัง Admin SDK service account ในหน้าเว็บ. Auth ใช้ `browserSessionPersistence` จึงไม่คงการล็อกอินข้าม browser session

## Role matrix (UI guard)

| Role | Telemetry | Relay/mode/schedule | MQTT connection | Settings | Finance |
|---|---:|---:|---:|---:|---:|
| `owner` | Yes | Yes, with heartbeat/safety/confirmation/ACK | Yes | Yes | Yes |
| `operator` | Yes | Yes, with heartbeat/safety/confirmation/ACK | Yes | Limited to connection access | No |
| `viewer` | Yes | Read-only | No | No | No |

## ขอบเขตความปลอดภัย

Role checks ใน JavaScript ป้องกันการใช้งานผิดพลาดใน UI แต่ไม่ใช่ security boundary; ผู้ใช้ที่ควบคุม browser สามารถแก้ client code ได้. Firebase Auth คุมการเปิด Dashboard และสมาชิก แต่ MQTT Broker ACL เป็นขอบเขตจริงสำหรับ publish/subscribe. ห้ามใช้ browser credential ที่มีสิทธิ์ publish กว้างหรือ `#`; แยก EMQX user/ACL ตามการใช้งาน และห้ามใส่ MQTT password, OTA password หรือ token ใน source, URL หรือ log. Static hosting ยังคงเผยแพร่ไฟล์ source/client bundle ต่อสาธารณะ

## ตรวจสอบในเครื่อง

```sh
python3 -m json.tool database.rules.json >/dev/null
node --test tests/auth-policy.test.cjs
./scripts/pre-deploy-check.sh
```

การทดสอบเหล่านี้ไม่ยืนยันบัญชี Firebase จริง, allowed domains, RTDB deployment หรือ membership ของผู้ใช้. ต้องทดสอบ sign-in ด้วยบัญชีที่อนุมัติและทดสอบบัญชีที่ไม่มี/ปิด membership หลัง deploy โดยไม่เปิด public sign-up
