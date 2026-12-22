// His photos, small, in the box and in what he sent. A click shows one large.
import { Icon } from "./icons.tsx";

const Photo = ({ id }: { id: string }) => <img src={`photo:${id}`} alt="Handwriting" />;

export function Photos(x: {
  ids: string[];
  coming?: boolean; // another is on its way to disk
  discard?: (id: string) => void;
}) {
  if (!x.ids.length && !x.coming) return null;
  return (
    <div className="photos">
      {x.ids.map((id) => (
        <span key={id}>
          <button type="button" aria-label="Show it large" popoverTarget={id}>
            <Photo id={id} />
          </button>
          {/* The browser's own layer over everything. A click closes it, and so does any key: keys.ts. */}
          <button type="button" popover="auto" id={id} popoverTarget={id}>
            <Photo id={id} />
          </button>
          {x.discard && (
            <button type="button" className="x" aria-label="Remove" onClick={() => x.discard?.(id)}>
              <Icon of="x" size={12} />
            </button>
          )}
        </span>
      ))}
      {x.coming && <i className="sd" />}
    </div>
  );
}
