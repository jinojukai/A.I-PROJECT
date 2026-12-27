function validateDipTarget(target, displayBounds, screen) {
  const x = target?.x;
  const y = target?.y;
  if (!Number.isInteger(x) || !Number.isInteger(y)) {
    throw new TypeError("Tọa độ phải là số nguyên.");
  }
  const left = displayBounds.x ?? displayBounds.left;
  const top = displayBounds.y ?? displayBounds.top;
  const { width, height } = displayBounds;
  if (!Number.isFinite(left) || !Number.isFinite(top)
    || x < left || y < top || x >= left + width || y >= top + height) {
    throw new RangeError("Tọa độ nằm ngoài màn hình chính.");
  }
  if (!screen || typeof screen.dipToScreenPoint !== "function") {
    throw new TypeError("Không thể chuyển đổi tọa độ DPI của màn hình.");
  }
  const point = screen.dipToScreenPoint({ x, y });
  if (!Number.isInteger(point?.x) || !Number.isInteger(point?.y)) {
    throw new TypeError("Windows trả về tọa độ màn hình không hợp lệ.");
  }
  return { x: point.x, y: point.y };
}

module.exports = { validateDipTarget };
