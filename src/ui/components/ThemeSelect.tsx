"use client";

import { useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent } from "react";
import { Check, CaretDown } from "@phosphor-icons/react";

export type SelectOption = { value: string; label: string };

export function ThemeSelect({
  value,
  options,
  onChange,
  ariaLabel,
  ariaLabelledBy,
  placeholder,
  required = false,
}: {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  ariaLabel: string;
  ariaLabelledBy?: string;
  placeholder?: string;
  required?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [focusedIndex, setFocusedIndex] = useState(-1);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const baseId = useId().replaceAll(":", "");
  const selectedIndex = options.findIndex((option) => option.value === value);
  const selected = options[selectedIndex];

  useEffect(() => {
    if (!open) {
      setFocusedIndex(-1);
      return;
    }
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);

  function focusOption(index: number) {
    setOpen(true);
    setFocusedIndex(index);
    requestAnimationFrame(() =>
      rootRef.current?.querySelectorAll<HTMLButtonElement>("[role='option']")[index]?.focus(),
    );
  }

  function handleBlur(event: FocusEvent<HTMLDivElement>) {
    if (event.relatedTarget instanceof Node && rootRef.current?.contains(event.relatedTarget)) return;
    setOpen(false);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (options.length === 0) return;
    const active = document.activeElement;
    const items = rootRef.current?.querySelectorAll<HTMLButtonElement>("[role='option']");
    const currentIndex = Array.from(items ?? []).indexOf(active as HTMLButtonElement);

    if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    } else if (event.key === "Tab") {
      if (currentIndex >= 0) triggerRef.current?.focus();
      setOpen(false);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const direction = event.key === "ArrowDown" ? 1 : -1;
      if (!open) {
        const initial = selectedIndex >= 0 ? selectedIndex : direction > 0 ? 0 : options.length - 1;
        focusOption(initial);
        return;
      }
      const baseIndex =
        currentIndex >= 0 ? currentIndex : selectedIndex >= 0 ? selectedIndex : direction > 0 ? -1 : 0;
      const next = (baseIndex + direction + options.length) % options.length;
      focusOption(next);
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      focusOption(event.key === "Home" ? 0 : options.length - 1);
    } else if (event.key === "Enter" || event.key === " ") {
      if (currentIndex >= 0) {
        event.preventDefault();
        onChange(options[currentIndex].value);
        setOpen(false);
        triggerRef.current?.focus();
      } else if (open && focusedIndex >= 0) {
        event.preventDefault();
        onChange(options[focusedIndex].value);
        setOpen(false);
        triggerRef.current?.focus();
      }
    }
  }

  const listboxId = `${baseId}-options`;
  const valueId = `${baseId}-value`;

  return (
    <div className="theme-select" ref={rootRef} onKeyDown={handleKeyDown} onBlur={handleBlur}>
      <button
        ref={triggerRef}
        className="intake-control theme-select-trigger"
        type="button"
        role="combobox"
        aria-label={ariaLabelledBy ? undefined : ariaLabel}
        aria-labelledby={ariaLabelledBy ? `${ariaLabelledBy} ${valueId}` : undefined}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-required={required}
        onClick={() => setOpen((current) => !current)}
      >
        <span id={valueId} className={!selected ? "theme-select-placeholder" : ""}>
          {selected?.label ?? placeholder}
        </span>
        <CaretDown
          className={open ? "theme-select-chevron is-open" : "theme-select-chevron"}
          size={16}
          aria-hidden="true"
        />
      </button>
      {open && (
        <div className="theme-select-menu" id={listboxId} role="listbox" aria-label={ariaLabel}>
          {options.map((option, index) => (
            <button
              key={option.value}
              id={`${baseId}-opt-${index}`}
              className="theme-select-option"
              type="button"
              role="option"
              aria-selected={option.value === value}
              onFocus={() => setFocusedIndex(index)}
              onClick={() => {
                onChange(option.value);
                setOpen(false);
                triggerRef.current?.focus();
              }}
            >
              <span>{option.label}</span>
              {option.value === value && <Check size={16} weight="bold" aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
