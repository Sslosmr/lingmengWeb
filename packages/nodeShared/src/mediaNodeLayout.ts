type Rectangle = { x: number; y: number; width: number; height: number };

export function placeMediaNodes(source: Rectangle, others: Rectangle[], sizes: { width: number; height: number }[], columns = 1) {
  const width = Math.max(...sizes.map(size => 240 * size.width / size.height + 18));
  const height = 300;
  const totalWidth = columns * (width + 40) - 40;
  const totalHeight = Math.ceil(sizes.length / columns) * (height + 40) - 40;
  const x = source.x + source.width + 80;
  let y = source.y;
  // ACT: 最多 100 张图片，按整体矩形避让；大型画布确有瓶颈时再引入空间索引。
  for (const other of [...others].sort((left, right) => left.y - right.y)) {
    if (other.x < x + totalWidth && other.x + other.width > x && other.y < y + totalHeight && other.y + other.height > y) y = other.y + other.height + 40;
  }
  return sizes.map((_size, index) => ({ x: x + index % columns * (width + 40), y: y + Math.floor(index / columns) * (height + 40) }));
}
