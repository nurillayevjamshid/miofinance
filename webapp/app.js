(function () {
  "use strict";

  const CONFIG = window.MIO_CONFIG || {};
  const tg = window.Telegram && window.Telegram.WebApp;
  const inTelegram = !!(tg && tg.initData);

  const $ = (id) => document.getElementById(id);
  const els = {
    loadingView: $("loading-view"),
    blockedView: $("blocked-view"),
    formView: $("form-view"),
    doneView: $("done-view"),
    usersBtn: $("users-btn"),
    segs: document.querySelectorAll(".seg"),
    date: $("date"),
    amount: $("amount"),
    currency: $("currency"),
    category: $("category"),
    categoryLabel: $("category-label"),
    subField: $("subcategory-field"),
    subcategory: $("subcategory"),
    comment: $("comment"),
    error: $("error"),
    doneSummary: $("done-summary"),
    again: $("again"),
    close: $("close"),
    modal: $("users-modal"),
    addForm: $("add-user-form"),
    addInput: $("add-user-input"),
    addBtn: $("add-user-btn"),
    usersError: $("users-error"),
    usersList: $("users-list"),
    themeBtn: $("theme-btn"),
  };

  // Kunduzgi / tungi rejim: avval Telegram'dagi rejim olinadi;
  // tugma bosilsa tanlov shu qurilmada eslab qolinadi.
  const THEME_KEY = "mio-theme";

  if (tg) {
    tg.ready();
    tg.expand();
    if (tg.onEvent) tg.onEvent("themeChanged", applyTheme);
  }
  applyTheme();
  els.themeBtn.addEventListener("click", toggleTheme);

  function savedScheme() {
    try {
      return localStorage.getItem(THEME_KEY);
    } catch (e) {
      return null;
    }
  }

  function applyTheme() {
    const saved = savedScheme();
    const scheme = saved === "dark" || saved === "light" ? saved : tg && tg.colorScheme === "dark" ? "dark" : "light";
    document.documentElement.dataset.scheme = scheme;
    els.themeBtn.setAttribute("aria-label", scheme === "dark" ? "Kunduzgi rejim" : "Tungi rejim");
    if (!tg) return;
    const css = getComputedStyle(document.documentElement);
    const page = css.getPropertyValue("--page").trim();
    const accent = css.getPropertyValue("--accent").trim();
    try {
      if (tg.isVersionAtLeast("6.1")) tg.setBackgroundColor(page);
      if (tg.isVersionAtLeast("6.9")) tg.setHeaderColor(page);
      if (tg.isVersionAtLeast("7.10")) tg.setBottomBarColor(page);
      if (tg.MainButton && tg.MainButton.setParams) tg.MainButton.setParams({ color: accent, text_color: "#ffffff" });
    } catch (e) {
      // eski Telegram versiyalari
    }
  }

  function toggleTheme() {
    const next = document.documentElement.dataset.scheme === "dark" ? "light" : "dark";
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch (e) {
      // localStorage yo'q bo'lsa — faqat shu ochilishda
    }
    applyTheme();
    haptic("selection");
  }

  // Telegram'dan tashqarida yoki sozlanmagan bo'lsa — hech narsa ko'rsatilmaydi.
  if (!inTelegram || !CONFIG.API_URL) {
    showView("blocked");
    return;
  }

  let type = "kirim";
  let categories = { kirim: [], chiqim: [], sub: {} };
  let sending = false;
  let users = [];

  const mainButton = tg.MainButton;
  mainButton.setText("Yuborish");
  mainButton.onClick(submit);

  boot();

  // ---------- API ----------
  async function api(action, data) {
    // text/plain — Apps Script uchun CORS preflight'siz so'rov.
    const res = await fetch(CONFIG.API_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(Object.assign({ action, initData: tg.initData }, data || {})),
    });
    const json = await res.json();
    if (!json.ok) throw new Error(json.error || "Noma'lum xato");
    return json;
  }

  async function boot() {
    let res;
    try {
      res = await api("init");
    } catch (e) {
      showView("blocked");
      return;
    }
    if (!res.allowed) {
      showView("blocked");
      return;
    }
    categories = res.categories || categories;
    if (res.isOwner) {
      users = res.users || [];
      els.usersBtn.hidden = false;
      setupUsers();
    }
    setupForm();
    showView("form");
  }

  function showView(name) {
    els.loadingView.hidden = name !== "loading";
    els.blockedView.hidden = name !== "blocked";
    els.formView.hidden = name !== "form";
    els.doneView.hidden = name !== "done";
    if (inTelegram) {
      if (name === "form" && els.modal.hidden) tg.MainButton.show();
      else tg.MainButton.hide();
    }
  }

  // ---------- Form ----------
  function setupForm() {
    els.currency.textContent = CONFIG.CURRENCY || "";
    els.date.value = todayISO();
    renderCategories();

    els.segs.forEach((btn) =>
      btn.addEventListener("click", () => {
        setType(btn.dataset.type);
        haptic("selection");
      })
    );
    els.amount.addEventListener("input", () => {
      const digits = els.amount.value.replace(/\D/g, "").replace(/^0+(?=\d)/, "").slice(0, 15);
      els.amount.value = formatNumber(digits);
      clearInvalid(els.amount);
    });
    els.category.addEventListener("change", () => {
      clearInvalid(els.category);
      renderSubcategories();
    });
    els.date.addEventListener("change", () => clearInvalid(els.date));
    els.subcategory.addEventListener("change", () => clearInvalid(els.subcategory));
    els.again.addEventListener("click", resetForm);
    els.close.addEventListener("click", () => tg.close());
  }

  function setType(next) {
    type = next;
    els.segs.forEach((b) => b.setAttribute("aria-checked", String(b.dataset.type === type)));
    els.categoryLabel.textContent = type === "kirim" ? "Kirim turi" : "Chiqim kategoriyasi";
    renderCategories();
  }

  // Option matni chiroyli (trim), qiymati esa jadvaldagidek aynan.
  function fillSelect(select, list, placeholderText) {
    const prev = select.value;
    select.innerHTML = "";
    select.add(new Option(placeholderText, ""));
    list.forEach((name) => select.add(new Option(name.trim(), name)));
    select.value = list.includes(prev) ? prev : "";
    select.options[0].disabled = true;
  }

  function renderCategories() {
    fillSelect(els.category, categories[type] || [], "Tanlang…");
    renderSubcategories();
  }

  function renderSubcategories() {
    const subs = type === "chiqim" ? (categories.sub || {})[els.category.value] || [] : [];
    els.subField.hidden = subs.length === 0;
    fillSelect(els.subcategory, subs, "Tanlang…");
    clearInvalid(els.subcategory);
  }

  async function submit() {
    if (sending || !els.modal.hidden) return;
    hideError();

    const amount = Number(els.amount.value.replace(/\D/g, ""));
    const payload = {
      date: els.date.value,
      type,
      category: els.category.value,
      subcategory: els.subField.hidden ? "" : els.subcategory.value,
      amount,
      comment: els.comment.value.trim(),
    };

    const bad = [];
    if (!payload.date) bad.push(els.date);
    if (!amount) bad.push(els.amount);
    if (!payload.category) bad.push(els.category);
    if (!els.subField.hidden && !payload.subcategory) bad.push(els.subcategory);
    if (bad.length) {
      bad.forEach((el) => el.classList.add("invalid"));
      showError(
        els.subField.hidden
          ? "Sana, summa va kategoriyani to'ldiring."
          : "Sana, summa, kategoriya va podkategoriyani to'ldiring."
      );
      haptic("error");
      return;
    }

    setSending(true);
    try {
      await api("submit", payload);
      haptic("success");
      showDone(payload);
    } catch (e) {
      showError("Yuborilmadi: " + e.message);
      haptic("error");
    } finally {
      setSending(false);
    }
  }

  function setSending(on) {
    sending = on;
    on ? mainButton.showProgress(false) : mainButton.hideProgress();
    on ? mainButton.disable() : mainButton.enable();
  }

  function showDone(p) {
    els.doneSummary.textContent =
      (p.type === "kirim" ? "Kirim" : "Chiqim") + " · " + p.category.trim() +
      (p.subcategory ? " › " + p.subcategory.trim() : "") + "\n" +
      formatNumber(String(p.amount)) + " " + (CONFIG.CURRENCY || "") + "\n" +
      p.date.split("-").reverse().join(".");
    showView("done");
  }

  function resetForm() {
    els.amount.value = "";
    els.comment.value = "";
    els.category.value = "";
    renderSubcategories();
    els.date.value = todayISO();
    hideError();
    showView("form");
  }

  // ---------- Users (faqat asosiy admin) ----------
  function setupUsers() {
    els.usersBtn.addEventListener("click", openUsers);
    els.modal.querySelectorAll("[data-close]").forEach((el) => el.addEventListener("click", closeUsers));
    els.addForm.addEventListener("submit", (e) => {
      e.preventDefault();
      addUser();
    });
    els.addInput.addEventListener("input", () => {
      els.usersError.hidden = true;
      clearInvalid(els.addInput);
    });
    renderUsers();
  }

  async function openUsers() {
    els.modal.hidden = false;
    tg.MainButton.hide();
    els.usersError.hidden = true;
    haptic("selection");
    try {
      users = (await api("users.list")).users || [];
      renderUsers();
    } catch (e) {
      showUsersError(e.message);
    }
  }

  function closeUsers() {
    els.modal.hidden = true;
    els.addInput.blur();
    if (!els.formView.hidden) tg.MainButton.show();
  }

  async function addUser() {
    const value = els.addInput.value.trim();
    if (!value) {
      els.addInput.classList.add("invalid");
      els.addInput.focus();
      return;
    }
    els.addBtn.disabled = true;
    els.usersError.hidden = true;
    try {
      users = (await api("users.add", { value })).users || [];
      els.addInput.value = "";
      renderUsers();
      haptic("success");
    } catch (e) {
      els.addInput.classList.add("invalid");
      showUsersError(e.message);
      haptic("error");
    } finally {
      els.addBtn.disabled = false;
    }
  }

  function removeUser(u) {
    const label = userTitle(u);
    confirmAsync("«" + label + "» ro'yxatdan chiqarilsinmi? U Mini App'ni ocha olmay qoladi.").then(async (yes) => {
      if (!yes) return;
      try {
        users = (await api("users.remove", { key: userKey(u) })).users || [];
        renderUsers();
        haptic("success");
      } catch (e) {
        showUsersError(e.message);
      }
    });
  }

  // Har bir qator: tepada nik (ism), pastida avval @username, keyin ID.
  function renderUsers() {
    els.usersList.innerHTML = "";
    const me = (tg.initDataUnsafe && tg.initDataUnsafe.user) || {};
    const owner = {
      id: me.id ? String(me.id) : "",
      username: me.username || "",
      name: [me.first_name, me.last_name].filter(Boolean).join(" "),
    };
    els.usersList.appendChild(
      userRow({ title: userTitle(owner), sub: userSub(owner, ["asosiy admin"]), owner: true })
    );
    users.forEach((u) => {
      els.usersList.appendChild(
        userRow({ title: userTitle(u), sub: userSub(u, u.id ? [] : ["hali kirmagan"]), user: u })
      );
    });
  }

  function userSub(u, extra) {
    const title = userTitle(u);
    const parts = [];
    if (u.username && title !== "@" + u.username) parts.push("@" + u.username);
    if (u.id && title !== "ID " + u.id) parts.push("ID " + u.id);
    return parts.concat(extra || []).join(" · ");
  }

  function userRow({ title, sub, owner, user }) {
    const li = document.createElement("li");
    const avatar = document.createElement("div");
    avatar.className = "avatar c" + avatarColor(owner ? (tg.initDataUnsafe && tg.initDataUnsafe.user) || {} : user);
    avatar.textContent = (title.replace(/^@/, "")[0] || "?").toUpperCase();
    const text = document.createElement("div");
    text.className = "user-text";
    const t = document.createElement("div");
    t.className = "user-title";
    t.textContent = title;
    const s = document.createElement("div");
    s.className = "user-sub";
    s.textContent = sub;
    text.append(t, s);
    li.append(avatar, text);
    if (user) {
      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "remove-btn";
      rm.textContent = "Chiqarish";
      rm.addEventListener("click", () => removeUser(user));
      li.append(rm);
    }
    return li;
  }

  // Telegram'dagidek: avatar rangi ID'ga qarab (7 ta rangdan biri).
  function avatarColor(u) {
    if (u && u.id) return Number(String(u.id).slice(-6)) % 7;
    let h = 0;
    for (const ch of (u && u.username) || "") h = (h * 31 + ch.charCodeAt(0)) % 7;
    return h;
  }

  function userTitle(u) {
    return u.name || (u.username ? "@" + u.username : u.id ? "ID " + u.id : "Siz");
  }

  function userKey(u) {
    return u.id ? "id:" + u.id : "@" + u.username;
  }

  function showUsersError(msg) {
    els.usersError.textContent = msg;
    els.usersError.hidden = false;
  }

  function confirmAsync(message) {
    return new Promise((resolve) => {
      if (tg.showConfirm) {
        try {
          tg.showConfirm(message, (ok) => resolve(!!ok));
          return;
        } catch (e) {
          // eski Telegram versiyalari
        }
      }
      resolve(window.confirm(message));
    });
  }

  // ---------- Helpers ----------
  function todayISO() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }

  function formatNumber(digits) {
    return digits.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  }

  function showError(msg) {
    els.error.textContent = msg;
    els.error.hidden = false;
  }
  function hideError() {
    els.error.hidden = true;
  }
  function clearInvalid(el) {
    el.classList.remove("invalid");
  }
  function haptic(kind) {
    if (!tg.HapticFeedback) return;
    if (kind === "selection") tg.HapticFeedback.selectionChanged();
    else tg.HapticFeedback.notificationOccurred(kind);
  }
})();
