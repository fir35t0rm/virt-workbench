import type { Tag } from '../shared/types.ts';

/** Colours that an administrator has chosen, by tag. */
export type TagColours = Map<string, Pick<Tag, 'colour' | 'text'>>;

const channels = (colour: string) => [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16));

/** Black or white, whichever is easier to read on a colour. */
function readableOn(colour: string): string {
  const [red = 0, green = 0, blue = 0] = channels(colour).map((channel) => {
    const part = channel / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  const light = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  // Both have the same contrast at this point.
  return light > Math.sqrt(1.05 * 0.05) - 0.05 ? '#000000' : '#ffffff';
}

/**
 * The colour that Proxmox VE's web page gives a tag, so that people see the same one in both places.
 * It makes a number of the name with "prox" after it, as Java does for texts, and takes the three
 * lowest bytes as red, green and blue. Then it mixes in 30% white.
 */
function usualColour(name: string): string {
  let number = 0;
  // Tags have plain letters, numbers and signs only.
  for (const char of `${name}prox`) number = (Math.imul(number, 31) + char.charCodeAt(0)) | 0;
  const parts = [number, number >> 8, number >> 16].map((part) => Math.round((part & 255) * 0.7 + 255 * 0.3));
  return `#${parts.map((part) => part.toString(16).padStart(2, '0')).join('')}`;
}

export function colourTag(name: string, chosen: TagColours): Tag {
  const colour = usualColour(name);
  return { name, ...(chosen.get(name) ?? { colour, text: readableOn(colour) }) };
}

/** Reads "web:ff8800;lab:003366:ffffff": the tag, its colour, and sometimes the colour of its text. */
export function readTagColours(map: unknown): TagColours {
  const found: TagColours = new Map();
  for (const entry of String(map ?? '').split(';')) {
    const [, name, colour, text] = /^([^:]+):([0-9a-f]{6})(?::([0-9a-f]{6}))?$/i.exec(entry.trim()) ?? [];
    if (!name) continue;
    found.set(name, { colour: `#${colour}`, text: text ? `#${text}` : readableOn(`#${colour}`) });
  }
  return found;
}
