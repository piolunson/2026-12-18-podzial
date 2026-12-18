(function (root) {
  "use strict";

  var KEY = "podzial-v1";
  var MAX_PEOPLE = 20;
  var MAX_ITEMS = 100;
  var MAX_GROSZE = 99999999;

  function uid(prefix) {
    var bytes = new Uint8Array(8);
    if (root.crypto && root.crypto.getRandomValues) root.crypto.getRandomValues(bytes);
    else for (var i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    var s = prefix;
    for (var j = 0; j < bytes.length; j++) s += bytes[j].toString(16).padStart(2, "0");
    return s;
  }

  function normName(value) {
    return String(value || "").trim().replace(/\s+/g, " ").slice(0, 40);
  }

  function parseMoney(raw) {
    if (typeof raw !== "string") return null;
    var t = raw.trim().replace(/\u00a0/g, "").replace(/\s/g, "").replace(",", ".");
    if (!t || !/^\d+(\.\d{0,2})?$/.test(t)) return null;
    var parts = t.split(".");
    var z = parts[0];
    var g = parts[1] || "";
    if (z.length > 8) return null;
    var grosze = Number(z) * 100 + Number((g + "00").slice(0, 2));
    if (!Number.isSafeInteger(grosze) || grosze > MAX_GROSZE) return null;
    return grosze;
  }

  function formatMoney(grosze) {
    var neg = grosze < 0;
    var abs = Math.abs(grosze);
    var z = Math.floor(abs / 100);
    var g = abs % 100;
    var body = String(z).replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0") + "," + String(g).padStart(2, "0");
    return (neg ? "\u2212" : "") + body + "\u00a0zł";
  }

  function percentOf(grosze, percent) {
    return Number((BigInt(grosze) * BigInt(percent) + 50n) / 100n);
  }

  function splitEven(total, ids) {
    var out = {};
    if (!ids.length) return out;
    var base = Math.floor(total / ids.length);
    var rem = total - base * ids.length;
    ids.forEach(function (id, index) {
      out[id] = base + (index < rem ? 1 : 0);
    });
    return out;
  }

  function splitProportional(total, weights) {
    var ids = Object.keys(weights);
    var sum = ids.reduce(function (acc, id) { return acc + BigInt(weights[id]); }, 0n);
    if (sum <= 0n) return splitEven(total, ids);
    var T = BigInt(total);
    var rows = ids.map(function (id) {
      var prod = T * BigInt(weights[id]);
      return { id: id, floor: prod / sum, rem: prod % sum };
    });
    var used = rows.reduce(function (acc, row) { return acc + row.floor; }, 0n);
    var left = T - used;
    rows.sort(function (a, b) {
      if (a.rem === b.rem) return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      return a.rem > b.rem ? -1 : 1;
    });
    var out = {};
    rows.forEach(function (row) {
      var add = 0n;
      if (left > 0n) { add = 1n; left -= 1n; }
      out[row.id] = Number(row.floor + add);
    });
    return out;
  }

  function roundSharesToZloty(pay) {
    var ids = Object.keys(pay);
    var out = {};
    if (!ids.length) return out;
    var total = ids.reduce(function (acc, id) { return acc + pay[id]; }, 0);
    var target = Math.round(total / 100);
    var rows = ids.map(function (id) {
      return { id: id, z: Math.floor(pay[id] / 100), rem: pay[id] % 100 };
    });
    var left = target - rows.reduce(function (acc, row) { return acc + row.z; }, 0);
    rows.sort(function (a, b) {
      return b.rem - a.rem || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    });
    var guard = 0;
    while (left > 0 && guard < ids.length * 4) {
      rows[guard % rows.length].z += 1;
      left -= 1;
      guard += 1;
    }
    if (left < 0) {
      rows.sort(function (a, b) {
        return a.rem - b.rem || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
      });
      guard = 0;
      while (left < 0 && guard < ids.length * 8) {
        var row = rows[guard % rows.length];
        if (row.z > 0) { row.z -= 1; left += 1; }
        guard += 1;
      }
    }
    rows.forEach(function (row) { out[row.id] = row.z * 100; });
    return out;
  }

  function compute(state) {
    var people = state.people || [];
    var known = {};
    people.forEach(function (p) { known[p.id] = p; });
    var foodBy = {};
    people.forEach(function (p) { foodBy[p.id] = 0; });
    var foodTotal = 0;
    var warnings = [];

    (state.items || []).forEach(function (item) {
      var who = people.map(function (p) { return p.id; }).filter(function (id) {
        return item.who && item.who.indexOf(id) !== -1;
      });
      if (!who.length) {
        warnings.push("Pozycja „" + item.name + "” nie ma osób i nie weszła do sumy.");
        return;
      }
      var parts = splitEven(item.grosze, who);
      who.forEach(function (id) { foodBy[id] += parts[id]; });
      foodTotal += item.grosze;
    });

    var tipTotal = 0;
    var tipError = "";
    if (state.tipMode === "percent") {
      var pct = state.tipPercent;
      if (!Number.isInteger(pct) || pct < 0 || pct > 100) {
        tipError = "Podaj procent od 0 do 100.";
      } else {
        tipTotal = percentOf(foodTotal, pct);
      }
    } else if (state.tipMode === "amount") {
      if (String(state.tipAmount || "").trim() === "") {
        tipTotal = 0;
      } else {
        var parsed = parseMoney(String(state.tipAmount));
        if (parsed === null) tipError = "Kwota napiwku: użyj formatu 10 lub 10,50.";
        else tipTotal = parsed;
      }
    }

    var tipBy = {};
    people.forEach(function (p) { tipBy[p.id] = 0; });
    if (tipTotal > 0 && people.length) {
      var weights = {};
      var anyFood = false;
      people.forEach(function (p) {
        weights[p.id] = foodBy[p.id];
        if (foodBy[p.id] > 0) anyFood = true;
      });
      if (!anyFood) people.forEach(function (p) { weights[p.id] = 1; });
      tipBy = splitProportional(tipTotal, weights);
    }

    var pay = {};
    people.forEach(function (p) { pay[p.id] = foodBy[p.id] + (tipBy[p.id] || 0); });
    var exactTotal = foodTotal + tipTotal;
    var settleTotal = exactTotal;
    var roundingDiff = 0;
    if (state.roundZloty && people.length) {
      pay = roundSharesToZloty(pay);
      settleTotal = Object.keys(pay).reduce(function (acc, id) { return acc + pay[id]; }, 0);
      roundingDiff = settleTotal - exactTotal;
    }

    var payerId = known[state.payerId] ? state.payerId : "";
    var shares = people.map(function (p) {
      return {
        id: p.id,
        name: p.name,
        food: foodBy[p.id],
        tip: tipBy[p.id] || 0,
        pay: pay[p.id] || 0,
        payer: p.id === payerId
      };
    });
    var transfers = [];
    if (payerId) {
      shares.forEach(function (s) {
        if (s.id !== payerId && s.pay > 0) {
          transfers.push({
            fromId: s.id,
            fromName: s.name,
            toId: payerId,
            toName: known[payerId].name,
            amount: s.pay
          });
        }
      });
    }

    return {
      warnings: warnings,
      tipError: tipError,
      foodTotal: foodTotal,
      tipTotal: tipTotal,
      exactTotal: exactTotal,
      settleTotal: settleTotal,
      roundingDiff: roundingDiff,
      shares: shares,
      transfers: transfers,
      payerId: payerId
    };
  }

  function exampleState() {
    return {
      people: [
        { id: "anna", name: "Anna" },
        { id: "bartek", name: "Bartek" },
        { id: "celina", name: "Celina" }
      ],
      items: [
        { id: "pizza", name: "Pizza", grosze: 6400, who: ["anna", "bartek", "celina"] },
        { id: "wino", name: "Wino", grosze: 4800, who: ["anna", "bartek"] },
        { id: "kawa", name: "Kawa", grosze: 1400, who: ["celina"] }
      ],
      tipMode: "percent",
      tipPercent: 10,
      tipAmount: "",
      roundZloty: false,
      payerId: "anna"
    };
  }

  var api = {
    parseMoney: parseMoney,
    formatMoney: formatMoney,
    percentOf: percentOf,
    splitEven: splitEven,
    splitProportional: splitProportional,
    roundSharesToZloty: roundSharesToZloty,
    compute: compute,
    exampleState: exampleState
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.Podzial = api;

  if (typeof document === "undefined") return;

  var state = emptyState();
  var picked = new Set();
  var copyTimer = 0;

  function emptyState() {
    return {
      people: [],
      items: [],
      tipMode: "none",
      tipPercent: 10,
      tipAmount: "",
      roundZloty: false,
      payerId: ""
    };
  }

  function $(id) { return document.getElementById(id); }

  function setError(id, message) {
    var el = $(id);
    el.textContent = message || "";
  }

  function validId(id) {
    return typeof id === "string" && /^[a-zA-Z0-9_-]{1,40}$/.test(id);
  }

  function sanitize(data) {
    var next = emptyState();
    var seen = {};
    if (!data || typeof data !== "object") return next;
    (Array.isArray(data.people) ? data.people : []).forEach(function (p) {
      if (next.people.length >= MAX_PEOPLE) return;
      if (!p || !validId(p.id)) return;
      var name = normName(p.name);
      if (!name || seen[name.toLowerCase()]) return;
      seen[name.toLowerCase()] = true;
      next.people.push({ id: p.id, name: name });
    });
    var ids = {};
    next.people.forEach(function (p) { ids[p.id] = true; });
    (Array.isArray(data.items) ? data.items : []).forEach(function (item) {
      if (next.items.length >= MAX_ITEMS) return;
      if (!item || !validId(item.id)) return;
      if (!Number.isInteger(item.grosze) || item.grosze < 1 || item.grosze > MAX_GROSZE) return;
      var name = normName(item.name).slice(0, 80) || "Pozycja";
      var who = Array.isArray(item.who) ? item.who.filter(function (id) { return ids[id]; }) : [];
      next.items.push({ id: item.id, name: name, grosze: item.grosze, who: who });
    });
    if (data.tipMode === "percent" || data.tipMode === "amount" || data.tipMode === "none") {
      next.tipMode = data.tipMode;
    }
    if (Number.isInteger(data.tipPercent) && data.tipPercent >= 0 && data.tipPercent <= 100) {
      next.tipPercent = data.tipPercent;
    }
    if (typeof data.tipAmount === "string") next.tipAmount = data.tipAmount.slice(0, 20);
    next.roundZloty = Boolean(data.roundZloty);
    if (ids[data.payerId]) next.payerId = data.payerId;
    return next;
  }

  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return emptyState();
      return sanitize(JSON.parse(raw));
    } catch (err) {
      return emptyState();
    }
  }

  function save() {
    var warn = $("save-warn");
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
      if (warn) warn.hidden = true;
    } catch (err) {
      if (warn) warn.hidden = false;
    }
  }

  function peopleCount(n) {
    if (n === 1) return "1 osoba";
    var mod10 = n % 10;
    var mod100 = n % 100;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return n + " osoby";
    return n + " osób";
  }

  function personName(id) {
    var found = state.people.find(function (p) { return p.id === id; });
    return found ? found.name : "";
  }

  function renderPeople() {
    var list = $("people");
    list.replaceChildren();
    state.people.forEach(function (p) {
      var li = document.createElement("li");
      var name = document.createElement("span");
      name.textContent = p.name;
      var btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = "Usuń";
      btn.setAttribute("aria-label", "Usuń osobę " + p.name);
      btn.addEventListener("click", function () { removePerson(p.id); });
      li.append(name, btn);
      list.appendChild(li);
    });
    $("people-empty").hidden = state.people.length > 0;
  }

  function renderAssignees() {
    var box = $("assignees");
    box.replaceChildren();
    if (!state.people.length) {
      var hint = document.createElement("p");
      hint.className = "hint";
      hint.textContent = "Najpierw dodaj osoby.";
      box.appendChild(hint);
      return;
    }
    state.people.forEach(function (p) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = p.name;
      btn.setAttribute("aria-pressed", picked.has(p.id) ? "true" : "false");
      btn.addEventListener("click", function () {
        if (picked.has(p.id)) picked.delete(p.id);
        else picked.add(p.id);
        btn.setAttribute("aria-pressed", picked.has(p.id) ? "true" : "false");
      });
      box.appendChild(btn);
    });
  }

  function renderItems() {
    var list = $("items");
    list.replaceChildren();
    state.items.forEach(function (item) {
      var li = document.createElement("li");
      var wrap = document.createElement("div");
      var name = document.createElement("p");
      name.className = "name";
      name.textContent = item.name;
      var meta = document.createElement("p");
      meta.className = "meta";
      var names = item.who.map(personName).filter(Boolean);
      meta.textContent = names.length ? names.join(", ") : "Brak osób";
      wrap.append(name, meta);
      var price = document.createElement("p");
      price.className = "price";
      price.textContent = formatMoney(item.grosze);
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "remove";
      btn.textContent = "Usuń";
      btn.setAttribute("aria-label", "Usuń pozycję " + item.name);
      btn.addEventListener("click", function () { removeItem(item.id); });
      li.append(wrap, price, btn);
      list.appendChild(li);
    });
    $("items-empty").hidden = state.items.length > 0;
    $("clear").disabled = state.items.length === 0 && state.tipMode === "none" && !state.tipAmount && !state.roundZloty;
  }

  function renderPayer() {
    var select = $("payer");
    var sig = state.people.map(function (p) { return p.id + ":" + p.name; }).join("|");
    if (select.dataset.sig !== sig) {
      select.dataset.sig = sig;
      select.replaceChildren();
      var empty = document.createElement("option");
      empty.value = "";
      empty.textContent = "Nikt — pokaż tylko udziały";
      select.appendChild(empty);
      state.people.forEach(function (p) {
        var opt = document.createElement("option");
        opt.value = p.id;
        opt.textContent = p.name;
        select.appendChild(opt);
      });
    }
    var ok = state.people.some(function (p) { return p.id === state.payerId; });
    select.value = ok ? state.payerId : "";
    state.payerId = select.value;
  }

  function syncControls() {
    var mode = document.querySelector('input[name="tip-mode"][value="' + state.tipMode + '"]');
    if (mode) mode.checked = true;
    var percent = $("tip-percent");
    var amount = $("tip-amount");
    if (document.activeElement !== percent) percent.value = String(state.tipPercent);
    if (document.activeElement !== amount) amount.value = state.tipAmount;
    $("round-zloty").checked = state.roundZloty;
    $("tip-percent-field").hidden = state.tipMode !== "percent";
    $("tip-amount-field").hidden = state.tipMode !== "amount";
  }

  function stat(label, value) {
    var div = document.createElement("div");
    var p = document.createElement("p");
    p.textContent = label;
    var strong = document.createElement("strong");
    strong.textContent = value;
    div.append(p, strong);
    return div;
  }

  function summaryText(result) {
    var lines = ["Podział rachunku"];
    state.items.forEach(function (item) {
      var names = item.who.map(personName).filter(Boolean).join(", ") || "brak osób";
      lines.push(item.name + " — " + formatMoney(item.grosze) + " (" + names + ")");
    });
    lines.push("Dania: " + formatMoney(result.foodTotal));
    lines.push("Napiwek: " + formatMoney(result.tipTotal));
    lines.push("Razem: " + formatMoney(result.exactTotal));
    if (state.roundZloty) lines.push("Do rozliczenia po zaokrągleniu: " + formatMoney(result.settleTotal));
    result.shares.forEach(function (s) {
      if (result.payerId && s.payer) {
        var back = result.transfers.reduce(function (acc, t) { return acc + t.amount; }, 0);
        lines.push(s.name + " pokrywa rachunek i dostaje z powrotem " + formatMoney(back) + ".");
      } else if (result.payerId && s.pay > 0) {
        lines.push(s.name + " → " + personName(result.payerId) + ": " + formatMoney(s.pay));
      } else {
        lines.push(s.name + ": " + formatMoney(s.pay) + ".");
      }
    });
    return lines.join("\n");
  }

  function renderResults() {
    var result = compute(state);
    setError("tip-error", result.tipError);
    var stats = $("stats");
    stats.replaceChildren(
      stat("Dania", formatMoney(result.foodTotal)),
      stat("Napiwek", formatMoney(result.tipTotal)),
      stat(state.roundZloty ? "Po zaokrągleniu" : "Razem", formatMoney(state.roundZloty ? result.settleTotal : result.exactTotal))
    );
    var oldNote = document.getElementById("round-note");
    if (oldNote) oldNote.remove();
    var oldWarn = document.getElementById("warn-note");
    if (oldWarn) oldWarn.remove();
    if (state.roundZloty && state.people.length) {
      var note = document.createElement("p");
      note.id = "round-note";
      note.className = "note";
      if (result.roundingDiff === 0) note.textContent = "Pełne złote, suma bez zmian.";
      else if (result.roundingDiff > 0) note.textContent = "Po zaokrągleniu suma jest wyższa o " + formatMoney(result.roundingDiff) + ".";
      else note.textContent = "Po zaokrągleniu suma jest niższa o " + formatMoney(Math.abs(result.roundingDiff)) + ".";
      stats.after(note);
    }
    if (result.warnings.length) {
      var warn = document.createElement("p");
      warn.id = "warn-note";
      warn.className = "error";
      warn.textContent = result.warnings.join(" ");
      stats.after(warn);
    }
    var list = $("shares");
    list.replaceChildren();
    result.shares.forEach(function (s) {
      var li = document.createElement("li");
      var h = document.createElement("h3");
      h.textContent = s.name;
      var food = document.createElement("p");
      food.textContent = "Dania " + formatMoney(s.food) + " · napiwek " + formatMoney(s.tip);
      var pay = document.createElement("p");
      pay.className = "pay";
      pay.textContent = "Płaci " + formatMoney(s.pay);
      li.append(h, food, pay);
      if (result.payerId && s.payer) {
        var back = result.transfers.reduce(function (acc, t) { return acc + t.amount; }, 0);
        var line = document.createElement("p");
        line.textContent = back > 0
          ? "Pokrywa rachunek. Dostaje z powrotem " + formatMoney(back) + "."
          : "Pokrywa rachunek. Nikt nic nie oddaje.";
        li.appendChild(line);
      } else if (result.payerId) {
        var line2 = document.createElement("p");
        line2.textContent = s.pay > 0
          ? "Przelew dla: " + personName(result.payerId) + " — " + formatMoney(s.pay) + "."
          : "Nic nie oddaje.";
        li.appendChild(line2);
      }
      list.appendChild(li);
    });
    var hasBill = state.items.length > 0 || result.tipTotal > 0;
    $("sum-empty").hidden = hasBill && state.people.length > 0;
    $("copy").disabled = !(hasBill && state.people.length);
    $("copy").dataset.text = summaryText(result);
    var dock = $("dock");
    dock.hidden = !(hasBill && state.people.length);
    $("dock-total").textContent = formatMoney(state.roundZloty ? result.settleTotal : result.exactTotal);
    $("dock-label").textContent = "Razem · " + peopleCount(state.people.length);
    $("add-item").disabled = state.people.length === 0;
  }

  function render() {
    renderPeople();
    renderAssignees();
    renderItems();
    renderPayer();
    syncControls();
    renderResults();
    save();
  }

  function addPerson(name) {
    var clean = normName(name);
    if (!clean) return "Podaj imię.";
    if (clean.length > 40) return "Imię jest za długie.";
    if (state.people.length >= MAX_PEOPLE) return "Maksimum 20 osób.";
    var key = clean.toLowerCase();
    if (state.people.some(function (p) { return p.name.toLowerCase() === key; })) return "Taka osoba już jest.";
    var person = { id: uid("p"), name: clean };
    state.people.push(person);
    picked.add(person.id);
    return "";
  }

  function removePerson(id) {
    state.people = state.people.filter(function (p) { return p.id !== id; });
    picked.delete(id);
    state.items.forEach(function (item) {
      item.who = item.who.filter(function (whoId) { return whoId !== id; });
    });
    state.items = state.items.filter(function (item) { return item.who.length > 0; });
    if (state.payerId === id) state.payerId = "";
    render();
  }

  function addItem(name, amountRaw) {
    if (!state.people.length) return "Najpierw dodaj osoby.";
    if (state.items.length >= MAX_ITEMS) return "Maksimum 100 pozycji.";
    var grosze = parseMoney(amountRaw);
    if (grosze === null) return "Podaj kwotę, na przykład 12,50.";
    if (grosze <= 0) return "Kwota musi być większa od zera.";
    var who = state.people.map(function (p) { return p.id; }).filter(function (id) { return picked.has(id); });
    if (!who.length) return "Wybierz co najmniej jedną osobę.";
    var clean = normName(name).slice(0, 80) || "Pozycja";
    state.items.push({ id: uid("i"), name: clean, grosze: grosze, who: who });
    return "";
  }

  function removeItem(id) {
    state.items = state.items.filter(function (item) { return item.id !== id; });
    render();
  }

  function readPercent() {
    var raw = $("tip-percent").value.trim();
    if (!/^\d{1,3}$/.test(raw)) return null;
    var n = Number(raw);
    if (n > 100) return null;
    return n;
  }

  function updateNet() {
    $("net").hidden = navigator.onLine;
  }

  function mount() {
    state = load();
    state.people.forEach(function (p) { picked.add(p.id); });
    $("person-form").addEventListener("submit", function (event) {
      event.preventDefault();
      var input = $("person-name");
      var message = addPerson(input.value);
      setError("person-error", message);
      if (!message) {
        input.value = "";
        render();
        input.focus();
      }
    });
    $("item-form").addEventListener("submit", function (event) {
      event.preventDefault();
      var message = addItem($("item-name").value, $("item-amount").value);
      setError("item-error", message);
      if (!message) {
        $("item-name").value = "";
        $("item-amount").value = "";
        render();
        $("item-name").focus();
      }
    });
    $("pick-all").addEventListener("click", function () {
      state.people.forEach(function (p) { picked.add(p.id); });
      renderAssignees();
    });
    $("pick-none").addEventListener("click", function () {
      picked.clear();
      renderAssignees();
    });
    document.querySelectorAll('input[name="tip-mode"]').forEach(function (input) {
      input.addEventListener("change", function () {
        if (!input.checked) return;
        state.tipMode = input.value;
        render();
      });
    });
    $("tip-percent").addEventListener("input", function () {
      var n = readPercent();
      if (n === null) {
        setError("tip-error", "Podaj procent od 0 do 100.");
        return;
      }
      state.tipPercent = n;
      renderResults();
      save();
    });
    $("tip-amount").addEventListener("input", function () {
      state.tipAmount = $("tip-amount").value.slice(0, 20);
      renderResults();
      save();
    });
    $("round-zloty").addEventListener("change", function () {
      state.roundZloty = $("round-zloty").checked;
      renderResults();
      save();
    });
    $("payer").addEventListener("change", function () {
      state.payerId = $("payer").value;
      renderResults();
      save();
    });
    $("clear").addEventListener("click", function () {
      if (!state.items.length && state.tipMode === "none") return;
      if (!window.confirm("Usunąć pozycje i napiwek? Osoby zostaną.")) return;
      state.items = [];
      state.tipMode = "none";
      state.tipAmount = "";
      state.tipPercent = 10;
      state.roundZloty = false;
      render();
    });
    $("example").addEventListener("click", function () {
      if ((state.people.length || state.items.length) && !window.confirm("Zastąpić obecny rachunek przykładem?")) return;
      state = exampleState();
      picked = new Set(state.people.map(function (p) { return p.id; }));
      setError("person-error", "");
      setError("item-error", "");
      render();
    });
    $("copy").addEventListener("click", function () {
      var text = $("copy").dataset.text || "";
      function done() {
        $("copy").textContent = "Skopiowano";
        window.clearTimeout(copyTimer);
        copyTimer = window.setTimeout(function () { $("copy").textContent = "Kopiuj"; }, 1600);
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(function () { fallbackCopy(text, done); });
      } else {
        fallbackCopy(text, done);
      }
    });
    window.addEventListener("online", updateNet);
    window.addEventListener("offline", updateNet);
    updateNet();
    render();
  }

  function fallbackCopy(text, done) {
    var area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.left = "-999px";
    document.body.appendChild(area);
    area.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (err) { ok = false; }
    area.remove();
    if (ok) done();
    else setError("tip-error", "Nie udało się skopiować. Zaznacz rozliczenie ręcznie.");
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount);
  else mount();
})(typeof globalThis !== "undefined" ? globalThis : this);
