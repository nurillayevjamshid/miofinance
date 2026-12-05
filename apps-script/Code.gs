/**
 * Mio Finance — Google Apps Script backend.
 *
 * Mini App yuborgan yozuvni:
 *   1) Google Sheets jadvaliga qo'shadi,
 *   2) yuborgan foydalanuvchiga bot orqali xabar qiladi,
 *   3) Telegram guruhga xabar yuboradi.
 *
 * Script Properties (Project Settings → Script properties):
 *   BOT_TOKEN        — @BotFather bergan token (majburiy)
 *   SPREADSHEET_ID   — jadval ID'si, linkdagi /d/<ID>/edit
 *                      (skript jadvalning o'zidan ochilgan bo'lsa, shart emas)
 *   GROUP_CHAT_ID    — guruh ID'si, masalan -1001234567890 (majburiy)
 *   WEBAPP_URL       — Mini App manzili (setupBot uchun)
 *   ALLOWED_USER_IDS — vergul bilan Telegram user ID'lar; bo'sh bo'lsa hamma qo'sha oladi
 */

// ===================== Jadval tuzilishi =====================
// «Тест BEAUTY сотув общий 2026» jadvaliga moslangan.
// Mini App faqat A–F ustunlariga yozadi; G/H dagi formulalarga tegmaydi.
var CURRENCY = "so'm";

var SHEETS = {
  kirim: {
    name: 'Доход',
    // A Сана | B Сумма | C Касса | D Тип дохода | E Регион | F Коммент
    row: function (r) { return [r.date, r.amount, '', r.category, '', r.comment]; },
  },
  chiqim: {
    name: 'Расход',
    // A Сана | B Сумма | C Тип выхода | D Категории | E Подкатегории | F Коммент
    row: function (r) { return [r.date, r.amount, '', r.category, r.subcategory, r.comment]; },
    subColumn: 5, // E

  },
};
var DATE_FORMAT = 'dd.mm.yyyy';
var AMOUNT_FORMAT = '#,##0';

// «Справочный» varag'i: A — Доход turlari, B — Расход kategoriyalari,
// C/D — Категория → Подкатегория juftlari.
var LOOKUP_SHEET_NAME = 'Справочный';

var MAX_INIT_DATA_AGE_SEC = 24 * 60 * 60;

// ===================== HTTP =====================

function doGet(e) {
  var action = e && e.parameter && e.parameter.action;
  if (action === 'categories') {
    try {
      return json_({ ok: true, categories: readCategories_() });
    } catch (err) {
      return json_({ ok: false, error: err.message });
    }
  }
  return json_({ ok: true, service: 'mio-finance' });
}

function doPost(e) {
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');

    var user = verifyInitData_(body.initData);
    assertAllowed_(user);

    var record = buildRecord_(body, user);

    appendRow_(record);

    // Jadvalga yozildi — xabarlardan biri yiqilsa ham yozuv saqlanib qoladi.
    var warnings = [];
    try {
      sendMessage_(user.id, userMessage_(record));
    } catch (err) {
      warnings.push('bot: ' + err.message);
    }
    try {
      sendMessage_(prop_('GROUP_CHAT_ID'), groupMessage_(record));
    } catch (err) {
      warnings.push('guruh: ' + err.message);
    }
    if (warnings.length) console.warn(warnings.join('; '));

    return json_({ ok: true, warnings: warnings });
  } catch (err) {
    console.error(err);
    return json_({ ok: false, error: err.message });
  }
}

// ===================== Yozuv =====================

function buildRecord_(body, user) {
  var type = body.type === 'kirim' || body.type === 'chiqim' ? body.type : null;
  if (!type) throw new Error("Tur noto'g'ri");

  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(body.date || ''));
  if (!m) throw new Error("Sana noto'g'ri");
  var date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));

  var amount = Number(body.amount);
  if (!isFinite(amount) || amount <= 0) throw new Error("Summa noto'g'ri");

  // Qiymatlar «Справочный» dagidek aynan yoziladi (oxiridagi bo'shliq bilan ham),
  // aks holda jadvaldagi ochiluvchi ro'yxat uni rad etadi.
  var cats = readCategories_();
  var category = String(body.category || '');
  if ((cats[type] || []).indexOf(category) === -1) throw new Error("Kategoriya noto'g'ri");

  // Chiqim kategoriyasining podkategoriyalari bo'lsa, bittasini tanlash majburiy.
  var subcategory = '';
  var subs = type === 'chiqim' ? cats.sub[category] || [] : [];
  if (subs.length) {
    subcategory = String(body.subcategory || '');
    if (!subcategory) throw new Error('Podkategoriyani tanlang');
    if (subs.indexOf(subcategory) === -1) throw new Error("Podkategoriya noto'g'ri");
  }

  var name = [user.first_name, user.last_name].filter(Boolean).join(' ');
  return {
    date: date,
    type: type,
    typeLabel: type === 'kirim' ? 'Kirim' : 'Chiqim',
    category: category,
    subcategory: subcategory,
    subOptions: subs,
    amount: amount,
    comment: String(body.comment || '').trim().slice(0, 300),
    userId: user.id,
    userName: name || (user.username ? '@' + user.username : String(user.id)),
    username: user.username || '',
    createdAt: new Date(),
  };
}

/**
 * Yozuvni A ustunidagi (Сана) birinchi bo'sh qatorga yozadi.
 * appendRow ishlatilmaydi: G/H ustunlaridagi formulalar pastgacha cho'zilgan,
 * appendRow qatorni ularning tagiga tashlab yuborardi.
 */
function appendRow_(record) {
  var cfg = SHEETS[record.type];
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sheet = spreadsheet_().getSheetByName(cfg.name);
    if (!sheet) throw new Error('"' + cfg.name + '" varag\'i topilmadi');

    var values = cfg.row(record);
    var rowIndex = firstEmptyRow_(sheet);

    // «Подкатегории» katagidagi ochiluvchi ro'yxat har bir qator uchun alohida
    // qo'yilgan va jadvalda qo'lda kategoriya tanlanganda almashadi. Skript orqali
    // yozilganda u almashmaydi, shuning uchun uni tanlangan kategoriyaga moslaymiz.
    if (cfg.subColumn && record.subOptions && record.subOptions.length) {
      sheet.getRange(rowIndex, cfg.subColumn).setDataValidation(
        SpreadsheetApp.newDataValidation()
          .requireValueInList(record.subOptions, true)
          .setAllowInvalid(false)
          .build()
      );
    }

    var range = sheet.getRange(rowIndex, 1, 1, values.length);
    range.setValues([values]);
    sheet.getRange(rowIndex, 1).setNumberFormat(DATE_FORMAT);
    sheet.getRange(rowIndex, 2).setNumberFormat(AMOUNT_FORMAT);
    SpreadsheetApp.flush();
    return rowIndex;
  } finally {
    lock.releaseLock();
  }
}

/** A ustunidagi oxirgi to'ldirilgan katakdan keyingi qator (sarlavha 1-qatorda). */
function firstEmptyRow_(sheet) {
  var last = sheet.getLastRow();
  if (last < 2) return 2;
  var colA = sheet.getRange(2, 1, last - 1, 1).getValues();
  for (var i = colA.length - 1; i >= 0; i--) {
    if (colA[i][0] !== '' && colA[i][0] !== null) return i + 3;
  }
  return 2;
}

// ===================== Kategoriyalar =====================

/**
 * «Справочный» varag'idan ro'yxatlarni o'qiydi:
 *   { kirim: [...], chiqim: [...], sub: { 'Офис': ['Снобжения', ...], ... } }
 * Qiymatlar o'zgartirilmaydi (bo'shliqlar ham), chunki jadvalga aynan shunday yoziladi.
 */
function readCategories_() {
  var sheet = spreadsheet_().getSheetByName(LOOKUP_SHEET_NAME);
  if (!sheet) throw new Error('"' + LOOKUP_SHEET_NAME + '" varag\'i topilmadi');

  var result = { kirim: [], chiqim: [], sub: {} };
  var last = sheet.getLastRow();
  if (last < 2) return result;

  sheet.getRange(2, 1, last - 1, 4).getValues().forEach(function (r) {
    var income = String(r[0]), expense = String(r[1]), cat = String(r[2]), sub = String(r[3]);
    if (income.trim()) pushUnique_(result.kirim, income);
    if (expense.trim()) pushUnique_(result.chiqim, expense);
    if (cat.trim() && sub.trim()) {
      result.sub[cat] = result.sub[cat] || [];
      pushUnique_(result.sub[cat], sub);
    }
  });
  return result;
}

function pushUnique_(arr, v) {
  if (arr.indexOf(v) === -1) arr.push(v);
}

// ===================== Telegram =====================

function userMessage_(r) {
  return '✅ <b>Jadvalga qo\'shildi</b>\n\n' + details_(r);
}

function groupMessage_(r) {
  var who = r.username ? '@' + escape_(r.username) : escape_(r.userName);
  return '🆕 <b>Yangi yozuv</b>\n\n' + details_(r) + '\n👤 Kiritdi: ' + who;
}

function details_(r) {
  var icon = r.type === 'kirim' ? '🟢' : '🔴';
  var lines = [
    '📅 Sana: ' + Utilities.formatDate(r.date, Session.getScriptTimeZone(), 'dd.MM.yyyy'),
    icon + ' ' + r.typeLabel + ' · ' + escape_(r.category.trim()) +
      (r.subcategory ? ' › ' + escape_(r.subcategory.trim()) : ''),
    '💰 Summa: <b>' + formatAmount_(r.amount) + ' ' + CURRENCY + '</b>',
  ];
  if (r.comment) lines.push('📝 Izoh: ' + escape_(r.comment));
  return lines.join('\n');
}

function sendMessage_(chatId, html) {
  if (!chatId) throw new Error('chat_id yo\'q');
  return tgApi_('sendMessage', {
    chat_id: chatId,
    text: html,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
  });
}

function tgApi_(method, payload) {
  var res = UrlFetchApp.fetch('https://api.telegram.org/bot' + prop_('BOT_TOKEN') + '/' + method, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(payload || {}),
    muteHttpExceptions: true,
  });
  var data = JSON.parse(res.getContentText());
  if (!data.ok) throw new Error(method + ': ' + data.description);
  return data.result;
}

/**
 * Telegram Mini App initData imzosini tekshiradi.
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 */
function verifyInitData_(initData) {
  if (!initData) throw new Error('Mini App Telegram ichida ochilmagan');

  var params = {};
  String(initData).split('&').forEach(function (pair) {
    var i = pair.indexOf('=');
    if (i < 0) return;
    var key = decode_(pair.slice(0, i));
    params[key] = decode_(pair.slice(i + 1));
  });

  var hash = params.hash;
  if (!hash) throw new Error('initData imzosiz');
  delete params.hash;

  var dataCheckString = Object.keys(params).sort().map(function (k) {
    return k + '=' + params[k];
  }).join('\n');

  var secretKey = Utilities.computeHmacSha256Signature(prop_('BOT_TOKEN'), 'WebAppData');
  var signature = Utilities.computeHmacSha256Signature(utf8Bytes_(dataCheckString), secretKey);
  if (toHex_(signature) !== hash) throw new Error('initData imzosi noto\'g\'ri');

  var authDate = Number(params.auth_date || 0);
  if (!authDate || Date.now() / 1000 - authDate > MAX_INIT_DATA_AGE_SEC) {
    throw new Error('Sessiya eskirgan, Mini App\'ni qayta oching');
  }

  var user = params.user ? JSON.parse(params.user) : null;
  if (!user || !user.id) throw new Error('Foydalanuvchi aniqlanmadi');
  return user;
}

function assertAllowed_(user) {
  var raw = PropertiesService.getScriptProperties().getProperty('ALLOWED_USER_IDS');
  if (!raw || !raw.trim()) return;
  var ids = raw.split(',').map(function (s) { return s.trim(); });
  if (ids.indexOf(String(user.id)) === -1) {
    throw new Error('Sizga ruxsat berilmagan (ID: ' + user.id + ')');
  }
}

// ===================== Bir martalik sozlash =====================

/** Bot menyusiga Mini App tugmasini qo'yadi. WEBAPP_URL o'rnatilgandan keyin bir marta ishga tushiring. */
function setupBot() {
  var url = prop_('WEBAPP_URL');
  tgApi_('setChatMenuButton', {
    menu_button: { type: 'web_app', text: 'Kiritish', web_app: { url: url } },
  });
  tgApi_('setMyDescription', {
    description: "Kirim va chiqimlarni kiritish uchun pastdagi «Kiritish» tugmasini bosing.",
  });
  console.log('Menyu tugmasi o\'rnatildi: ' + url);
}

/**
 * Guruh ID'sini topish: botni guruhga qo'shing, guruhga istalgan xabar yozing,
 * so'ng shu funksiyani ishga tushiring va Execution log'dan ID'ni oling.
 */
function findGroupChatId() {
  var updates = tgApi_('getUpdates', { allowed_updates: ['message', 'my_chat_member'] });
  var seen = {};
  updates.forEach(function (u) {
    var chat = (u.message && u.message.chat) || (u.my_chat_member && u.my_chat_member.chat);
    if (chat && chat.type !== 'private' && !seen[chat.id]) {
      seen[chat.id] = true;
      console.log(chat.title + ' → ' + chat.id);
    }
  });
  if (!Object.keys(seen).length) console.log('Guruh topilmadi. Guruhga xabar yozib, qayta urinib ko\'ring.');
}

/** Guruhga sinov xabari yuboradi. */
function testGroupMessage() {
  sendMessage_(prop_('GROUP_CHAT_ID'), '🔔 Mio Finance bot ulandi.');
}

// ===================== Yordamchilar =====================

function spreadsheet_() {
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (id) return SpreadsheetApp.openById(id);
  var active = SpreadsheetApp.getActiveSpreadsheet();
  if (!active) throw new Error("Script property yo'q: SPREADSHEET_ID");
  return active;
}

function prop_(key) {
  var v = PropertiesService.getScriptProperties().getProperty(key);
  if (!v) throw new Error('Script property yo\'q: ' + key);
  return v;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function decode_(s) {
  return decodeURIComponent(s.replace(/\+/g, '%20'));
}

function utf8Bytes_(s) {
  return Utilities.newBlob('').setDataFromString(s, 'UTF-8').getBytes();
}

function toHex_(bytes) {
  return bytes.map(function (b) {
    var v = (b < 0 ? b + 256 : b).toString(16);
    return v.length === 1 ? '0' + v : v;
  }).join('');
}

function escape_(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function formatAmount_(n) {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}
