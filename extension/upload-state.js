export function alreadyUploaded(file, uploaded) {
  const match = (Array.isArray(uploaded) ? uploaded : []).find((entry) => String(entry?.id) === String(file?.id));
  if (!match) return false;
  if (file?.updatedAt && match.updatedAt) return file.updatedAt === match.updatedAt;
  if (file?.size && match.size) return Number(file.size) === Number(match.size);
  return true;
}

export function headerValue(value, max = 180) {
  return String(value ?? "")
    .replace(/[\r\n]+/g, " ")
    .trim()
    .slice(0, max);
}
