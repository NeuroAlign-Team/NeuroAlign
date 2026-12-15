"use client";

import { useEffect, useState } from "react";
import AuthGate from "@/ui/AuthGate";
import NeuroAlignExperience from "@/ui/Experience";
import type { Language } from "@/ui/i18n";

export default function HomePage() {
  const [language, setLanguage] = useState<Language>("en");

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  return (
    <AuthGate language={language} onLanguageChange={setLanguage}>
      <NeuroAlignExperience language={language} setLanguage={setLanguage} />
    </AuthGate>
  );
}
