export function speakerTone(speaker: string): number {
  let hash = 0;
  for (const character of speaker) {
    hash = (hash * 31 + (character.codePointAt(0) ?? 0)) >>> 0;
  }
  return hash % 4;
}
