const toggle = document.getElementById("toggle");
const hint = document.getElementById("hint");
function setExpanded(expanded) {
  toggle.textContent = expanded ? "−" : "+";
  toggle.title = expanded ? "Thu gọn cửa sổ" : "Mở rộng cửa sổ";
  toggle.setAttribute("aria-label", toggle.title);
  hint.hidden = !expanded;
}
toggle.addEventListener("click", async () => {
  setExpanded(await window.auraDesktop.toggleSize());
});
document.getElementById("quit").addEventListener("click", () => window.auraDesktop.quit());
setExpanded(false);
window.auraDesktop.onSizeChanged(setExpanded);
