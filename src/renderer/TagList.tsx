import type { Tag } from '../shared/types.ts';

/** Tags in their colours. */
export function TagList({ tags }: { tags: Tag[] }) {
  return (
    <span className="tags" title={tags.map((tag) => tag.name).join(', ')}>
      {tags.map(({ name, colour, text }) => (
        <span key={name} style={{ background: colour, color: text }}>
          {name}
        </span>
      ))}
    </span>
  );
}
