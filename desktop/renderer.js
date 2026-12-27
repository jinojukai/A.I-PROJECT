const toggle = document.getElementById("toggle");
const hint = document.getElementById("hint");
const pointerPermission = document.getElementById("pointer-permission");\nconst agentPermission = document.getElementById("agent-permission");

function setExpanded(expanded) {
  toggle.textContent = expanded ? "−" : "+";
  toggle.title = expanded ? "Thu gọn cửa sổ" : "Mở rộng cửa sổ";
  toggle.setAttribute("aria-label", toggle.title);
  hint.hidden = !expanded;
  pointerPermission.hidden = !expanded;\n  agentPermission.hidden = !expanded;
}

function setAgentPermission(granted) {\n  agentPermission.dataset.granted = String(granted);\n  agentPermission.textContent = granted ? "Thu hồi quyền AI Agent" : "Cấp quyền AI Agent (60 giây)";\n  agentPermission.setAttribute("aria-pressed", String(granted));\n  agentPermission.classList.toggle("granted", granted);\n}\n\nfunction setPointerPermission(granted) {
  pointerPermission.dataset.granted = String(granted);
  pointerPermission.textContent = granted ? "Thu hồi quyền điều khiển chuột" : "Cấp quyền điều khiển chuột";
  pointerPermission.setAttribute("aria-pressed", String(granted));
  pointerPermission.classList.toggle("granted", granted);
  hint.textContent = granted
    ? "Đã cấp quyền 60 giây · AI agent chưa kết nối"
    : "Chưa cấp quyền chuột · AI agent chưa kết nối";
}

toggle.addEventListener("click", async () => {
  try {
    setExpanded(await window.auraDesktop.toggleSize());
  } catch (error) {
    hint.textContent = error.message || "Không thể đổi kích thước cửa sổ.";
  }
});

pointerPermission.addEventListener("click", async () => {
  const currentlyGranted = pointerPermission.dataset.granted === "true";
  pointerPermission.disabled = true;
  try {
    const result = await window.auraDesktop.setPointerPermission(!currentlyGranted);
    setPointerPermission(result.granted);
  } catch (error) {
    hint.textContent = error.message || "Không thể thay đổi quyền chuột.";
  } finally {
    pointerPermission.disabled = false;
  }
});

agentPermission.addEventListener("click", async () => {\n  const granted = agentPermission.dataset.granted === "true";\n  agentPermission.disabled = true;\n  try {\n    const result = await window.auraDesktop.setAgentPermission(!granted);\n    setAgentPermission(result.granted);\n  } catch (error) {\n    hint.textContent = error.message || "Không thể thay đổi quyền AI Agent.";\n  } finally {\n    agentPermission.disabled = false;\n  }\n});\n\ndocument.getElementById("quit").addEventListener("click", () => window.auraDesktop.quit());
setExpanded(false);
setPointerPermission(false);
window.auraDesktop.onSizeChanged(setExpanded);
window.auraDesktop.onPointerPermissionChanged(setPointerPermission);
