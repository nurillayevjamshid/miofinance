# Mio Finance

Telegram bot ichida ochiladigan Mini App: kirim va chiqimni kiritasiz, «Yuborish» bosilganda yozuv:

1. **Google Sheets** jadvaliga yangi qator bo'lib tushadi,
2. **botning o'ziga** (kiritgan odamga) tasdiq xabari keladi,
3. **Telegram guruhga** «yangi yozuv qo'shildi» xabari boradi.

```
Telegram bot ──(menyu tugmasi)──▶ Mini App (GitHub Pages, webapp/)
                                      │  POST: sana, summa, tur, kategoriya, izoh + initData
                                      ▼
                         Google Apps Script (apps-script/Code.gs)
                           ├─ initData imzosini tekshiradi
                           ├─ jadvalga qator qo'shadi
                           ├─ foydalanuvchiga xabar (sendMessage)
                           └─ guruhga xabar (sendMessage)
```

Server kerak emas: Mini App — GitHub Pages'da, backend — Google Apps Script'da (ikkalasi ham bepul).
Bot tokeni faqat Apps Script'ning Script Properties qismida turadi, repoga tushmaydi.

## Fayllar

| Fayl | Nima |
|---|---|
| `webapp/index.html`, `style.css`, `app.js` | Mini App formasi |
| `webapp/config.js` | Apps Script URL, valyuta, standart kategoriyalar |
| `apps-script/Code.gs` | Backend: jadval, bot, guruh |
| `apps-script/appsscript.json` | Apps Script manifest (vaqt zonasi Toshkent) |
| `.github/workflows/pages.yml` | `webapp/` ni GitHub Pages'ga joylaydi |

## Sozlash

### 1. Apps Script
1. Jadvalni oching → **Extensions → Apps Script**.
2. `Code.gs` mazmunini `apps-script/Code.gs` bilan almashtiring.
   **Project Settings** → «Show appsscript.json» ni yoqing va uni `apps-script/appsscript.json` bilan almashtiring.
3. **Project Settings → Script properties**:
   - `BOT_TOKEN` — @BotFather bergan token
   - `SPREADSHEET_ID` — jadval linkidagi `/d/<ID>/edit` qismi
   - `GROUP_CHAT_ID` — guruh ID'si (pastda qanday topish yozilgan)
   - `WEBAPP_URL` — Mini App manzili (3-qadamdan keyin)
   - `OWNER_ID` — *(ixtiyoriy)* asosiy admin ID'si; bo'lmasa kodda yozilgan `2139071125`
4. Ro'yxatlar jadvalning «Справочный» varag'idan olinadi (A — Доход, B — Расход, C/D — Категория → Подкатегория).
   Yangi tur yoki kategoriya kerak bo'lsa, o'sha varaqqa qo'shasiz, kodga tegmaysiz.
5. **Deploy → New deployment → Web app**: *Execute as: Me*, *Who has access: Anyone*. URL'ni nusxalang (`.../exec`).

### 2. Guruh
1. Botni guruhga qo'shing va guruhga istalgan xabar yozing.
2. Apps Script'da `findGroupChatId` ni ishga tushiring → log'da `Guruh nomi → -100…` chiqadi.
3. Shu ID'ni `GROUP_CHAT_ID` ga yozing, `testGroupMessage` bilan tekshiring.

### 3. Mini App
1. `webapp/config.js` da `API_URL` ga 1-bosqich 5-qadamdagi URL'ni yozing.
2. GitHub repo → **Settings → Pages → Source: GitHub Actions**. `main` ga push qilinganda sahifa joylanadi:
   `https://nurillayevjamshid.github.io/miofinance/`
3. Shu manzilni `WEBAPP_URL` ga yozing va Apps Script'da `setupBot` ni ishga tushiring —
   botda pastda «Kiritish» tugmasi paydo bo'ladi.

## Kirish huquqi

- Mini App'ni faqat **asosiy admin** (`2139071125`) va u qo'shgan odamlar ochadi.
  Boshqalar «Sahifa ishlamayapti» degan sahifani ko'radi, yozuv ham qabul qilinmaydi.
- Asosiy admin o'ng tepadagi **«User qo'shish»** tugmasi orqali `@username` yoki Telegram ID
  bilan odam qo'shadi va ro'yxatdan chiqaradi. Username bilan qo'shilgan odam birinchi
  kirganda uning ID'si ham saqlanadi (keyin username o'zgarsa ham kira oladi).
- Ro'yxat Apps Script'ning Script Properties'idagi `USERS` kalitida saqlanadi.

## Jadval ustunlari

Mini App faqat **A–F** ustunlarga yozadi, A ustunidagi (Сана) birinchi bo'sh qatorga.
G/H dagi formulalarga (Недельный отчет, Месяц) tegmaydi.

| Varaq | A | B | C | D | E | F |
|---|---|---|---|---|---|---|
| **Доход** (Kirim) | Сана | Сумма | Касса — *bo'sh* | Тип дохода | Регион — *bo'sh* | Коммент |
| **Расход** (Chiqim) | Сана | Сумма | Тип выхода — *bo'sh* | Категории | Подкатегории | Коммент |

Tartibni o'zgartirish kerak bo'lsa — `Code.gs` dagi `SHEETS`.

## Kod o'zgarganda

- `webapp/` — `main` ga push qilinsa, o'zi yangilanadi.
- `Code.gs` — Apps Script'ga qo'yib, **Deploy → Manage deployments → Edit → New version**
  (shunda URL o'zgarmaydi).
