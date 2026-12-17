(() => {
  "use strict";

  const { el, layout, button, message, loadQrCode } = window.EorapPracticum;
  const pendingKey = "eorapshow-attendance-pending";
  const connectionKey = person => "eorapshow-attendance-phone:" + person;
  const pendingMs = 5 * 60 * 1000;
  const portal = new URL("./trainee.html", location.href);
  let activeDialog;
  let dialogNumber = 0;

  function read(key) {
    try { return JSON.parse(localStorage.getItem(key)); }
    catch { return null; }
  }

  function write(key, value) {
    try {
      if (value == null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch { return false; }
  }

  function pending(person, day) {
    const intent = read(pendingKey);
    if (intent?.person === person && intent.expires > Date.now() &&
        (day == null || intent.day === day) && ["in", "out"].includes(intent.kind)) return intent;
    return null;
  }

  function isLinked(person) {
    return read(connectionKey(person)) === true;
  }

  function parseTag(value) {
    try {
      const url = new URL(value);
      if (url.protocol !== "https:" || url.origin !== portal.origin || url.pathname !== portal.pathname) return null;
      // The official fixed QR/NFC address contains only its institution tag.
      // Ignore URLs with embedded credentials, activation fragments or unrelated parameters.
      if (url.username || url.password || url.hash || [...url.searchParams.keys()].some(key => key !== "attendance")) return null;
      const tags = url.searchParams.getAll("attendance");
      return tags.length === 1 && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(tags[0]) ? tags[0] : null;
    } catch { return null; }
  }

  function phoneSetup(person) {
    if (isLinked(person)) return el("p", "이 휴대전화 브라우저 연결 완료", "pr-muted");
    const details = el("details", null, "pr-detail");
    const address = el("a", "어랍쇼 실습생 공간 열기");
    address.href = portal.href;
    details.append(el("summary", "개인 휴대전화에서 화면 열기"),
      el("p", "접속용 QR을 휴대전화 카메라로 읽어 로그인하세요."),
      address);
    const qrNotice = el("p", null, "pr-muted");
    qrNotice.setAttribute("role","status");
    details.append(qrNotice);
    let loading = false;
    details.addEventListener("toggle", async () => {
      if (!details.open || details.querySelector(".pr-attendance-qr") || loading) return;
      loading = true;
      qrNotice.textContent = "접속용 QR을 불러오는 중입니다.";
      try {
        const QRCode = await loadQrCode();
        if (!details.open || !details.isConnected) return;
        const code = el("div", null, "pr-attendance-qr");
        code.setAttribute("role", "img");
        code.setAttribute("aria-label", "실습생 공간 접속용 QR");
        new QRCode(code, { text: portal.href, width: 184, height: 184, correctLevel: QRCode.CorrectLevel.M });
        details.append(code);
        qrNotice.textContent = "";
      } catch {
        qrNotice.textContent = "QR을 불러오지 못했습니다. 위 접속 링크를 이용하거나 안내를 닫았다 다시 열어 주세요.";
      } finally { loading = false; }
    });
    return layout("pr-attendance-connect", el("strong", "개인 휴대전화 첫 연결"),
      el("p", "개인 휴대전화에서 로그인한 뒤 NFC 또는 QR을 읽어 첫 기록을 저장하세요. 이후 이 브라우저에 연결 상태가 표시됩니다."), details);
  }

  function open({ person, day, kind, arrivalTag = null, arrivalInstitution = null, testMode = false, resume = null, save, onSaved, onExternal }) {
    if (activeDialog?.open) return;
    const action = kind === "in" ? "입실하기" : "퇴실하기";
    const dialog = el("dialog", null, "pr-attendance-reader");
    const heading = el("h2", (testMode ? "점검용 " : "") + (arrivalTag ? (kind === "in" ? "입실 확인" : "퇴실 확인") : action));
    heading.id = "pr-attendance-reader-title-" + ++dialogNumber;
    dialog.setAttribute("aria-labelledby", heading.id);
    const instruction = el("p", arrivalTag ? (arrivalInstitution ? "인증 기관: " + arrivalInstitution + " · " : "") + day + " · 기록을 확인해 주세요." : "안내데스크에 부착된 NFC 태그나 고정 QR을 읽어 주세요.");
    const notice = el("p");
    notice.hidden = true;
    const video = el("video", null, "pr-attendance-camera");
    video.setAttribute("aria-label", "입실용 QR 카메라");
    video.playsInline = video.muted = true;
    video.hidden = true;
    const back = button("오늘 입실·퇴실로 돌아가기", () => dialog.close());
    const nfcButton = button("NFC 읽기", readNfc, true);
    const qrButton = button("QR 읽기", readQr);
    const arrival = arrivalTag ? button(kind === "in" ? "입실 확인" : "퇴실 확인", () => record(arrivalTag), true) : null;
    const choices = arrival ? [arrival] : [nfcButton, qrButton];
    const intent = resume || { id: crypto.randomUUID(), person, day, kind, expires: 0 };
    let mode;
    let stream;
    let scanTimer;
    let waitTimer;
    let saving = false;

    dialog.append(heading, ...(arrivalTag ? [] : [phoneSetup(person)]), instruction, ...(testMode ? [el("p", "점검용 기록입니다. 실제 출결에는 반영되지 않습니다.", "pr-note")] : []), layout("pr-row pr-attendance-methods", ...choices),
      video, notice, layout("pr-row", back));
    document.body.append(dialog);
    activeDialog = dialog;

    function stop() {
      mode?.abort();
      mode = null;
      clearTimeout(scanTimer);
      stream?.getTracks().forEach(track => track.stop());
      stream = null;
      video.srcObject = null;
      video.hidden = true;
    }

    function clearIntent() {
      if (read(pendingKey)?.id === intent.id) write(pendingKey, null);
    }

    function begin(control, text) {
      stop();
      clearTimeout(waitTimer);
      const controller = new AbortController();
      mode = controller;
      intent.expires = Date.now() + pendingMs;
      write(pendingKey, intent);
      for (const method of choices) method.setAttribute("aria-pressed", String(method === control));
      instruction.textContent = text;
      message(notice, "");
      waitTimer = setTimeout(() => {
        if (!saving && dialog.open) {
          stop();
          clearIntent();
          message(notice, "읽기 대기 시간이 지났습니다. 방법을 다시 선택해 주세요.");
        }
      }, pendingMs);
      return controller.signal;
    }

    async function record(tag) {
      if (!dialog.open || saving) return;
      const other = read(pendingKey);
      if (other && other.expires > Date.now() && other.id !== intent.id && intent.expires) {
        stop();
        message(notice, "다른 입실 화면이 열렸습니다. 오늘 입실·퇴실 화면에서 다시 선택해 주세요.", true);
        return;
      }
      stop();
      saving = true;
      [back, ...choices].forEach(control => { control.disabled = true; });
      message(notice, "읽은 내용을 확인하고 시각을 저장하고 있습니다.");
      try {
        const result = await save(tag);
        write(connectionKey(person), true);
        clearIntent();
        dialog.close();
        onSaved(result);
      } catch (error) {
        message(notice, error.message || "기록을 저장하지 못했습니다. 다시 시도해 주세요.", true);
      } finally {
        saving = false;
        [back, ...choices].forEach(control => { control.disabled = false; });
      }
    }

    async function readNfc() {
      const signal = begin(nfcButton, "잠금이 풀린 휴대전화 뒷면을 NFC 태그에 대세요. 알림이 뜨면 어랍쇼 링크를 여세요.");
      if (!window.NDEFReader) return;
      try {
        const reader = new window.NDEFReader();
        reader.addEventListener("reading", event => {
          if (signal.aborted || saving) return;
          const tag = event.message.records
            .filter(item => item.recordType === "url" || item.recordType === "absolute-url")
            .map(item => item.data && parseTag(new TextDecoder().decode(item.data))).find(Boolean);
          if (tag) record(tag);
          else message(notice, "안내데스크의 어랍쇼 입실 태그를 읽어 주세요.", true);
        }, { signal });
        reader.addEventListener("readingerror", () => {
          if (!signal.aborted) message(notice, "태그를 다시 대거나 QR 읽기를 선택해 주세요.", true);
        }, { signal });
        await reader.scan({ signal });
        if (!signal.aborted) message(notice, "NFC 태그를 읽을 준비가 됐습니다.");
      } catch {
        if (!signal.aborted) message(notice, "휴대전화의 NFC 설정과 권한을 확인해 주세요. 태그 알림이나 고정 QR로도 이어갈 수 있습니다.", true);
      }
    }

    async function readQr() {
      const signal = begin(qrButton, "휴대전화 카메라로 안내데스크의 고정 QR을 비추고, 표시되는 어랍쇼 링크를 여세요.");
      if (!window.BarcodeDetector || !navigator.mediaDevices?.getUserMedia) return;
      try {
        const detector = new window.BarcodeDetector({ formats: ["qr_code"] });
        const camera = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
        if (signal.aborted) {
          camera.getTracks().forEach(track => track.stop());
          return;
        }
        stream = camera;
        video.srcObject = camera;
        video.hidden = false;
        await video.play();
        if (signal.aborted) return;
        instruction.textContent = "화면 가운데에 안내데스크의 고정 QR을 맞춰 주세요.";

        async function scanFrame() {
          if (signal.aborted) return;
          try {
            if (video.readyState >= 2) {
              const codes = await detector.detect(video);
              if (signal.aborted) return;
              const tag = codes.map(code => parseTag(code.rawValue)).find(Boolean);
              if (tag) { record(tag); return; }
              if (codes.length) message(notice, "안내데스크의 어랍쇼 입실용 QR을 읽어 주세요.", true);
            }
            scanTimer = setTimeout(scanFrame, 180);
          } catch {
            if (signal.aborted) return;
            stop();
            instruction.textContent = "휴대전화 카메라 앱으로 고정 QR을 비추고 어랍쇼 링크를 여세요.";
          }
        }
        scanFrame();
      } catch {
        if (signal.aborted) return;
        stop();
        message(notice, "휴대전화의 카메라 앱으로 고정 QR을 읽어 주세요.");
      }
    }

    function handleStorage(event) {
      if (event.key !== pendingKey || event.newValue !== null || saving) return;
      try {
        if (JSON.parse(event.oldValue)?.id === intent.id && dialog.open) {
          dialog.close();
          onExternal();
        }
      } catch { /* The handoff is limited to a valid pending record. */ }
    }

    window.addEventListener("storage", handleStorage);
    window.addEventListener("pagehide", stop);
    dialog.addEventListener("cancel", event => { if (saving) event.preventDefault(); });
    dialog.addEventListener("close", () => {
      stop();
      clearTimeout(waitTimer);
      clearIntent();
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener("pagehide", stop);
      if (activeDialog === dialog) activeDialog = null;
      dialog.remove();
    }, { once: true });
    dialog.showModal();
    if (resume && arrivalTag) record(arrivalTag);
  }

  function clear(person) {
    if (read(pendingKey)?.person === person) write(pendingKey, null);
    if (activeDialog?.open) activeDialog.close();
  }

  window.EorapAttendanceReader = Object.freeze({ open, pending, parseTag, isLinked, clear });
})();
