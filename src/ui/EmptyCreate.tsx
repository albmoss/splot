import { PlusIcon } from "./icons.tsx";

export function EmptyCreate({ onCreate, label }: { onCreate: () => void; label: string }) {
  return (
    <div className="empty-create">
      <button type="button" className="empty-create-button" onClick={onCreate}>
        <span className="empty-create-circle">
          <PlusIcon strokeWidth={2.2} />
        </span>
        <span className="empty-create-label">{label}</span>
      </button>
    </div>
  );
}
