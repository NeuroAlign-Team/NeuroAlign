"use client";

import type { ComponentType, KeyboardEvent } from "react";
import {
  Barbell,
  ChartBar,
  Check,
  ClockCounterClockwise,
  House,
  SignOut,
  type IconProps,
} from "@phosphor-icons/react";
import { useAccountActions } from "@/ui/AuthGate";
import { t, type Language, type MessageKey as UiMessageKey } from "@/ui/i18n";

export type NavigationValue = "home" | "train" | "history" | "report";
type NavigationTab = { label: string; value: NavigationValue; icon: ComponentType<IconProps> };

function navigationItems(language: Language): NavigationTab[] {
  return [
    { label: t(language, "navHome"), value: "home", icon: House },
    { label: t(language, "navTrain"), value: "train", icon: Barbell },
    { label: t(language, "navHistory"), value: "history", icon: ClockCounterClockwise },
    { label: t(language, "navReport"), value: "report", icon: ChartBar },
  ];
}

function NavigationTabs({
  tabs,
  activeTab,
  onTabChange,
  ariaLabel,
  className = "",
}: {
  tabs: NavigationTab[];
  activeTab: NavigationValue;
  onTabChange: (value: string) => void;
  ariaLabel: string;
  className?: string;
}) {
  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const direction = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!direction) return;
    event.preventDefault();
    const next = (index + direction + tabs.length) % tabs.length;
    event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>("[role='tab']")[next]?.focus();
    onTabChange(tabs[next].value);
  }

  return (
    <div className={`navigation-tabs ${className}`} role="tablist" aria-label={ariaLabel}>
      {tabs.map(({ label, value, icon: Icon }, index) => {
        const selected = activeTab === value;
        return (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-label={label}
            tabIndex={selected ? 0 : -1}
            className="navigation-tab"
            onClick={() => onTabChange(value)}
            onKeyDown={(event) => handleKeyDown(event, index)}
          >
            <Icon size={19} aria-hidden="true" />
            <span className="navigation-tab-label">{label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function LanguageSwitch({
  language,
  onChange,
}: {
  language: Language;
  onChange: (language: Language) => void;
}) {
  return (
    <div className="language-switch" aria-label="Language">
      <button
        className="language-option"
        type="button"
        aria-pressed={language === "en"}
        onClick={() => onChange("en")}
      >
        EN
      </button>
      <button
        className="language-option"
        type="button"
        aria-pressed={language === "ta"}
        onClick={() => onChange("ta")}
      >
        தமிழ்
      </button>
    </div>
  );
}

export function Header({
  language,
  onLanguageChange,
  navigation,
  onNavigate,
  showNavigation = true,
}: {
  language: Language;
  onLanguageChange: (language: Language) => void;
  navigation: NavigationValue;
  onNavigate: (value: string) => void;
  showNavigation?: boolean;
}) {
  const { signOut } = useAccountActions();
  return (
    <header className="app-header">
      <div className="brand" aria-label={t(language, "appName")}>
        <div className="brand-mark" aria-hidden="true">
          <img
            className="brand-logo"
            src="/neuroalign-mark-ivory.png"
            alt=""
            width="854"
            height="757"
          />
        </div>
        <div className="brand-name">{t(language, "appName")}</div>
      </div>
      {showNavigation && (
        <nav className="desktop-nav-wrap" aria-label={`${t(language, "appName")} navigation`}>
          <NavigationTabs
            tabs={navigationItems(language)}
            activeTab={navigation}
            onTabChange={onNavigate}
            ariaLabel={`${t(language, "appName")} navigation`}
            className="desktop-nav"
          />
        </nav>
      )}
      <div className="header-actions">
        <LanguageSwitch language={language} onChange={onLanguageChange} />
        <button
          className="account-button"
          type="button"
          onClick={signOut}
          aria-label={t(language, "signOut")}
          title={t(language, "signOut")}
        >
          <SignOut size={18} aria-hidden="true" />
          <span>{t(language, "signOut")}</span>
        </button>
      </div>
    </header>
  );
}

export function MobileNavigation({
  active,
  language,
  onNavigate,
}: {
  active: NavigationValue;
  language: Language;
  onNavigate: (value: string) => void;
}) {
  return (
    <nav className="mobile-nav" aria-label={`${t(language, "appName")} navigation`}>
      <NavigationTabs
        tabs={navigationItems(language)}
        activeTab={active}
        onTabChange={onNavigate}
        ariaLabel={`${t(language, "appName")} navigation`}
      />
    </nav>
  );
}

export function ScreenHeading({
  eyebrow,
  title,
  description,
  id,
  className,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  id?: string;
  className?: string;
}) {
  return (
    <div className={`mb-7 ${className ?? ""}`}>
      {eyebrow && <div className="eyebrow">{eyebrow}</div>}
      <h1 className="screen-heading" id={id}>
        {title}
      </h1>
      {description && <p className="screen-description">{description}</p>}
    </div>
  );
}

export function StepProgress({ current, language }: { current: number; language: Language }) {
  const labels: UiMessageKey[] = ["setup", "placementStep", "calibrationStep"];
  return (
    <ol className="setup-step-track" aria-label={t(language, "setupProgress")}>
      {labels.flatMap((label, index) => [
        <li
          key={label}
          className="setup-step-item"
          data-state={index < current ? "complete" : index === current ? "current" : "upcoming"}
        >
          <span
            className="setup-step-indicator"
            aria-current={index === current ? "step" : undefined}
          >
            {index < current ? <Check size={16} weight="bold" /> : index + 1}
          </span>
          <span className="setup-step-label">{t(language, label)}</span>
        </li>,
        ...(index < labels.length - 1
          ? [
              <li key={`${label}-connector`} className="setup-step-connector" aria-hidden="true">
                <span style={{ width: index <= current ? "100%" : "0%" }} />
              </li>,
            ]
          : []),
      ])}
    </ol>
  );
}
