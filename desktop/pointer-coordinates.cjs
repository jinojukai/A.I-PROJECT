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

function validatePhysicalStep(targetPoint, currentPoint, maxStep) {
  if (!Number.isInteger(maxStep) || maxStep < 1
    || !Number.isInteger(targetPoint?.x) || !Number.isInteger(targetPoint?.y)
    || !Number.isInteger(currentPoint?.x) || !Number.isInteger(currentPoint?.y)) {
    throw new TypeError("Invalid physical pointer step");
  }
  const dx = targetPoint.x - currentPoint.x;
  const dy = targetPoint.y - currentPoint.y;
  if (Math.hypot(dx, dy) > maxStep) {
    throw new RangeError(`Mỗi lệnh chỉ được di chuyển tối đa ${maxStep} pixel vật lý, tính theo đường thẳng.`);
  }
}

module.exports = { validateDipTarget, validatePhysicalStep };
