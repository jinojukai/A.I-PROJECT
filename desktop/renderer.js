const toggle = document.getElementById("toggle");
const hint = document.getElementById("hint");
const pointerPermission = document.getElementById("pointer-permission");
const agentPermission = document.getElementById("agent-permission");
const voicePanel = document.getElementById("voice-panel");
const voiceToggle = document.getElementById("voice-toggle");
const voiceTest = document.getElementById("voice-test");
const voiceStatus = document.getElementById("voice-status");
const inputLanguage = document.getElementById("input-language");
const transcript = document.getElementById("transcript");
const orb = document.getElementById("orb");
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognition;
let voiceEnabled = false;
let recognitionActive = false;
let currentAudio;
let speechRequestVersion = 0;
let pointerEventVersion = 0;
let agentEventVersion = 0;

function setExpanded(expanded) {
  toggle.textContent = expanded ? "−" : "+";
  toggle.title = expanded ? "Thu gọn cửa sổ" : "Mở rộng cửa sổ";
  toggle.setAttribute("aria-label", toggle.title);
  hint.hidden = !expanded;
  voicePanel.hidden = !expanded;
  pointerPermission.hidden = !expanded;
  agentPermission.hidden = !expanded;
}

function setAgentPermission(granted) {
  agentPermission.dataset.granted = String(granted);
  agentPermission.textContent = granted ? "Thu hồi quyền AI Agent" : "Cấp quyền AI Agent (60 giây)";
  agentPermission.setAttribute("aria-pressed", String(granted));
  agentPermission.classList.toggle("granted", granted);
}

function setPointerPermission(granted) {
  pointerPermission.dataset.granted = String(granted);
  pointerPermission.textContent = granted ? "Thu hồi quyền điều khiển chuột" : "Cấp quyền điều khiển chuột";
  pointerPermission.setAttribute("aria-pressed", String(granted));
  pointerPermission.classList.toggle("granted", granted);
}

function setVoiceStatus(message, speaking = false) {
  voiceStatus.textContent = message;
  orb.classList.toggle("listening", speaking);
  orb.classList.toggle("speaking", speaking);
}

function localAnimeSpeech(text, requestVersion) {
  if (!("speechSynthesis" in window) || typeof SpeechSynthesisUtterance !== "function") {
    throw new Error("Thiết bị này không hỗ trợ đọc văn bản.");
  }
  const utterance = new SpeechSynthesisUtterance(text);
  const vietnamese = /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/i.test(text);
  utterance.lang = vietnamese ? "vi-VN" : "en-US";
  utterance.pitch = 1.16;
  utterance.rate = 1.02;
  const voices = window.speechSynthesis.getVoices();
  const preferred = voices.find((voice) => voice.lang.toLowerCase().startsWith(vietnamese ? "vi" : "en"));
  if (preferred) utterance.voice = preferred;
  utterance.onstart = () => {
    if (requestVersion === speechRequestVersion) setVoiceStatus("AURA đang nói · giọng hệ thống dự phòng.", true);
  };
  utterance.onend = () => {
    if (requestVersion === speechRequestVersion) setVoiceStatus("Đã phát xong giọng dự phòng.", false);
  };
  utterance.onerror = () => {
    if (requestVersion === speechRequestVersion) setVoiceStatus("Không thể phát giọng đọc trên thiết bị này.", false);
  };
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(utterance);
}

async function speakText(text) {
  const requestVersion = ++speechRequestVersion;
  if (currentAudio) {
    currentAudio.pause();
    currentAudio = undefined;
  }
  window.speechSynthesis?.cancel();
  try {
    const result = await window.auraDesktop.speak(text);
    if (requestVersion !== speechRequestVersion) return;
    if (result.available) {
      const audio = new Audio(`data:${result.contentType};base64,${result.audioBase64}`);
      currentAudio = audio;
      audio.onended = () => {
        if (currentAudio === audio) currentAudio = undefined;
        if (requestVersion === speechRequestVersion) {
          setVoiceStatus(result.provider === "voxcpm2"
            ? "Đã phát xong AURA Anime Voice · VoxCPM2."
            : "Đã phát xong Azure Neural Voice.", false);
        }
      };
      audio.onerror = () => {
        if (currentAudio === audio) currentAudio = undefined;
        if (requestVersion === speechRequestVersion) setVoiceStatus("Không thể phát âm thanh TTS.", false);
      };
      setVoiceStatus(result.provider === "voxcpm2"
        ? "AURA đang nói · Anime Voice V1 (VoxCPM2)."
        : "AURA đang nói · Azure Neural Voice dự phòng.", true);
      await audio.play();
      return;
    }
    setVoiceStatus("VoxCPM2/Azure chưa sẵn sàng · đang dùng giọng hệ thống.", false);
  } catch (error) {
    if (requestVersion !== speechRequestVersion) return;
    setVoiceStatus(`TTS chưa khả dụng: ${error.message}. Dùng giọng hệ thống.`, false);
  }
  if (requestVersion === speechRequestVersion) {
    try { localAnimeSpeech(text, requestVersion); } catch (error) {
      setVoiceStatus(error.message || "Không thể phát giọng đọc dự phòng.", false);
    }
  }
}

function stopSpeech() {
  speechRequestVersion += 1;
  if (currentAudio) {
    currentAudio.pause();
    currentAudio = undefined;
  }
  window.speechSynthesis?.cancel();
}

function stopRecognition() {
  if (!recognition) return;
  try { recognition.stop(); } catch {}
}

async function disableVoice(message = "Voice Talk đã tắt") {
  voiceEnabled = false;
  voiceToggle.disabled = true;
  stopRecognition();
  try { await window.auraDesktop.setMicrophoneConsent(false); } catch {}
  voiceToggle.textContent = "Bật Voice Talk";
  voiceToggle.setAttribute("aria-pressed", "false");
  setVoiceStatus(message, false);
  voiceToggle.disabled = false;
}

function configureRecognition() {
  if (!SpeechRecognition) return false;
  recognition = new SpeechRecognition();
  recognition.lang = inputLanguage.value;
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;
  recognition.onstart = () => {
    recognitionActive = true;
    setVoiceStatus(`Đang nghe · ${inputLanguage.value === "vi-VN" ? "tiếng Việt" : "English"}.`, true);
  };
  recognition.onresult = (event) => {
    let finalText = "";
    let interimText = "";
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const part = event.results[i][0]?.transcript || "";
      if (event.results[i].isFinal) finalText += part;
      else interimText += part;
    }
    if (finalText) {
      transcript.textContent = finalText.trim();
      setVoiceStatus("Đã nhận giọng nói · mô hình hội thoại chưa kết nối.", false);
    } else if (interimText) {
      transcript.textContent = interimText;
      setVoiceStatus("Đang nhận dạng…", true);
    }
  };
  recognition.onerror = (event) => {
    const messages = {
      "not-allowed": "Micro chưa được cấp quyền.",
      "service-not-allowed": "Dịch vụ nhận dạng giọng nói không được phép.",
      "no-speech": "Chưa phát hiện giọng nói.",
      "network": "Dịch vụ nhận dạng cần mạng hoặc hiện không khả dụng."
    };
    setVoiceStatus(messages[event.error] || `Lỗi nhận dạng: ${event.error}`, false);
    if (event.error === "not-allowed" || event.error === "service-not-allowed") {
      void disableVoice(messages[event.error]);
    }
  };
  recognition.onend = () => {
    recognitionActive = false;
    if (voiceEnabled) {
      window.setTimeout(() => {
        if (!voiceEnabled || recognitionActive) return;
        try { recognition.start(); } catch {
          setVoiceStatus("Không thể tiếp tục nhận dạng giọng nói.", false);
        }
      }, 250);
    } else {
      setVoiceStatus("Voice Talk đã tắt.", false);
    }
  };
  return true;
}

inputLanguage.addEventListener("change", () => {
  if (!recognition || !voiceEnabled) return;
  recognition.lang = inputLanguage.value;
  recognitionActive = false;
  stopRecognition();
  setVoiceStatus("Đang chuyển ngôn ngữ nhận dạng…", false);
});

voiceTest.addEventListener("click", async () => {
  if (voiceEnabled) await disableVoice("Micro đã tắt để thử giọng đọc.");
  await speakText("Xin chào! Mình là AURA! Ready to chat? Let's make today amazing!");
});

voiceToggle.addEventListener("click", async () => {
  if (voiceEnabled) {
    await disableVoice();
    return;
  }
  if (!SpeechRecognition) {
    setVoiceStatus("Bản Electron này không hỗ trợ Speech Recognition.", false);
    return;
  }
  voiceToggle.disabled = true;
  try {
    await window.auraDesktop.setMicrophoneConsent(true);
    if (!recognition && !configureRecognition()) throw new Error("Không thể khởi tạo nhận dạng giọng nói.");
    voiceEnabled = true;
    voiceToggle.textContent = "Tắt Voice Talk";
    voiceToggle.setAttribute("aria-pressed", "true");
    transcript.textContent = "Đang chờ giọng nói…";
    recognition.start();
  } catch (error) {
    voiceEnabled = false;
    try { await window.auraDesktop.setMicrophoneConsent(false); } catch {}
    setVoiceStatus(error.message || "Không thể bật micro.", false);
    voiceToggle.textContent = "Bật Voice Talk";
    voiceToggle.setAttribute("aria-pressed", "false");
  } finally {
    voiceToggle.disabled = false;
  }
});

toggle.addEventListener("click", async () => {
  toggle.disabled = true;
  try {
    setExpanded(await window.auraDesktop.toggleSize());
  } catch (error) {
    hint.textContent = error.message || "Không thể đổi kích thước cửa sổ.";
  } finally {
    toggle.disabled = false;
  }
});

pointerPermission.addEventListener("click", async () => {
  const currentlyGranted = pointerPermission.dataset.granted === "true";
  pointerPermission.disabled = true;
  try {
    const result = await window.auraDesktop.setPointerPermission(!currentlyGranted);
    setPointerPermission(result.pointerPermission);
  } catch (error) {
    hint.textContent = error.message || "Không thể thay đổi quyền chuột.";
  } finally {
    pointerPermission.disabled = false;
  }
});

agentPermission.addEventListener("click", async () => {
  const granted = agentPermission.dataset.granted === "true";
  agentPermission.disabled = true;
  try {
    const result = await window.auraDesktop.setAgentPermission(!granted);
    setAgentPermission(result.agentPermission);
  } catch (error) {
    hint.textContent = error.message || "Không thể thay đổi quyền AI Agent.";
  } finally {
    agentPermission.disabled = false;
  }
});

document.getElementById("quit").addEventListener("click", async (event) => {
  event.currentTarget.disabled = true;
  await disableVoice();
  stopSpeech();
  try {
    await window.auraDesktop.quit();
  } catch (error) {
    hint.textContent = error.message || "Không thể thoát AURA.";
    event.currentTarget.disabled = false;
  }
});

window.auraDesktop.onAgentPermissionChanged((enabled) => {
  agentEventVersion += 1;
  setAgentPermission(enabled);
});
window.auraDesktop.onPointerPermissionChanged((enabled) => {
  pointerEventVersion += 1;
  setPointerPermission(enabled);
});
window.auraDesktop.onSizeChanged(setExpanded);

setExpanded(false);
setPointerPermission(false);
setAgentPermission(false);

const pointerVersionAtRequest = pointerEventVersion;
const agentVersionAtRequest = agentEventVersion;
window.auraDesktop.getState().then((state) => {
  setExpanded(state.expanded);
  if (pointerEventVersion === pointerVersionAtRequest) setPointerPermission(state.pointerPermission);
  if (agentEventVersion === agentVersionAtRequest) setAgentPermission(state.agentPermission);
}).catch((error) => {
  hint.textContent = error.message || "Không thể đồng bộ trạng thái AURA.";
});
