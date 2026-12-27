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
  pointerPermission.textContent = granted ? "Thu hồi quyền chuột" : "Cho phép AI di chuyển chuột";
  pointerPermission.setAttribute("aria-pressed", String(granted));
  pointerPermission.classList.toggle("granted", granted);
  hint.textContent = granted
    ? "Đã cấp quyền · tự hết hạn sau 60 giây"
    : "Chưa cấp quyền điều khiển chuột";
}

toggle.addEventListener("click", async () => {
  setExpanded(await window.auraDesktop.toggleSize());
});

pointerPermission.addEventListener("click", async () => {
  const currentlyGranted = pointerPermission.dataset.granted === "true";
  try {
    const result = await window.auraDesktop.setPointerPermission(!currentlyGranted);
    setPointerPermission(result.granted);
  } catch (error) {
    hint.textContent = error.message || "Không thể thay đổi quyền chuột.";
  }
});

document.getElementById("quit").addEventListener("click", () => window.auraDesktop.quit());
setExpanded(false);
setPointerPermission(false);
window.auraDesktop.onSizeChanged(setExpanded);
window.auraDesktop.onPointerPermissionChanged(setPointerPermission);
