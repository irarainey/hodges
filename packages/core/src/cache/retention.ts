export function retain<K, V>(map: Map<K, V>, key: K, value: V, limit: number) {
  map.delete(key);
  map.set(key, value);
  if (map.size <= limit) return;
  const oldest = map.entries().next().value;
  if (!oldest) return;
  map.delete(oldest[0]);
  return oldest[1];
}
