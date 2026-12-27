"use client";

export function ClipboardDictationButton({ active, pending = false, disabled, onToggle }: {
  active: boolean;
  pending?: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  const label = pending ? "Cancel clipboard dictation" : active ? "Stop and copy dictation" : "Dictate to clipboard";
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active && !pending}
      title={active ? label : "Triple-click to dictate to clipboard"}
      disabled={disabled}
      onClick={(event) => {
        // A non-pointer activation supports keyboard and assistive technology.
        if (active || event.detail === 3 || event.detail === 0) onToggle();
      }}
      className="absolute -bottom-1 -right-1 flex size-5 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-white/60 disabled:opacity-60"
    >
      <span aria-hidden="true" className={`size-2.5 rounded-full ring-2 ring-[#101216] ${active && !pending ? "bg-red-300" : "bg-red-500"}`} />
    </button>
  );
}
