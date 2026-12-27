function validateDipTarget(target, displayBoundsOrDisplays, screen) {
  const x = target?.x;
  const y = target?.y;
  if (!Number.isInteger(x) || !Number.isInteger(y)) throw new TypeError("Tọa độ phải là số nguyên.");
  const displays = Array.isArray(displayBoundsOrDisplays) ? displayBoundsOrDisplays : [displayBoundsOrDisplays];
  const inside = displays.some((bounds) => {
    const left = bounds.x ?? bounds.left;
    const top = bounds.y ?? bounds.top;
    return Number.isFinite(left) && Number.isFinite(top)
      && Number.isFinite(bounds.width) && Number.isFinite(bounds.height)
      && x >= left && y >= top && x < left + bounds.width && y < top + bounds.height;
  });
  if (!inside) throw new RangeError("Tọa độ nằm ngoài vùng hiển thị.");
  if (!screen || typeof screen.dipToScreenPoint !== "function") throw new TypeError("Không thể chuyển đổi tọa độ DPI của màn hình.");
  const point = screen.dipToScreenPoint({ x, y });
  if (!Number.isInteger(point?.x) || !Number.isInteger(point?.y)) throw new TypeError("Windows trả về tọa độ màn hình không hợp lệ.");
  return { x: point.x, y: point.y };
}

function planPhysicalPath(startPoint, targetPoint, maxStep) {
  if (!Number.isInteger(maxStep) || maxStep < 1
    || !Number.isInteger(startPoint?.x) || !Number.isInteger(startPoint?.y)
    || !Number.isInteger(targetPoint?.x) || !Number.isInteger(targetPoint?.y)) {
    throw new TypeError("Invalid physical pointer path");
  }
  const dx = targetPoint.x - startPoint.x;
  const dy = targetPoint.y - startPoint.y;
  const distance = Math.hypot(dx, dy);
  let count = Math.max(1, Math.ceil(distance / maxStep));

  // Rounding interpolated coordinates can make an actual segment slightly
  // longer than the ideal segment. Increase the subdivision count until the
  // integer coordinates we will really send are all within the hard limit.
  while (true) {
    const points = Array.from({ length: count }, (_, index) => ({
      x: Math.round(startPoint.x + dx * (index + 1) / count),
      y: Math.round(startPoint.y + dy * (index + 1) / count)
    }));
    let previous = startPoint;
    const safe = points.every((point) => {
      const valid = Math.hypot(point.x - previous.x, point.y - previous.y) <= maxStep;
      previous = point;
      return valid;
    });
    if (safe) return points;
    count += 1;
  }
}

function validatePhysicalStep(targetPoint, currentPoint, maxStep) {
  if (!Number.isInteger(maxStep) || maxStep < 1
    || !Number.isInteger(targetPoint?.x) || !Number.isInteger(targetPoint?.y)
    || !Number.isInteger(currentPoint?.x) || !Number.isInteger(currentPoint?.y)) {
    throw new TypeError("Invalid physical pointer step");
  }
  if (Math.hypot(targetPoint.x - currentPoint.x, targetPoint.y - currentPoint.y) > maxStep) {
    throw new RangeError(`Mỗi lệnh chỉ được di chuyển tối đa ${maxStep} pixel vật lý, tính theo đường thẳng.`);
  }
}

module.exports = { validateDipTarget, validatePhysicalStep, planPhysicalPath };
