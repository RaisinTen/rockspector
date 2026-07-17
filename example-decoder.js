export function decoder(ctx, entries) {
  const decodedKey = entries.key.toString();
  const decodedValue = entries.value.toString();
  return {
    ...entries,
    key: decodedKey,
    value: decodedValue,
  };
}
