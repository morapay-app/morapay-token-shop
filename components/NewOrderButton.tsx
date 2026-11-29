"use client";

/** After a finished order: back to a fresh start. */
export function NewOrderButton({ onClick }: { onClick: () => void }) {
  return (
    <div className="flex justify-center pt-2">
      <button type="button" className="btn-primary" onClick={onClick}>
        New order
      </button>
    </div>
  );
}
