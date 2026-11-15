import { PlusIcon } from "./icons.tsx";

export function EmptyCreate({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="empty-create">
      <button type="button" className="empty-create-button" onClick={onCreate}>
        <span className="empty-create-circle">
          <PlusIcon strokeWidth={2.2} />
        </span>
        <span className="empty-create-label">Nowa notatka</span>
      </button>
    </div>
  );
}
