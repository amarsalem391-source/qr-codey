(() => {
  "use strict";

  const STORAGE_KEY = "qr_codey_history_v1";
  const MAX_HISTORY = 25;
  const BRAND_LOGO = "assets/logo.jpg";

  // State
  let currentContentType = "url";
  let currentFg2 = "#c084fc";
  let customLogoDataUrl = BRAND_LOGO;
  let qrInstance = null;
  let currentPayload = "https://example.com";

  // Camera state
  let cameraStream = null;
  let scanRafId = null;
  let facingMode = "environment";
  let lastScannedValue = "";
  let lastScanTime = 0;

  // Helpers
  const $ = (id) => document.getElementById(id);

  function showToast(message, isError = false) {
    const container = $("toastContainer");
    const toast = document.createElement("div");
    toast.className = `toast${isError ? " error" : ""}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = "0";
      toast.style.transform = "translateY(8px)";
      toast.style.transition = "all 0.2s ease";
      setTimeout(() => toast.remove(), 220);
    }, 2600);
  }

  function escapeWifi(val) {
    return String(val || "").replace(/([\\;,:])/g, "\\$1");
  }

  function isSafeHttpUrl(text) {
    try {
      const url = new URL(text.trim());
      return url.protocol === "http:" || url.protocol === "https:";
    } catch {
      return false;
    }
  }

  function formatTime(ts) {
    try {
      return new Intl.DateTimeFormat("ar-EG", {
        hour: "2-digit",
        minute: "2-digit",
        day: "numeric",
        month: "short",
      }).format(new Date(ts));
    } catch {
      return "";
    }
  }

  // History management
  function loadHistory() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  function saveHistoryItem(kind, value) {
    if (!value || !value.trim()) return;
    const clean = value.trim();
    const list = loadHistory().filter((item) => !(item.kind === kind && item.value === clean));
    list.unshift({ kind, value: clean, ts: Date.now() });
    const trimmed = list.slice(0, MAX_HISTORY);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
    } catch {
      // Ignore storage quota errors
    }
    renderHistory();
  }

  function renderHistory() {
    const list = loadHistory();
    $("historyCount").textContent = String(list.length);
    const container = $("historyList");
    container.innerHTML = "";

    if (list.length === 0) {
      const empty = document.createElement("p");
      empty.className = "empty-history";
      empty.textContent = "لا يوجد عناصر محفوظة بعد.";
      container.appendChild(empty);
      return;
    }

    list.forEach((item) => {
      const card = document.createElement("div");
      card.className = "history-item";

      const meta = document.createElement("div");
      meta.className = "history-meta";
      const tag = document.createElement("span");
      tag.className = `history-tag ${item.kind}`;
      tag.textContent = item.kind === "generate" ? "إنشاء" : "مسح";
      const time = document.createElement("span");
      time.textContent = formatTime(item.ts);
      meta.append(tag, time);

      const val = document.createElement("div");
      val.className = "history-value";
      val.dir = "auto";
      val.textContent = item.value;

      const actions = document.createElement("div");
      actions.className = "history-item-actions";

      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "btn-secondary";
      copyBtn.textContent = "نسخ";
      copyBtn.addEventListener("click", () => copyText(item.value));

      const useBtn = document.createElement("button");
      useBtn.type = "button";
      useBtn.className = "btn-ghost";
      useBtn.textContent = "توليد QR";
      useBtn.addEventListener("click", () => {
        loadValueIntoGenerator(item.value);
        closeHistory();
      });

      actions.append(copyBtn, useBtn);

      if (isSafeHttpUrl(item.value)) {
        const openLink = document.createElement("a");
        openLink.href = item.value;
        openLink.target = "_blank";
        openLink.rel = "noopener noreferrer";
        openLink.className = "btn-ghost";
        openLink.style.padding = "4px 10px";
        openLink.style.fontSize = "0.76rem";
        openLink.textContent = "فتح";
        actions.appendChild(openLink);
      }

      card.append(meta, val, actions);
      container.appendChild(card);
    });
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      showToast("تم النسخ بنجاح");
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      showToast("تم النسخ بنجاح");
    }
  }

  // Mode Tabs (Generate / Scan)
  const modeTabs = document.querySelectorAll(".mode-tab");
  function switchMode(mode) {
    modeTabs.forEach((tab) => {
      const active = tab.dataset.mode === mode;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll(".bnav-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.bnav === mode);
    });
    $("panelGenerate").hidden = mode !== "generate";
    $("panelScan").hidden = mode !== "scan";
    if (mode !== "scan") {
      stopCamera();
    }
  }

  modeTabs.forEach((tab) => {
    tab.addEventListener("click", () => switchMode(tab.dataset.mode));
  });

  // Content Type Pills
  const typePills = document.querySelectorAll(".type-pill");
  const formGroups = document.querySelectorAll(".form-group");

  function switchContentType(type) {
    currentContentType = type;
    typePills.forEach((pill) => pill.classList.toggle("active", pill.dataset.type === type));
    formGroups.forEach((fg) => fg.classList.toggle("active", fg.dataset.form === type));
    updateQRCode();
  }

  typePills.forEach((pill) => {
    pill.addEventListener("click", () => switchContentType(pill.dataset.type));
  });

  // Build QR Payload
  function buildPayload() {
    switch (currentContentType) {
      case "url": {
        const val = $("inputUrl").value.trim();
        return val || "https://example.com";
      }
      case "text": {
        return $("inputText").value.trim() || "QR Codey";
      }
      case "wifi": {
        const ssid = escapeWifi($("wifiSsid").value.trim());
        const enc = $("wifiEncryption").value;
        const pass = enc === "nopass" ? "" : escapeWifi($("wifiPass").value);
        if (!ssid) return "WIFI:T:WPA;S:MyWiFi;P:password;;";
        return `WIFI:T:${enc};S:${ssid};P:${pass};;`;
      }
      case "whatsapp": {
        const phone = $("waPhone").value.replace(/[^\d]/g, "");
        const msg = $("waMessage").value.trim();
        const base = `https://wa.me/${phone || "201001234567"}`;
        return msg ? `${base}?text=${encodeURIComponent(msg)}` : base;
      }
      case "email": {
        const to = $("emailTo").value.trim() || "hello@example.com";
        const subject = $("emailSubject").value.trim();
        const body = $("emailBody").value.trim();
        const params = new URLSearchParams();
        if (subject) params.set("subject", subject);
        if (body) params.set("body", body);
        const q = params.toString();
        return `mailto:${to}${q ? `?${q}` : ""}`;
      }
      case "phone": {
        const num = $("phoneNum").value.trim().replace(/\s+/g, "");
        return `tel:${num || "+201001234567"}`;
      }
      default:
        return "https://example.com";
    }
  }

  // Initialize & Update QR Code
  function getQrOptions(sizeOverride) {
    const fg = $("fgColor").value;
    const bg = $("bgColor").value;
    const size = sizeOverride || Number($("qrSize").value);
    const dotStyle = $("dotStyle").value;
    const cornerStyle = $("cornerStyle").value;
    const ecLevel = $("ecLevel").value;
    const useLogo = $("useCenterLogo").checked;

    const useGradient = currentFg2 && currentFg2.toLowerCase() !== fg.toLowerCase();

    const dotsOptions = {
      type: dotStyle,
      ...(useGradient
        ? {
            gradient: {
              type: "linear",
              rotation: Math.PI / 4,
              colorStops: [
                { offset: 0, color: fg },
                { offset: 1, color: currentFg2 },
              ],
            },
          }
        : { color: fg }),
    };

    const cornersSquareOptions = {
      type: cornerStyle,
      color: fg,
    };

    const cornersDotOptions = {
      type: cornerStyle === "dot" ? "dot" : "square",
      color: useGradient ? currentFg2 : fg,
    };

    return {
      width: size,
      height: size,
      data: currentPayload,
      margin: Math.max(8, Math.round(size * 0.035)),
      qrOptions: {
        errorCorrectionLevel: useLogo ? "H" : ecLevel,
      },
      dotsOptions,
      cornersSquareOptions,
      cornersDotOptions,
      backgroundOptions: {
        color: bg,
      },
      image: useLogo ? customLogoDataUrl : undefined,
      imageOptions: {
        crossOrigin: "anonymous",
        margin: 6,
        imageSize: 0.34,
        hideBackgroundDots: true,
      },
    };
  }

  function updateQRCode() {
    currentPayload = buildPayload();
    $("payloadPreview").textContent = currentPayload;

    const wrap = $("qrCanvasWrap");
    const fallback = $("qrLibraryFallback");

    if (typeof window.QRCodeStyling !== "function") {
      wrap.hidden = true;
      fallback.hidden = false;
      return;
    }

    wrap.hidden = false;
    fallback.hidden = true;
    wrap.style.backgroundColor = $("bgColor").value;

    const options = getQrOptions(260);

    if (!qrInstance) {
      qrInstance = new window.QRCodeStyling(options);
      wrap.innerHTML = "";
      qrInstance.append(wrap);
    } else {
      qrInstance.update(options);
    }
  }

  // Bind generator inputs
  const liveInputs = [
    "inputUrl",
    "inputText",
    "wifiSsid",
    "wifiEncryption",
    "wifiPass",
    "waPhone",
    "waMessage",
    "emailTo",
    "emailSubject",
    "emailBody",
    "phoneNum",
    "dotStyle",
    "cornerStyle",
    "ecLevel",
  ];
  liveInputs.forEach((id) => {
    const el = $(id);
    el.addEventListener("input", updateQRCode);
    el.addEventListener("change", updateQRCode);
  });

  $("clearUrlBtn").addEventListener("click", () => {
    $("inputUrl").value = "";
    $("inputUrl").focus();
    updateQRCode();
  });

  // Color pickers & presets
  $("fgColor").addEventListener("input", (e) => {
    $("fgColorHex").textContent = e.target.value.toUpperCase();
    currentFg2 = e.target.value;
    document.querySelectorAll(".color-preset").forEach((b) => b.classList.remove("active"));
    updateQRCode();
  });

  $("bgColor").addEventListener("input", (e) => {
    $("bgColorHex").textContent = e.target.value.toUpperCase();
    document.querySelectorAll(".color-preset").forEach((b) => b.classList.remove("active"));
    updateQRCode();
  });

  document.querySelectorAll(".color-preset").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".color-preset").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const fg = btn.dataset.fg;
      const fg2 = btn.dataset.fg2;
      const bg = btn.dataset.bg;
      $("fgColor").value = fg;
      $("fgColorHex").textContent = fg.toUpperCase();
      $("bgColor").value = bg;
      $("bgColorHex").textContent = bg.toUpperCase();
      currentFg2 = fg2;
      updateQRCode();
    });
  });

  $("qrSize").addEventListener("input", (e) => {
    $("qrSizeValue").textContent = `${e.target.value}px`;
  });

  $("resetStyleBtn").addEventListener("click", () => {
    $("fgColor").value = "#7c3aed";
    $("fgColorHex").textContent = "#7C3AED";
    $("bgColor").value = "#ffffff";
    $("bgColorHex").textContent = "#FFFFFF";
    currentFg2 = "#c084fc";
    $("dotStyle").value = "rounded";
    $("cornerStyle").value = "extra-rounded";
    $("ecLevel").value = "Q";
    $("qrSize").value = "512";
    $("qrSizeValue").textContent = "512px";
    $("useCenterLogo").checked = false;
    $("logoControls").hidden = true;
    document.querySelectorAll(".color-preset").forEach((b, idx) => b.classList.toggle("active", idx === 0));
    updateQRCode();
    showToast("تمت إعادة ضبط التصميم");
  });

  // Center Logo Controls
  $("useCenterLogo").addEventListener("change", (e) => {
    $("logoControls").hidden = !e.target.checked;
    updateQRCode();
  });

  $("useBrandLogoBtn").addEventListener("click", () => {
    customLogoDataUrl = BRAND_LOGO;
    $("useBrandLogoBtn").classList.add("active");
    updateQRCode();
  });

  $("customLogoInput").addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      customLogoDataUrl = reader.result;
      $("useBrandLogoBtn").classList.remove("active");
      updateQRCode();
      showToast("تم إضافة شعارك في منتصف الكود");
    };
    reader.readAsDataURL(file);
  });

  // Export & Copy QR
  function buildExportInstance(size) {
    if (typeof window.QRCodeStyling !== "function") {
      showToast("مكتبة التوليد غير متاحة حالياً", true);
      return null;
    }
    return new window.QRCodeStyling(getQrOptions(size));
  }

  $("downloadPngBtn").addEventListener("click", async () => {
    const exporter = buildExportInstance(Number($("qrSize").value));
    if (!exporter) return;
    try {
      await exporter.download({ name: "qr-codey", extension: "png" });
      saveHistoryItem("generate", currentPayload);
      showToast("تم تحميل صورة PNG بنجاح");
    } catch {
      showToast("حدث خطأ أثناء تحميل الصورة", true);
    }
  });

  $("downloadSvgBtn").addEventListener("click", async () => {
    const exporter = buildExportInstance(Number($("qrSize").value));
    if (!exporter) return;
    try {
      await exporter.download({ name: "qr-codey", extension: "svg" });
      saveHistoryItem("generate", currentPayload);
      showToast("تم تحميل ملف SVG بنجاح");
    } catch {
      showToast("حدث خطأ أثناء تحميل ملف SVG", true);
    }
  });

  $("copyQrBtn").addEventListener("click", async () => {
    const exporter = buildExportInstance(Number($("qrSize").value));
    if (!exporter) return;
    try {
      const blob = await exporter.getRawData("png");
      if (!blob) throw new Error("no blob");
      if (navigator.clipboard && window.ClipboardItem) {
        await navigator.clipboard.write([new window.ClipboardItem({ "image/png": blob })]);
        saveHistoryItem("generate", currentPayload);
        showToast("تم نسخ صورة الـ QR إلى الحافظة");
      } else {
        showToast("متصفحك لا يدعم نسخ الصور مباشرة، يمكنك تحميل PNG", true);
      }
    } catch {
      showToast("تعذر نسخ الصورة، جرّب زر تحميل PNG", true);
    }
  });

  $("saveHistoryBtn").addEventListener("click", () => {
    saveHistoryItem("generate", currentPayload);
    showToast("تم الحفظ في السجل");
  });

  function loadValueIntoGenerator(value) {
    switchMode("generate");
    if (isSafeHttpUrl(value)) {
      switchContentType("url");
      $("inputUrl").value = value;
    } else {
      switchContentType("text");
      $("inputText").value = value;
    }
    updateQRCode();
  }

  // Scanner Sub-tabs
  const scanTabs = document.querySelectorAll(".scan-tab");
  scanTabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      const mode = tab.dataset.scanMode;
      scanTabs.forEach((t) => t.classList.toggle("active", t === tab));
      $("scanViewUpload").hidden = mode !== "upload";
      $("scanViewCamera").hidden = mode !== "camera";
      $("scanViewUrl").hidden = mode !== "url";
      setScanStatus("");
      if (mode !== "camera") {
        stopCamera();
      }
    });
  });

  function setScanStatus(message, isError = false) {
    const el = $("scanStatus");
    if (!message) {
      el.hidden = true;
      el.textContent = "";
      el.classList.remove("error");
      return;
    }
    el.hidden = false;
    el.textContent = message;
    el.classList.toggle("error", isError);
  }

  // Decode Image Element via jsQR
  function decodeImageElement(img) {
    if (typeof window.jsQR !== "function") {
      setScanStatus("تعذر تحميل مكتبة قراءة QR Code. تأكد من اتصالك بالإنترنت.", true);
      return null;
    }
    const canvas = $("decodeCanvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });

    const maxDim = 1400;
    let w = img.naturalWidth || img.width;
    let h = img.naturalHeight || img.height;
    if (!w || !h) return null;

    if (w > maxDim || h > maxDim) {
      const scale = maxDim / Math.max(w, h);
      w = Math.round(w * scale);
      h = Math.round(h * scale);
    }

    canvas.width = w;
    canvas.height = h;
    ctx.drawImage(img, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    const code = window.jsQR(imgData.data, imgData.width, imgData.height, {
      inversionAttempts: "attemptBoth",
    });
    return code ? code.data : null;
  }

  // Show Scan Result
  function parseWifiPayload(raw) {
    const obj = { encryption: "", ssid: "", password: "" };
    if (!/^WIFI:/i.test(raw)) return null;
    const body = raw.slice(5);
    const getField = (key) => {
      const re = new RegExp(`${key}:((?:\\\\.|[^;])*)`, "i");
      const m = body.match(re);
      return m ? m[1].replace(/\\([\\;,:])/g, "$1") : "";
    };
    obj.encryption = getField("T") || "بدون";
    obj.ssid = getField("S");
    obj.password = getField("P");
    return obj;
  }

  // Paper Modal helpers (for scanned plain text QR codes)
  let currentPaperText = "";

  function openPaperModal(text) {
    currentPaperText = text;
    $("paperTextContent").textContent = text;
    $("paperCharCount").textContent = `${text.length} حرف`;
    $("paperModalBackdrop").hidden = false;
    $("paperModal").hidden = false;
  }

  function closePaperModal() {
    $("paperModalBackdrop").hidden = true;
    $("paperModal").hidden = true;
  }

  $("closePaperBtn").addEventListener("click", closePaperModal);
  $("paperModalBackdrop").addEventListener("click", closePaperModal);
  $("openPaperBtn").addEventListener("click", () => {
    if (lastScannedValue) openPaperModal(lastScannedValue);
  });
  $("paperCopyBtn").addEventListener("click", () => {
    if (currentPaperText) copyText(currentPaperText);
  });
  $("paperDownloadBtn").addEventListener("click", () => {
    if (!currentPaperText) return;
    const blob = new Blob([currentPaperText], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "qr-note.txt";
    a.click();
    URL.revokeObjectURL(url);
    showToast("تم تحميل ملف النص");
  });
  $("paperPrintBtn").addEventListener("click", () => {
    const win = window.open("", "_blank", "width=600,height=500");
    if (!win) {
      showToast("اسمح بالنوافذ المنبثقة للطباعة", true);
      return;
    }
    const safeText = currentPaperText
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
    win.document.write(
      `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>QR Codey - ورقة نص</title><style>body{font-family:Cairo,system-ui,sans-serif;padding:36px;line-height:2;font-size:18px;white-space:pre-wrap;color:#111;}</style></head><body>${safeText}</body></html>`
    );
    win.document.close();
    win.focus();
    win.print();
  });

  // Wi-Fi quick connect state
  let currentScannedWifi = null;

  $("connectWifiBtn").addEventListener("click", async () => {
    if (!currentScannedWifi) return;
    const { ssid, password, encryption } = currentScannedWifi;
    const isOpen = encryption.toLowerCase() === "nopass" || !password;

    if (!isOpen && password) {
      await copyText(password);
    }

    let note = $("wifiConnectNote");
    if (!note) {
      note = document.createElement("div");
      note.id = "wifiConnectNote";
      note.className = "wifi-connect-note";
      $("wifiDetails").appendChild(note);
    }

    note.textContent = isOpen
      ? `شبكة "${ssid}" مفتوحة بدون كلمة مرور — افتح إعدادات الواي فاي على جهازك واضغط على "${ssid}" للاتصال فوراً.`
      : `تم نسخ كلمة مرور "${ssid}"! افتح إعدادات الواي فاي على جهازك واختر "${ssid}" ثم الصق كلمة المرور للاتصال. (على الموبايل يمكنك أيضاً توجيه كاميرا الهاتف العادية نحو الكود للاتصال التلقائي بضغطة واحدة.)`;
    showToast(isOpen ? "افتح الواي فاي للاتصال بالشبكة" : "تم نسخ كلمة المرور! الصقها في الواي فاي");
  });

  function showScanResult(data) {
    setScanStatus("");
    const card = $("scanResultCard");
    card.hidden = false;
    $("resultContent").textContent = data;

    const badge = $("resultTypeBadge");
    const openLink = $("openResultLink");
    const connectWifiBtn = $("connectWifiBtn");
    const openPaperBtn = $("openPaperBtn");
    const wifiBox = $("wifiDetails");
    wifiBox.hidden = true;
    wifiBox.innerHTML = "";
    openLink.hidden = true;
    connectWifiBtn.hidden = true;
    openPaperBtn.hidden = true;
    currentScannedWifi = null;

    if (isSafeHttpUrl(data)) {
      badge.textContent = "رابط ويب ✓";
      openLink.href = data.trim();
      openLink.hidden = false;
    } else if (/^WIFI:/i.test(data)) {
      badge.textContent = "شبكة واي فاي ✓";
      const wifi = parseWifiPayload(data);
      if (wifi) {
        currentScannedWifi = wifi;
        const grid = document.createElement("div");
        grid.className = "wifi-grid";

        const makeKv = (label, val, canCopy = false, isSecret = false) => {
          const kv = document.createElement("div");
          kv.className = "wifi-kv";
          const wrap = document.createElement("div");
          wrap.className = "wifi-kv-text";
          const sp = document.createElement("span");
          sp.textContent = label;
          const st = document.createElement("strong");
          st.textContent = isSecret && val ? "••••••••" : val || "—";
          wrap.append(sp, st);
          kv.appendChild(wrap);

          if (val && canCopy) {
            const btns = document.createElement("div");
            btns.style.display = "flex";
            btns.style.gap = "5px";

            if (isSecret) {
              let visible = false;
              const eyeBtn = document.createElement("button");
              eyeBtn.type = "button";
              eyeBtn.className = "wifi-mini-btn";
              eyeBtn.textContent = "إظهار";
              eyeBtn.addEventListener("click", () => {
                visible = !visible;
                st.textContent = visible ? val : "••••••••";
                eyeBtn.textContent = visible ? "إخفاء" : "إظهار";
              });
              btns.appendChild(eyeBtn);
            }

            const copyMini = document.createElement("button");
            copyMini.type = "button";
            copyMini.className = "wifi-mini-btn";
            copyMini.textContent = "نسخ";
            copyMini.addEventListener("click", () => copyText(val));
            btns.appendChild(copyMini);

            kv.appendChild(btns);
          }
          return kv;
        };

        grid.appendChild(makeKv("اسم الشبكة", wifi.ssid, true, false));
        grid.appendChild(makeKv("كلمة المرور", wifi.password, Boolean(wifi.password), Boolean(wifi.password)));
        grid.appendChild(makeKv("الحماية", wifi.encryption, false, false));

        wifiBox.appendChild(grid);
        wifiBox.hidden = false;
        connectWifiBtn.hidden = false;
      }
    } else if (/^mailto:/i.test(data)) {
      badge.textContent = "بريد إلكتروني ✓";
    } else if (/^tel:/i.test(data)) {
      badge.textContent = "رقم هاتف ✓";
    } else {
      badge.textContent = "ورقة نص مقروءة ✓";
      openPaperBtn.hidden = false;
      openPaperModal(data);
    }

    lastScannedValue = data;
    saveHistoryItem("scan", data);
    showToast("تم قراءة رمز QR بنجاح!");
  }

  $("copyResultBtn").addEventListener("click", () => {
    if (lastScannedValue) copyText(lastScannedValue);
  });

  $("regenerateFromScanBtn").addEventListener("click", () => {
    if (lastScannedValue) loadValueIntoGenerator(lastScannedValue);
  });

  $("clearResultBtn").addEventListener("click", () => {
    $("scanResultCard").hidden = true;
    lastScannedValue = "";
  });

  // Upload & Dropzone
  const dropzone = $("dropzone");
  const fileInput = $("qrFileInput");

  function handleImageFile(file) {
    if (!file || !file.type.startsWith("image/")) {
      setScanStatus("من فضلك اختر ملف صورة صحيح (PNG, JPG, WebP...).", true);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result;
      const img = new Image();
      img.onload = () => {
        $("uploadedImg").src = dataUrl;
        $("uploadedPreview").hidden = false;
        dropzone.hidden = true;

        const result = decodeImageElement(img);
        if (result) {
          showScanResult(result);
        } else {
          $("scanResultCard").hidden = true;
          setScanStatus("لم يتم العثور على رمز QR واضح في هذه الصورة. جرّب صورة أوضح أو أقرب.", true);
        }
      };
      img.onerror = () => setScanStatus("تعذر فتح ملف الصورة.", true);
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  }

  dropzone.addEventListener("click", () => fileInput.click());
  dropzone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      fileInput.click();
    }
  });

  fileInput.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (file) handleImageFile(file);
    fileInput.value = "";
  });

  ["dragenter", "dragover"].forEach((evName) => {
    dropzone.addEventListener(evName, (e) => {
      e.preventDefault();
      dropzone.classList.add("dragover");
    });
  });

  ["dragleave", "drop"].forEach((evName) => {
    dropzone.addEventListener(evName, (e) => {
      e.preventDefault();
      dropzone.classList.remove("dragover");
    });
  });

  dropzone.addEventListener("drop", (e) => {
    const file = e.dataTransfer?.files?.[0];
    if (file) handleImageFile(file);
  });

  $("resetUploadBtn").addEventListener("click", () => {
    $("uploadedPreview").hidden = true;
    dropzone.hidden = false;
    setScanStatus("");
  });

  // Paste image from clipboard anywhere (Ctrl+V)
  window.addEventListener("paste", (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          switchMode("scan");
          document.querySelector('.scan-tab[data-scan-mode="upload"]').click();
          handleImageFile(file);
          showToast("تم لصق الصورة وجاري فحصها...");
          return;
        }
      }
    }
  });

  // Scan from Image URL
  $("scanUrlForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const url = $("scanImageUrl").value.trim();
    if (!isSafeHttpUrl(url)) {
      setScanStatus("من فضلك أدخل رابط صورة يبدأ بـ http:// أو https://", true);
      return;
    }
    setScanStatus("جاري تحميل الصورة وفحصها...");
    $("scanResultCard").hidden = true;

    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const result = decodeImageElement(img);
        if (result) {
          showScanResult(result);
        } else {
          setScanStatus("لم يتم العثور على رمز QR واضح في رابط الصورة.", true);
        }
      } catch {
        setScanStatus(
          "هذا الموقع يمنع قراءة الصورة مباشرة بسبب سياسة الأمان (CORS). احفظ الصورة ثم ارفعها من تبويب \"رفع صورة\".",
          true
        );
      }
    };
    img.onerror = () => {
      setScanStatus(
        "تعذر تحميل الصورة من هذا الرابط أو أن الموقع يمنع الوصول المباشر (CORS). احفظ الصورة وارفعها من تبويب \"رفع صورة\".",
        true
      );
    };
    img.src = url;
  });

  // Camera Scanning
  async function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setScanStatus("متصفحك لا يدعم الوصول إلى الكاميرا. استخدم تبويب \"رفع صورة\".", true);
      return;
    }
    if (typeof window.jsQR !== "function") {
      setScanStatus("تعذر تحميل مكتبة قراءة QR Code. تأكد من اتصالك بالإنترنت.", true);
      return;
    }

    stopCamera();
    setScanStatus("");

    try {
      cameraStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: facingMode } },
        audio: false,
      });
      const video = $("cameraVideo");
      video.srcObject = cameraStream;
      await video.play();

      $("cameraStage").classList.add("scanning");
      $("cameraHint").textContent = "وجّه الكاميرا نحو رمز QR Code...";
      $("startCameraBtn").hidden = true;
      $("stopCameraBtn").hidden = false;
      $("flipCameraBtn").hidden = false;

      scanCameraFrame();
    } catch {
      setScanStatus("لم يتم السماح بالوصول إلى الكاميرا أو لا توجد كاميرا متاحة.", true);
      $("cameraHint").textContent = "تعذر تشغيل الكاميرا";
    }
  }

  function scanCameraFrame() {
    if (!cameraStream) return;
    const video = $("cameraVideo");
    if (video.readyState === video.HAVE_ENOUGH_DATA) {
      const canvas = $("decodeCanvas");
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = window.jsQR(imageData.data, imageData.width, imageData.height, {
        inversionAttempts: "dontInvert",
      });
      if (code && code.data) {
        const now = Date.now();
        if (code.data !== lastScannedValue || now - lastScanTime > 3000) {
          lastScanTime = now;
          showScanResult(code.data);
          stopCamera();
          return;
        }
      }
    }
    scanRafId = requestAnimationFrame(scanCameraFrame);
  }

  function stopCamera() {
    if (scanRafId) {
      cancelAnimationFrame(scanRafId);
      scanRafId = null;
    }
    if (cameraStream) {
      cameraStream.getTracks().forEach((track) => track.stop());
      cameraStream = null;
    }
    const video = $("cameraVideo");
    if (video) video.srcObject = null;
    $("cameraStage").classList.remove("scanning");
    $("cameraHint").textContent = 'اضغط "تشغيل الكاميرا" لبدء المسح';
    $("startCameraBtn").hidden = false;
    $("stopCameraBtn").hidden = true;
    $("flipCameraBtn").hidden = true;
  }

  $("startCameraBtn").addEventListener("click", startCamera);
  $("stopCameraBtn").addEventListener("click", stopCamera);
  $("flipCameraBtn").addEventListener("click", () => {
    facingMode = facingMode === "environment" ? "user" : "environment";
    startCamera();
  });

  // History Drawer Controls (Toggle Open / Close)
  function openHistory() {
    $("drawerBackdrop").hidden = false;
    $("historyDrawer").hidden = false;
    $("toggleHistoryBtn").setAttribute("aria-expanded", "true");
    renderHistory();
  }

  function closeHistory() {
    $("drawerBackdrop").hidden = true;
    $("historyDrawer").hidden = true;
    $("toggleHistoryBtn").setAttribute("aria-expanded", "false");
  }

  $("toggleHistoryBtn").addEventListener("click", () => {
    if ($("historyDrawer").hidden) {
      openHistory();
    } else {
      closeHistory();
    }
  });
  $("closeHistoryBtn").addEventListener("click", closeHistory);
  $("drawerBackdrop").addEventListener("click", closeHistory);
  $("clearHistoryBtn").addEventListener("click", () => {
    localStorage.removeItem(STORAGE_KEY);
    renderHistory();
    showToast("تم مسح السجل");
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (!$("paperModal").hidden) closePaperModal();
      else if (!$("historyDrawer").hidden) closeHistory();
      else if (!$("installModal").hidden) closeInstallModal();
    }
  });

  // PWA Install Prompt & Service Worker
  let deferredInstallPrompt = null;
  const installBtn = $("installAppBtn");
  // Activate dedicated mobile-app design when running as installed PWA (or ?app=1 preview)
  const previewAppMode = new URLSearchParams(window.location.search).get("app") === "1";
  const isStandalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true ||
    previewAppMode;

  if (isStandalone) {
    document.body.classList.add("app-mode");
    if (installBtn) installBtn.hidden = true;
  }

  // Bottom navigation bar (installed app mode)
  document.querySelectorAll(".bnav-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.bnav;
      if (target === "history") {
        if ($("historyDrawer").hidden) openHistory();
        else closeHistory();
      } else {
        closeHistory();
        switchMode(target);
      }
    });
  });

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    if (installBtn) installBtn.hidden = false;
  });

  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    if (installBtn) installBtn.hidden = true;
    closeInstallModal();
    showToast("تم تثبيت QR Codey على جهازك بنجاح!");
  });

  function openInstallModal() {
    $("installModalBackdrop").hidden = false;
    $("installModal").hidden = false;
  }

  function closeInstallModal() {
    $("installModalBackdrop").hidden = true;
    $("installModal").hidden = true;
  }

  if (installBtn) {
    installBtn.addEventListener("click", async () => {
      if (deferredInstallPrompt) {
        deferredInstallPrompt.prompt();
        const choice = await deferredInstallPrompt.userChoice;
        if (choice.outcome === "accepted") {
          deferredInstallPrompt = null;
        }
      } else {
        openInstallModal();
      }
    });
  }

  $("closeInstallModalBtn").addEventListener("click", closeInstallModal);
  $("installModalBackdrop").addEventListener("click", closeInstallModal);

  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.protocol === "http:")) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {
        // Service worker registration failed silently
      });
    });
  }

  // Handle App Shortcuts & Android Share Target URL params
  function handleLaunchParams() {
    const params = new URLSearchParams(window.location.search);
    const mode = params.get("mode");
    const sharedUrl = params.get("shared_url") || "";
    const sharedText = params.get("shared_text") || "";
    const sharedTitle = params.get("shared_title") || "";

    const rawShared = sharedUrl || sharedText || sharedTitle;
    if (rawShared) {
      const urlMatch = rawShared.match(/https?:\/\/[^\s]+/i);
      const valueToUse = urlMatch ? urlMatch[0] : rawShared.trim();
      loadValueIntoGenerator(valueToUse);
      showToast("تم استلام المحتوى وإنشاء QR Code له!");
      return;
    }

    if (mode === "scan") {
      switchMode("scan");
    } else if (mode === "generate") {
      switchMode("generate");
    }
  }

  // Init
  renderHistory();
  updateQRCode();
  handleLaunchParams();
})();
