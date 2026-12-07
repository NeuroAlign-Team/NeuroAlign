"use client";

import { useId, useState, type ComponentType, type KeyboardEvent } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  Bell,
  CalendarBlank,
  EnvelopeSimple,
  MagnifyingGlass,
  type IconProps,
} from "@phosphor-icons/react";

/**
 * Pill-shaped tabs expand the selected icon to reveal its label.
 * Use `activeTab` and `onTabChange` for controlled navigation.
 */
export type ExpandingTabItem = {
  label: string;
  value?: string;
  icon: ComponentType<IconProps>;
};

export type ExpandingTabsProps = {
  tabs?: ExpandingTabItem[];
  activeTab?: string;
  onTabChange?: (value: string) => void;
  ariaLabel?: string;
  className?: string;
  alwaysShowLabels?: boolean;
};

const SPRING = {
  type: "spring" as const,
  stiffness: 420,
  damping: 30,
  mass: 0.7,
};

const DEFAULT_TABS: ExpandingTabItem[] = [
  { label: "Inbox", icon: EnvelopeSimple },
  { label: "Calendar", icon: CalendarBlank },
  { label: "Alerts", icon: Bell },
  { label: "Search", icon: MagnifyingGlass },
];

export default function ExpandingTabs({
  tabs = DEFAULT_TABS,
  activeTab: controlledTab,
  onTabChange,
  ariaLabel = "Mail navigation",
  className = "",
  alwaysShowLabels = false,
}: ExpandingTabsProps) {
  const [localTab, setLocalTab] = useState(tabs[0]?.value ?? tabs[0]?.label ?? "");
  const generatedId = useId().replaceAll(":", "");
  const reducedMotion = useReducedMotion();
  const activeTab = controlledTab ?? localTab;
  const spring = reducedMotion ? { duration: 0 } : SPRING;

  function selectTab(value: string) {
    setLocalTab(value);
    onTabChange?.(value);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const direction = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!direction || tabs.length < 2) return;
    event.preventDefault();
    const next = (index + direction + tabs.length) % tabs.length;
    const value = tabs[next].value ?? tabs[next].label;
    selectTab(value);
    document.getElementById(`${generatedId}-${next}`)?.focus();
  }

  return (
    <motion.div
      layout
      transition={spring}
      role="tablist"
      aria-label={ariaLabel}
      className={`flex max-w-[calc(100vw-1.5rem)] items-center gap-2 rounded-full border border-white/[0.055] bg-white/[0.025] p-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] ${className}`}
    >
      {tabs.map((tab, index) => {
        const Icon = tab.icon;
        const value = tab.value ?? tab.label;
        const isActive = activeTab === value;

        return (
          <motion.button
            key={value}
            id={`${generatedId}-${index}`}
            layout
            type="button"
            role="tab"
            aria-selected={isActive}
            aria-label={tab.label}
            tabIndex={isActive ? 0 : -1}
            onKeyDown={(event) => handleKeyDown(event, index)}
            onClick={() => selectTab(value)}
            whileHover={reducedMotion || isActive ? undefined : { scale: 1.045 }}
            whileTap={reducedMotion ? undefined : { scale: 0.96 }}
            transition={spring}
            className={`relative flex h-11 shrink-0 cursor-pointer items-center justify-center gap-2 overflow-hidden rounded-full px-3 outline-none focus-visible:ring-2 focus-visible:ring-[#e4e1d0] focus-visible:ring-offset-2 focus-visible:ring-offset-[#203850] ${
              isActive
                ? "bg-[#38536d] text-[#e4e1d0] shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]"
                : alwaysShowLabels
                  ? "bg-transparent text-[#bac4cc] hover:bg-white/[.05] hover:text-[#e4e1d0]"
                  : "w-11 bg-[#324e68] text-[#e4e1d0] shadow-[0_3px_9px_rgba(0,0,0,0.25),inset_0_1px_0_rgba(255,255,255,0.035),inset_0_2px_0_rgba(255,255,255,0.15)]"
            }`}
          >
            <motion.span
              animate={{ scale: isActive ? 1.03 : 1, opacity: isActive ? 1 : 0.78 }}
              transition={spring}
              className="flex shrink-0 items-center justify-center"
            >
              <Icon size="1.18em" weight="regular" aria-hidden="true" />
            </motion.span>
            <AnimatePresence initial={false}>
              {(isActive || alwaysShowLabels) && (
                <motion.span
                  layout
                  initial={{ opacity: 0, x: -7 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -7 }}
                  transition={spring}
                  className="navigation-tab-label whitespace-nowrap text-sm font-semibold tracking-[0.01em]"
                >
                  {tab.label}
                </motion.span>
              )}
            </AnimatePresence>
          </motion.button>
        );
      })}
    </motion.div>
  );
}
