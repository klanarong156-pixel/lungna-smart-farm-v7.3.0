# สร้างบัญชีและผูก Firebase membership ด้วย Admin SDK

สคริปต์ `scripts/admin/provision-member.mjs` สร้าง Firebase Authentication user แล้วเพิ่ม membership ที่ `/members/{uid}` โดยใช้ UID ที่ Firebase สร้างให้ สคริปต์นี้เป็นเครื่องมือผู้ดูแลแบบรันเองใน terminal เท่านั้น ไม่ใช่ endpoint สาธารณะหรือระบบสมัครสมาชิกอัตโนมัติ

## ก่อนเริ่ม

ต้องใช้ Node.js 22 ขึ้นไป; เครื่องมือนี้ pin `firebase-admin@14.5.1` ซึ่งกำหนด Node.js ขั้นต่ำเป็น 22 [5] และต้องใช้บัญชี Google หรือ service account ที่มีสิทธิ์จัดการ Firebase Authentication และเขียน Realtime Database ของ project `lungna-smart-farm`. Firebase Admin SDK ทำงานด้วยสิทธิ์ผู้ดูแลและอาจข้าม RTDB Rules ได้ จึงต้องเก็บ credentials ไว้เฉพาะเครื่อง/สภาพแวดล้อมที่เชื่อถือได้ [1] [2]

ติดตั้ง dependency จากโฟลเดอร์ของเครื่องมือ:

```sh
cd scripts/admin
npm ci
```

ตั้งค่า Application Default Credentials ด้วยวิธีใดวิธีหนึ่ง:

**ทางเลือก A — Google Cloud CLI:**

```sh
gcloud auth application-default login
```

**ทางเลือก B — service-account JSON ที่เก็บนอก repository:**

Bash:

```sh
export GOOGLE_APPLICATION_CREDENTIALS="$HOME/.config/secure/lungna-smart-farm-admin.json"
```

PowerShell:

```powershell
$env:GOOGLE_APPLICATION_CREDENTIALS = 'C:\Secure\lungna-smart-farm-admin.json'
```

อย่าสร้าง key นี้ในโฟลเดอร์ Git หรืออัปโหลดไป GitHub; ห้ามคัดลอก private key ลงใน source code หรือส่งผ่าน command-line argument [2]

## สร้างบัญชี

กำหนดรหัสผ่านสำหรับบัญชีใหม่ผ่าน prompt แบบซ่อน จากนั้นเรียกสคริปต์ด้วยอีเมลและ role ตัวอย่างนี้สร้างผู้ใช้ `operator`:

Bash:

```sh
read -rsp 'รหัสผ่านบัญชีใหม่: ' FIREBASE_NEW_USER_PASSWORD; printf '\n'
export FIREBASE_NEW_USER_PASSWORD
node provision-member.mjs --email operator@example.com --role operator --display-name 'ผู้ปฏิบัติงาน'
unset FIREBASE_NEW_USER_PASSWORD
```

PowerShell 7.1 ขึ้นไป:

```powershell
$env:FIREBASE_NEW_USER_PASSWORD = Read-Host 'รหัสผ่านบัญชีใหม่' -MaskInput
node .\provision-member.mjs --email operator@example.com --role operator --display-name 'ผู้ปฏิบัติงาน'
Remove-Item Env:FIREBASE_NEW_USER_PASSWORD
```

เปลี่ยน `operator@example.com` เป็นอีเมลจริง และเลือก `owner`, `operator` หรือ `viewer`. ไม่ต้องส่งรหัสผ่านเป็น argument ของคำสั่ง; สคริปต์อ่านจาก `FIREBASE_NEW_USER_PASSWORD`, ไม่พิมพ์ค่า และกำหนดให้ยาวอย่างน้อย 12 ตัวอักษร

ก่อนเขียนข้อมูล สคริปต์จะแสดง project, อีเมล และ role แล้วรอการยืนยันใน terminal โดยพิมพ์ `CREATE`; หากเลือก role `owner` ต้องพิมพ์ `CREATE OWNER`. ตรวจสอบ project และ role ให้ถูกต้องก่อนยืนยัน เพราะ owner เข้าถึงการตั้งค่าและข้อมูล Finance ได้

## ข้อมูลที่จะถูกสร้าง

เมื่อสำเร็จ Firebase Authentication จะมีผู้ใช้ใหม่ที่ `emailVerified: false` และเปิดใช้งานบัญชี ส่วน Realtime Database จะมี record ลักษณะนี้:

```json
{
  "members": {
    "<uid-ที่-Firebase-สร้าง>": {
      "active": true,
      "role": "operator"
    }
  }
}
```

Firebase Admin SDK คืน UID หลังสร้างผู้ใช้ [3]; สคริปต์นำ UID นั้นไปเขียน `{ active: true, role }` ที่ path สมาชิก [4]. ข้อมูล membership มีเฉพาะสองฟิลด์ตาม schema ของ Dashboard และไม่เก็บรหัสผ่านหรืออีเมลซ้ำไว้ใน RTDB

หลังเสร็จ สคริปต์จะแสดง UID และ path เช่น `/members/AbC123...` นำไปตรวจใน **Firebase Console → Authentication → Users** และ **Realtime Database → Data** แล้วลอง sign in ที่หน้า Dashboard

## การจัดการข้อผิดพลาดและความปลอดภัย

- ถ้าอีเมลถูกใช้แล้ว Firebase Auth จะปฏิเสธการสร้าง และสคริปต์จะไม่แก้ membership ของบัญชีเดิม
- ถ้าเขียน `/members/{uid}` ไม่สำเร็จหลังสร้าง Auth user สคริปต์จะพยายามลบบัญชี Auth ที่เพิ่งสร้างเพื่อ rollback; หากลบกลับไม่สำเร็จ จะรายงาน UID ให้ผู้ดูแลตรวจและลบ/ซ่อมใน Firebase Console
- การสร้าง Auth user และเขียน RTDB เป็นการเรียกคนละบริการ จึงไม่ใช่ transaction เดียว หาก process ถูกปิดกลางขั้นตอน อาจเหลือ Auth user ที่ยังไม่มี membership; Dashboard จะปฏิเสธบัญชีนั้นจนกว่าจะซ่อม record
- อย่าเปิดสคริปต์นี้เป็น HTTP endpoint, อย่าฝัง Admin SDK ใน Dashboard/Cloudflare Worker frontend และอย่าเพิ่ม private key ลง repository
- ตรวจสอบ `role` ก่อนกดยืนยันทุกครั้ง โดยเฉพาะ `owner`; ผู้ใช้ที่มี role `viewer` อ่าน dashboard ได้อย่างเดียว ส่วน `operator` สั่งงานได้ภายใต้ safety checks ของ firmware

## อ้างอิง

[1]: https://firebase.google.com/docs/database/admin/start "Firebase Realtime Database Admin SDK"
[2]: https://firebase.google.com/docs/admin/setup "Add the Firebase Admin SDK to your server"
[3]: https://firebase.google.com/docs/auth/admin/manage-users "Manage Firebase Authentication users"
[4]: https://firebase.google.com/docs/database/admin/save-data "Saving data with the Realtime Database Admin SDK"
[5]: https://www.npmjs.com/package/firebase-admin "Firebase Admin SDK for Node.js"
