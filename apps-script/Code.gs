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
 *   OWNER_ID         — (ixtiyoriy) asosiy admin Telegram ID'si; bo'lmasa DEFAULT_OWNER_ID
 *
 * Kirish huquqi: Mini App'ni faqat asosiy admin va u qo'shgan foydalanuvchilar
 * ocha oladi. Ro'yxat Script Properties'dagi USERS kalitida (JSON) saqlanadi;
 * uni faqat asosiy admin Mini App ichidagi «User qo'shish» oynasidan boshqaradi.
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

var DEFAULT_OWNER_ID = '2139071125';
var USERS_KEY = 'USERS';

// ===================== HTTP =====================

function doGet() {
  return json_({ ok: true, service: 'mio-finance' });
}

/**
 * Barcha so'rovlar POST, tanasida { action, initData, ... }.
 *   init          — kirish huquqi, kategoriyalar (va admin uchun ro'yxat)
 *   submit        — yozuv qo'shish (action berilmasa ham shu)
 *   users.list / users.add / users.remove — faqat asosiy admin
 */
function doPost(e) {
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var user = verifyInitData_(body.initData);
    var access = accessFor_(user);
    var action = body.action || 'submit';

    if (action === 'init') {
      if (!access.allowed) return json_({ ok: true, allowed: false });
      return json_({
        ok: true,
        allowed: true,
        isOwner: access.isOwner,
        categories: readCategories_(),
        users: access.isOwner ? fillMissingNames_() : undefined,
      });
    }

    if (!access.allowed) throw new Error('Sahifa ishlamayapti');

    if (action.indexOf('users.') === 0) {
      if (!access.isOwner) throw new Error('Faqat asosiy admin foydalanuvchi qo\'sha oladi');
      if (action === 'users.list') return json_({ ok: true, users: fillMissingNames_() });
      if (action === 'users.add') return json_({ ok: true, users: addUser_(body.value) });
      if (action === 'users.remove') return json_({ ok: true, users: removeUser_(body.key) });
      throw new Error("Noma'lum amal");
    }

    if (action === 'submit') return json_(submit_(body, user));
    throw new Error("Noma'lum amal");
  } catch (err) {
    console.error(err);
    return json_({ ok: false, error: err.message });
  }
}

function submit_(body, user) {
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

  return { ok: true, warnings: warnings };
}

// ===================== Foydalanuvchilar =====================
// Har bir yozuv: { id: '123' | '', username: 'ali' | '', name: '', addedAt: ISO }
// Username bilan qo'shilgan odam birinchi marta kirganda uning ID'si ham yoziladi.

function ownerId_() {
  return PropertiesService.getScriptProperties().getProperty('OWNER_ID') || DEFAULT_OWNER_ID;
}

function accessFor_(user) {
  var id = String(user.id);
  if (id === ownerId_()) return { allowed: true, isOwner: true };

  var uname = String(user.username || '').toLowerCase();
  var users = loadUsers_();
  for (var i = 0; i < users.length; i++) {
    var u = users[i];
    var byId = u.id && u.id === id;
    var byName = !u.id && u.username && uname && u.username === uname;
    if (byId || byName) {
      var name = [user.first_name, user.last_name].filter(Boolean).join(' ');
      if (!u.id || u.name !== name || (uname && u.username !== uname)) {
        rememberUser_(u.id ? 'id:' + u.id : '@' + u.username, id, uname, name);
      }
      return { allowed: true, isOwner: false };
    }
  }
  return { allowed: false, isOwner: false };
}

function loadUsers_() {
  var raw = PropertiesService.getScriptProperties().getProperty(USERS_KEY);
  try {
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    return [];
  }
}

function saveUsers_(users) {
  PropertiesService.getScriptProperties().setProperty(USERS_KEY, JSON.stringify(users));
}

function withUsersLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var users = loadUsers_();
    var result = fn(users);
    saveUsers_(users);
    return result === undefined ? users : result;
  } finally {
    lock.releaseLock();
  }
}

function userKey_(u) {
  return u.id ? 'id:' + u.id : '@' + u.username;
}

/** value: Telegram ID (raqam) yoki username (@ bilan yoki @siz). */
function addUser_(value) {
  var v = String(value || '').trim();
  var entry;
  if (/^\d{5,15}$/.test(v)) {
    entry = { id: v, username: '', name: '' };
    var info = lookupTelegramUser_(v);
    if (info) {
      entry.name = info.name;
      entry.username = info.username;
    }
  } else {
    var uname = v.replace(/^@/, '').replace(/^https?:\/\/t\.me\//i, '').toLowerCase();
    if (!/^[a-z0-9_]{4,32}$/.test(uname)) {
      throw new Error("Username yoki ID noto'g'ri. Masalan: @username yoki 123456789");
    }
    entry = { id: '', username: uname, name: '' };
  }
  if (entry.id === ownerId_()) throw new Error('Bu asosiy admin, u allaqachon kira oladi');

  return withUsersLock_(function (users) {
    var dup = users.some(function (u) {
      return (entry.id && u.id === entry.id) || (entry.username && u.username === entry.username);
    });
    if (dup) throw new Error("Bu foydalanuvchi ro'yxatda bor");
    entry.addedAt = new Date().toISOString();
    users.push(entry);
  });
}

/**
 * Telegram'dan ism va username'ni ID bo'yicha oladi (getChat).
 * Faqat botga /start bosgan odamlar uchun ishlaydi; aks holda null.
 * Username bo'yicha bunday so'rov Telegram'da yo'q — ism birinchi kirishda yoziladi.
 */
function lookupTelegramUser_(id) {
  try {
    var chat = tgApi_('getChat', { chat_id: id });
    return {
      name: [chat.first_name, chat.last_name].filter(Boolean).join(' '),
      username: String(chat.username || '').toLowerCase(),
    };
  } catch (e) {
    return null;
  }
}

/** ID'si bor, lekin ismi yo'q yozuvlar uchun ismni Telegram'dan to'ldiradi. */
function fillMissingNames_() {
  var users = loadUsers_();
  var found = {};
  users.forEach(function (u) {
    if (u.id && !u.name) {
      var info = lookupTelegramUser_(u.id);
      if (info && info.name) found[u.id] = info;
    }
  });
  if (!Object.keys(found).length) return users;
  return withUsersLock_(function (list) {
    list.forEach(function (u) {
      var info = found[u.id];
      if (info) {
        u.name = info.name;
        if (info.username) u.username = info.username;
      }
    });
  });
}

function removeUser_(key) {
  return withUsersLock_(function (users) {
    for (var i = users.length - 1; i >= 0; i--) {
      if (userKey_(users[i]) === key) users.splice(i, 1);
    }
  });
}

function rememberUser_(key, id, uname, name) {
  withUsersLock_(function (users) {
    users.forEach(function (u) {
      if (userKey_(u) === key) {
        u.id = id;
        if (uname) u.username = uname;
        u.name = name;
      }
    });
  });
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
