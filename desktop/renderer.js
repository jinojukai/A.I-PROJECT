const toggle = document.getElementById("toggle");
const hint = document.getElementById("hint");
const pointerPermission = document.getElementById("pointer-permission");

function setExpanded(expanded) {
  toggle.textContent = expanded ? "−" : "+";
  toggle.title = expanded ? "Thu gọn cửa sổ" : "Mở rộng cửa sổ";
  toggle.setAttribute("aria-label", toggle.title);
  hint.hidden = !expanded;
  pointerPermission.hidden = !expanded;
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

document.getElementById("quit").addEventListener("click", () => window.auraDesktop.quit());
setExpanded(false);
setPointerPermission(false);
window.auraDesktop.onSizeChanged(setExpanded);
window.auraDesktop.onPointerPermissionChanged(setPointerPermission);
