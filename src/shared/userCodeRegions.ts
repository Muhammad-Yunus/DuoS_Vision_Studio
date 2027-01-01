/**
 * STM32CubeMX-style protected USER CODE region preservation.
 * Preserves any user-written code between:
 *   /* USER CODE BEGIN <TAG> *\/
 *   ...
 *   /* USER CODE END <TAG> *\/
 * when DuoS Vision Studio regenerates source files after graph changes.
 */
const USER_REGION_RE =
  /(\/\*\s*USER CODE BEGIN ([A-Z0-9_]+)\s*\*\/)([\s\S]*?)(\/\*\s*USER CODE END \2\s*\*\/)/g;

export function preserveUserCodeRegions(prevContent: string, nextContent: string): string {
  if (!prevContent || !nextContent) return nextContent;
  const saved = new Map<string, string>();
  let match: RegExpExecArray | null;
  USER_REGION_RE.lastIndex = 0;
  while ((match = USER_REGION_RE.exec(prevContent)) !== null) {
    const tag = match[2];
    const body = match[3];
    if (body.trim().length > 0) {
      saved.set(tag, body);
    }
  }
  if (saved.size === 0) return nextContent;
  USER_REGION_RE.lastIndex = 0;
  return nextContent.replace(USER_REGION_RE, (full, begin, tag: string, _origBody, end) => {
    const preserved = saved.get(tag);
    return preserved !== undefined ? `${begin}${preserved}${end}` : full;
  });
}
