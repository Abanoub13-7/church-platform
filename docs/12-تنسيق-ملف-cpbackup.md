# تنسيق ملف النسخة الاحتياطية `.cpbackup` — الإصدار 1

```
[0..3]   "CPBK"                     (سحر)
[4..5]   formatVersion  u16 BE      (حاليًا 1)
[6..9]   headerLen      u32 BE      (≤ 16KB)
[10..]   ترويسة JSON (UTF-8، غير مشفّرة، مصادَقة عبر AAD)
[...]    إطارات: { cipherLen u32 BE | final u8 | AES-GCM(cipher + tag 16) } ... إلى إطار final
```

**الترويسة:** `format="cpbackup"`, `formatVersion`, `schemaVersion` (3), `createdAt`, `appVersion`, `backupId`,
`kdf{name:"PBKDF2-SHA256", iterations, salt(b64, 32B)}`, `cipher{name:"AES-256-GCM", ivPrefix(b64, 4B), tagBits:128}`, `chunkBytes=1048576`. لا بيانات حساسة فيها.

**المفتاح:** PBKDF2-SHA256 على كلمة المرور (NFKC) والملح العشوائي ← AES-256 غير قابل للتصدير. حدود القارئ للتكرارات: 600,000 إلى 10,000,000 (خارجها يُرفض قبل أي اشتقاق).

**الإطار:** IV = ivPrefix(4) ‖ رقم الإطار(8). AAD = SHA-256(بايتات الترويسة)(32) ‖ رقم الإطار(8) ‖ علم الأخير(1)؛ فيُكشف الحذف والتبديل والتكرار والبتر وتعديل الترويسة.
المحتوى بعد فك التشفير: `[type u8][metaLen u32][meta JSON][body]`:

| type | الاسم | meta | body |
| --- | --- | --- | --- |
| 1 | rows | `{store, seq}` | مصفوفة JSON لصفوف (~1MB كحد للدفعة) |
| 2 | blob | `{id, seq, last, size?, sha256?}` (size/sha256 في القطعة الأخيرة) | قطعة ثنائية ≤1MB |
| 3 | end (final) | المانيفست `{storeCounts, storeHashes, blobs[{id,size,sha256}]}` | فارغ |

**الترتيب الإلزامي:** مخازن النص الـ14 بترتيب ثابت (لكل مخزن إطار واحد على الأقل حتى الفارغ) ← قطع المرفقات (كل مرفق متتابع seq=0..n) ← إطار end وحيد وأخير. أي مخالفة = رفض.
**التجزئات:** تجزئة المخزن = SHA-256 لـ JSON قانوني (مفاتيح مرتبة، صفوف مرتبة بالمفتاح الأساسي). تجزئة المرفق = SHA-256 للمحتوى كاملًا (≤20MB، غير تدفقية).
**التوافق المستقبلي:** `formatVersion` و`schemaVersion` غير المدعومين يُرفضان برسالة واضحة دون لمس البيانات؛ إصدار جديد يضيف قارئًا لإصداره دون كسر القديم.
**المخازن (14 نصية + fileBlobs):** auditLogs, appSettings, fileMetadata, persons, personContacts, userAccounts, accountCredentials (تجزئات فقط), services, serviceMemberships, serviceRoleAssignments, operationalAssignments, accountRequests, correctionRequests, personMerges. لا جلسات (محفوظة في الذاكرة فقط) ولا كلمات مرور نصية.
