# Member database setup / រៀបចំមូលដ្ឋានទិន្នន័យសមាជិក

With this, every new member card gets the **next ID in order** (MRO-0001, MRO-0002, …),
and anyone can **search / verify** a member on the website (menu: **ស្វែងរកសមាជិក**).
ជាមួយនេះ កាតសមាជិកថ្មីនីមួយៗ នឹងទទួលបាន**លេខបន្តបន្ទាប់** (MRO-0001, MRO-0002, …)
ហើយអ្នកណាក៏អាច**ស្វែងរក / ផ្ទៀងផ្ទាត់**សមាជិកនៅលើគេហទំព័របាន (ម៉ឺនុយ៖ **ស្វែងរកសមាជិក**)។

The sheet saves / Sheet រក្សាទុក៖
`Member ID | Registered At | Name | Sex | Age | Who | Level Key | Fear Level | Issued Date`

You do **not** need to type these headings. The script makes them the first time.
អ្នក**មិនចាំបាច់**វាយចំណងជើងទាំងនេះទេ។ ស្គ្រីបនឹងបង្កើតវាដោយខ្លួនឯង នៅលើកដំបូង។

🔒 Photos are **never** saved. / រូបថត**មិនដែល**ត្រូវបានរក្សាទុកទេ។

---

## Step 1 — Make the sheet / បង្កើត Sheet

1. Open **https://sheets.google.com** → **Blank**. Name it `MRO Members`.
   បើក **https://sheets.google.com** → **Blank**។ ដាក់ឈ្មោះ `MRO Members`។
2. **File → Settings → Time zone → (GMT+07:00) Bangkok** → **Save**.

## Step 2 — Paste the code / បិទភ្ជាប់កូដ

1. **Extensions → Apps Script**.
2. Delete everything there, then copy **all** of **`member-db.gs`** (in the website folder) and paste it.
   លុបកូដដែលមានស្រាប់ទាំងអស់ បន្ទាប់មកចម្លង**ទាំងអស់**ពី **`member-db.gs`** (ក្នុងថតគេហទំព័រ) ហើយបិទភ្ជាប់។
3. Click 💾 **Save**.

## Step 3 — Deploy / ដាក់ឲ្យដំណើរការ

1. **Deploy → New deployment** → ⚙️ → **Web app**.
2. **Execute as:** **Me** · **Who has access:** **Anyone** (⚠️ not "Anyone with Google account").
3. **Deploy** → **Authorize access** → choose your account.
   If you see "Google hasn't verified this app": **Advanced → Go to … (unsafe) → Allow** (normal for your own script).
   បើឃើញ "Google hasn't verified this app"៖ **Advanced → Go to … (unsafe) → Allow** (ធម្មតាសម្រាប់ស្គ្រីបផ្ទាល់ខ្លួន)។
4. Copy the **Web app URL** (`https://script.google.com/macros/s/……/exec`).

**Check / ពិនិត្យ:** open the URL in a browser. You should see:
`{"ok":true,"message":"MRO member database is running","results":[]}`

## Step 4 — Connect the website / ភ្ជាប់គេហទំព័រ

Send the URL to Claude, **or** in `index.html` change / ផ្ញើ URL មក Claude **ឬ** ប្តូរក្នុង `index.html`៖
```js
const MEMBER_API = '';
```
to / ទៅជា៖
```js
const MEMBER_API = 'https://script.google.com/macros/s/……/exec';
```
Then upload the website. / បន្ទាប់មកផ្ទុកគេហទំព័រឡើង។

---

## How it works / របៀបដំណើរការ

- **Create card / បង្កើតកាត:** the button shows **⏳ កំពុងចុះឈ្មោះ...**, then the real ID (e.g. `MRO-0001`) appears on the card. Download works only after that.
  ប៊ូតុងបង្ហាញ **⏳ កំពុងចុះឈ្មោះ...** បន្ទាប់មកលេខពិត (ឧ. `MRO-0001`) បង្ហាញលើកាត។ អាចទាញយកបានតែក្រោយពេលនោះ។
- Each click on **✨ បង្កើតកាត** registers **one new member** (a new number).
  រាល់ការចុច **✨ បង្កើតកាត** ម្តង គឺចុះឈ្មោះ**សមាជិកថ្មីម្នាក់** (លេខថ្មី)។
- **QR on the card** opens `mrocambodia.vercel.app/?verify=MRO-0001` → the website shows that member's card ✅.
  **QR លើកាត** បើក `mrocambodia.vercel.app/?verify=MRO-0001` → គេហទំព័របង្ហាញកាតរបស់សមាជិកនោះ ✅។
- **Search / ស្វែងរក:** type an ID (`MRO-0001`, `mro1`, or `1`) or at least 2 letters of a name. Up to 10 results.
  វាយលេខ ID (`MRO-0001`, `mro1` ឬ `1`) ឬយ៉ាងហោចណាស់ ២ តួអក្សរនៃឈ្មោះ។ បង្ហាញរហូតដល់ ១០ នាក់។
- IDs are **never reused**, even if you delete rows. / លេខ**មិនដែលប្រើឡើងវិញ**ទេ ទោះបីលុបជួរក៏ដោយ។
- If 2 people register at the same moment, the lock makes them wait one by one, so they never get the same ID.
  បើមនុស្ស ២ នាក់ចុះឈ្មោះក្នុងពេលតែមួយ សោ (lock) ធ្វើឲ្យពួកគេរង់ចាំម្តងម្នាក់ ដូច្នេះមិនដែលបានលេខដូចគ្នាទេ។

## Changing the code later / កែកូដពេលក្រោយ

**Deploy → Manage deployments → ✏️ → Version: New version → Deploy** (keeps the same URL / រក្សា URL ដដែល)។

## Good to know / គួរដឹង

- **Everyone can search names.** Members' name, sex, age and level are public on the website.
  **អ្នកណាក៏អាចស្វែងរកឈ្មោះបាន។** ឈ្មោះ ភេទ អាយុ និងកម្រិតរបស់សមាជិក អាចមើលឃើញជាសាធារណៈ។
- To remove a member, delete their row in the sheet. / ដើម្បីដកសមាជិកចេញ សូមលុបជួររបស់គេក្នុង Sheet។
- Anyone who finds the URL could add fake members (but cannot edit or delete). / អ្នករកឃើញ URL អាចបន្ថែមសមាជិកក្លែងក្លាយ (ប៉ុន្តែមិនអាចកែ ឬលុបបានទេ)។
- Keep the Google Sheet itself private. / សូមរក្សា Google Sheet ជាឯកជន។
