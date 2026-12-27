const toggle = document.getElementById("toggle");
const hint = document.getElementById("hint");
const pointerPermission = document.getElementById("pointer-permission");
const agentPermission = document.getElementById("agent-permission");
let pointerEventVersion = 0;
let agentEventVersion = 0;

function setExpanded(expanded) {
  toggle.textContent = expanded ? "−" : "+";
  toggle.title = expanded ? "Thu gọn cửa sổ" : "Mở rộng cửa sổ";
  toggle.setAttribute("aria-label", toggle.title);
  hint.hidden = !expanded;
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
  hint.textContent = granted
    ? "Đã cấp quyền 60 giây · AI agent chưa kết nối"
    : "Chưa cấp quyền chuột · AI agent chưa kết nối";
}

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
  try {
    await window.auraDesktop.quit();
  } catch (error) {
    hint.textContent = error.message || "Không thể thoát AURA.";
    event.currentTarget.disabled = false;
  }
});

// Subscribe before requesting the snapshot. Event versions prevent a delayed
// snapshot response from overwriting a newer permission-change notification.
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
  if (pointerEventVersion === pointerVersionAtRequest) {
    setPointerPermission(state.pointerPermission);
  }
  if (agentEventVersion === agentVersionAtRequest) {
    setAgentPermission(state.agentPermission);
  }
}).catch((error) => {
  hint.textContent = error.message || "Không thể đồng bộ trạng thái AURA.";
});
