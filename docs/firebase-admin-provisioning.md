# Provision Firebase membership for an existing UID

สคริปต์ `scripts/admin/provision-member.mjs` เพิ่ม membership ใน Realtime Database ให้ UID ที่มีอยู่แล้วใน Firebase Authentication ของโปรเจกต์ `lungna-smart-farm-2026-auth`. สคริปต์ไม่สร้าง, แก้ไข หรือลบบัญชี Authentication และไม่ตั้งหรือเปลี่ยนรหัสผ่าน

สคริปต์รับเฉพาะ role `operator` และ `viewer`. ห้ามใช้สคริปต์กำหนด `admin` หรือ `owner` ให้ผู้อื่น. บัญชี admin มีอยู่แล้วใน Authentication → Users ให้ผู้ดูแลกำหนด membership `{ "active": true, "role": "admin" }` ให้ UID บัญชีเดิมผ่าน Firebase Console. Role `owner` รองรับไว้กับสมาชิกเดิมเท่านั้น

## ข้อกำหนดและสิทธิ์

ต้องใช้ Node.js 22 ขึ้นไปและ dependency ใน `scripts/admin`. ผู้รันต้องใช้ Application Default Credentials (ADC) ที่ได้รับอนุญาตให้ตรวจ Firebase Authentication และเขียน Realtime Database ของโปรเจกต์เป้าหมาย. Admin SDK ทำงานด้วยสิทธิ์ที่เชื่อถือได้และอาจข้าม RTDB Rules; ใช้เฉพาะเครื่องหรือ environment ที่ควบคุมได้ และเก็บ credentials นอก repository. ห้าม commit หรือคัดลอก service-account key ลงใน source, GitHub, command line หรือ logs

ติดตั้ง dependencies:

```sh
cd scripts/admin
npm ci
```

ตั้งค่า ADC ด้วยบัญชีผู้ดูแลที่ได้รับอนุญาต เช่น:

```sh
gcloud auth application-default login
```

หรือใช้ service-account credentials ที่จัดเก็บอย่างปลอดภัยนอก repository ตามนโยบายองค์กร

## เพิ่ม membership ให้ผู้ใช้เดิม

คัดลอก UID จาก Authentication → Users และตรวจให้แน่ใจว่าเป็นบัญชีที่ต้องการ. เรียกสคริปต์จาก `scripts/admin`:

```sh
node provision-member.mjs --uid <existing-auth-uid> --role operator
```

สำหรับผู้ชมแบบอ่านอย่างเดียว ให้ใช้ `--role viewer`. สคริปต์แสดง project, UID และ role ที่จะเพิ่ม จากนั้นต้องพิมพ์คำยืนยันที่ตรงกับ role เช่น `PROVISION OPERATOR` หรือ `PROVISION VIEWER`. หากยกเลิกหรือพิมพ์ไม่ตรง จะไม่มีการเปลี่ยน membership

ก่อนเขียน สคริปต์ตรวจว่า UID มีอยู่ใน Firebase Authentication. จากนั้นใช้ RTDB transaction เพื่อเพิ่ม `/members/{uid}` เฉพาะเมื่อ path ยังว่าง. หากมี membership อยู่แล้ว สคริปต์ปฏิเสธและไม่เขียนทับ. ให้ผู้ดูแลตรวจ record และเปลี่ยนสิทธิ์ที่ Firebase Console หรือผ่าน trusted Admin SDK ที่ได้รับอนุมัติเท่านั้น

รูปแบบ record ที่สร้าง:

```json
{ "active": true, "role": "operator" }
```

Client dashboard อ่านได้เฉพาะ membership ของ UID ตัวเองและเขียน membership ไม่ได้. ห้ามเปิด RTDB client write เพื่ออำนวยความสะดวกให้ provisioning. การแก้ source code นี้ไม่ได้เรียกใช้สคริปต์หรือเปลี่ยนบัญชีและ membership จริง
