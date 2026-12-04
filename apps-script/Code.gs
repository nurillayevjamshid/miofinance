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
 *   SPREADSHEET_ID   — jadval ID'si, linkdagi /d/<ID>/edit (majburiy)
 *   GROUP_CHAT_ID    — guruh ID'si, masalan -1001234567890 (majburiy)
 *   WEBAPP_URL       — Mini App manzili (setupBot uchun)
 *   ALLOWED_USER_IDS — vergul bilan Telegram user ID'lar; bo'sh bo'lsa hamma qo'sha oladi
 */

// ===================== Jadval tuzilishi =====================
// Haqiqiy jadvalga moslash uchun faqat shu yerni o'zgartiring.
var SHEET_NAME = 'Hisobot';
var CATEGORIES_SHEET_NAME = 'Kategoriyalar';
var CURRENCY = "so'm";

// Ustunlar tartibi: chapdan o'ngga. Har biri yozuvdan bitta qiymat oladi.
var COLUMNS = [
  { header: 'Sana',            value: function (r) { return r.date; },        format: 'dd.mm.yyyy' },
  { header: 'Tur',             value: function (r) { return r.typeLabel; } },
  { header: 'Kategoriya',      value: function (r) { return r.category; } },
  { header: 'Summa',           value: function (r) { return r.amount; },      format: '#,##0' },
  { header: 'Izoh',            value: function (r) { return r.comment; } },
  { header: 'Kiritdi',         value: function (r) { return r.userName; } },
  { header: 'Telegram ID',     value: function (r) { return r.userId; } },
  { header: 'Kiritilgan vaqt', value: function (r) { return r.createdAt; },   format: 'dd.mm.yyyy hh:mm' },
];

var DEFAULT_CATEGORIES = {
  kirim: ['Telegram', 'Instagram', 'Reklama', "Mijozlardan to'lov", 'Boshqa'],
  chiqim: ['Ish haqi', 'Reklama', 'Ijara', 'Kommunal', 'Transport', 'Boshqa'],
};

var MAX_INIT_DATA_AGE_SEC = 24 * 60 * 60;

// ===================== HTTP =====================

function doGet(e) {
  var action = e && e.parameter && e.parameter.action;
  if (action === 'categories') {
    return json_({ ok: true, categories: readCategories_() });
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

  var category = String(body.category || '').trim();
  var allowed = readCategories_()[type] || [];
  if (allowed.indexOf(category) === -1) throw new Error("Kategoriya noto'g'ri");

  var name = [user.first_name, user.last_name].filter(Boolean).join(' ');
  return {
    date: date,
    type: type,
    typeLabel: type === 'kirim' ? 'Kirim' : 'Chiqim',
    category: category,
    amount: amount,
    comment: String(body.comment || '').trim().slice(0, 300),
    userId: user.id,
    userName: name || (user.username ? '@' + user.username : String(user.id)),
    username: user.username || '',
    createdAt: new Date(),
  };
}

function appendRow_(record) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sheet = getOrCreateSheet_(SHEET_NAME, COLUMNS.map(function (c) { return c.header; }));
    var row = COLUMNS.map(function (c) { return c.value(record); });
    sheet.appendRow(row);
    var last = sheet.getLastRow();
    COLUMNS.forEach(function (c, i) {
      if (c.format) sheet.getRange(last, i + 1).setNumberFormat(c.format);
    });
  } finally {
    lock.releaseLock();
  }
}

// ===================== Kategoriyalar =====================
// "Kategoriyalar" varag'i: A ustuni — Tur (Kirim/Chiqim), B ustuni — Kategoriya.
// Varaq bo'lmasa, standart ro'yxat bilan yaratiladi.

function readCategories_() {
  var sheet = spreadsheet_().getSheetByName(CATEGORIES_SHEET_NAME);
  if (!sheet) return DEFAULT_CATEGORIES;

  var result = { kirim: [], chiqim: [] };
  var rows = sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getValues() : [];
  rows.forEach(function (r) {
    var t = String(r[0]).trim().toLowerCase();
    var name = String(r[1]).trim();
    if (!name) return;
    if (t === 'kirim') result.kirim.push(name);
    else if (t === 'chiqim') result.chiqim.push(name);
  });
  return result;
}

function createCategoriesSheet() {
  var ss = spreadsheet_();
  if (ss.getSheetByName(CATEGORIES_SHEET_NAME)) {
    console.log('"' + CATEGORIES_SHEET_NAME + '" varag\'i allaqachon bor.');
    return;
  }
  var sheet = ss.insertSheet(CATEGORIES_SHEET_NAME);
  var rows = [['Tur', 'Kategoriya']];
  DEFAULT_CATEGORIES.kirim.forEach(function (c) { rows.push(['Kirim', c]); });
  DEFAULT_CATEGORIES.chiqim.forEach(function (c) { rows.push(['Chiqim', c]); });
  sheet.getRange(1, 1, rows.length, 2).setValues(rows);
  sheet.getRange(1, 1, 1, 2).setFontWeight('bold');
  sheet.setFrozenRows(1);
  console.log('"' + CATEGORIES_SHEET_NAME + '" varag\'i yaratildi.');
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
    icon + ' ' + r.typeLabel + ' · ' + escape_(r.category),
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
  return SpreadsheetApp.openById(prop_('SPREADSHEET_ID'));
}

function getOrCreateSheet_(name, headers) {
  var ss = spreadsheet_();
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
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
