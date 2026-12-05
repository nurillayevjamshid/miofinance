(function () {
  "use strict";

  const CONFIG = window.MIO_CONFIG || {};
  const tg = window.Telegram && window.Telegram.WebApp;
  const inTelegram = !!(tg && tg.initData);
  const CACHE_KEY = "mio_categories_v2";

  const $ = (id) => document.getElementById(id);
  const els = {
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
    notice: $("notice"),
    submit: $("submit"),
    formView: $("form-view"),
    doneView: $("done-view"),
    doneSummary: $("done-summary"),
    again: $("again"),
    close: $("close"),
  };

  let type = "kirim";
  let categories = loadCachedCategories() || CONFIG.DEFAULT_CATEGORIES || { kirim: [], chiqim: [], sub: {} };
  let sending = false;

  // ---------- Telegram ----------
  if (tg) {
    tg.ready();
    tg.expand();
  }

  const mainButton = inTelegram ? tg.MainButton : null;
  if (mainButton) {
    mainButton.setText("Yuborish");
    mainButton.onClick(submit);
    mainButton.show();
  } else {
    els.submit.hidden = false;
    els.submit.addEventListener("click", submit);
    showNotice("Bu sahifa Telegram bot ichida ochilishi kerak. Brauzerda faqat ko'rinishini tekshirish mumkin.");
  }

  // ---------- Init ----------
  els.currency.textContent = CONFIG.CURRENCY || "";
  els.date.value = todayISO();
  renderCategories();
  refreshCategories();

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
  els.close.addEventListener("click", () => (tg ? tg.close() : resetForm()));

  // ---------- Categories ----------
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
  }

  function renderCategories() {
    fillSelect(els.category, categories[type] || [], "Tanlang…");
    els.category.options[0].disabled = true;
    renderSubcategories();
  }

  function renderSubcategories() {
    const subs = type === "chiqim" ? (categories.sub || {})[els.category.value] || [] : [];
    els.subField.hidden = subs.length === 0;
    fillSelect(els.subcategory, subs, "Tanlang…");
    els.subcategory.options[0].disabled = true;
    clearInvalid(els.subcategory);
  }

  async function refreshCategories() {
    if (!CONFIG.API_URL) return;
    try {
      const res = await fetch(CONFIG.API_URL + "?action=categories");
      const data = await res.json();
      if (data && data.ok && data.categories) {
        categories = data.categories;
        localStorage.setItem(CACHE_KEY, JSON.stringify(categories));
        renderCategories();
      }
    } catch (e) {
      // Tarmoq xatosi bo'lsa, keshdagi yoki standart ro'yxat qoladi.
    }
  }

  function loadCachedCategories() {
    try {
      return JSON.parse(localStorage.getItem(CACHE_KEY));
    } catch (e) {
      return null;
    }
  }

  // ---------- Submit ----------
  async function submit() {
    if (sending) return;
    hideError();

    const amount = Number(els.amount.value.replace(/\D/g, ""));
    const payload = {
      date: els.date.value,
      type,
      category: els.category.value,
      subcategory: els.subField.hidden ? "" : els.subcategory.value,
      amount,
      comment: els.comment.value.trim(),
      initData: inTelegram ? tg.initData : "",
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
    if (!CONFIG.API_URL) {
      showError("API_URL sozlanmagan (webapp/config.js).");
      return;
    }
    if (!inTelegram) {
      showError("Yuborish faqat Telegram ichida ishlaydi.");
      return;
    }

    setSending(true);
    try {
      // text/plain — Apps Script uchun CORS preflight'siz so'rov.
      const res = await fetch(CONFIG.API_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || "Noma'lum xato");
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
    if (mainButton) {
      on ? mainButton.showProgress(false) : mainButton.hideProgress();
      on ? mainButton.disable() : mainButton.enable();
    } else {
      els.submit.disabled = on;
      els.submit.textContent = on ? "Yuborilmoqda…" : "Yuborish";
    }
  }

  function showDone(p) {
    els.doneSummary.textContent =
      (p.type === "kirim" ? "Kirim" : "Chiqim") + " · " + p.category.trim() +
      (p.subcategory ? " › " + p.subcategory.trim() : "") + "\n" +
      formatNumber(String(p.amount)) + " " + (CONFIG.CURRENCY || "") + "\n" +
      p.date.split("-").reverse().join(".");
    els.formView.hidden = true;
    els.doneView.hidden = false;
    if (mainButton) mainButton.hide();
  }

  function resetForm() {
    els.amount.value = "";
    els.comment.value = "";
    els.category.value = "";
    renderSubcategories();
    els.date.value = todayISO();
    hideError();
    els.doneView.hidden = true;
    els.formView.hidden = false;
    if (mainButton) mainButton.show();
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
  function showNotice(msg) {
    els.notice.textContent = msg;
    els.notice.hidden = false;
  }
  function clearInvalid(el) {
    el.classList.remove("invalid");
  }
  function haptic(kind) {
    if (!tg || !tg.HapticFeedback) return;
    if (kind === "selection") tg.HapticFeedback.selectionChanged();
    else tg.HapticFeedback.notificationOccurred(kind);
  }
})();
