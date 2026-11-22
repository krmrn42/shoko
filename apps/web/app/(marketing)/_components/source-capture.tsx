"use client";

import { useEffect } from "react";
import { pickSignupSource } from "@shoko/auth/signup-source";
import { rememberSignupSource } from "@/lib/signup-source";

/**
 * Remembers `?ref=` (or `?utm_source=`) from the landing URL for this browser tab, so the
 * sign-up form can send it after the person has clicked around. Nothing is sent to a server
 * here and no cookie is set; first touch wins. Renders nothing, so the pages stay static.
 */
export function SourceCapture() {
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const source = pickSignupSource(q.get("ref"), q.get("utm_source"));
    if (source) rememberSignupSource(source);
  }, []);
  return null;
}
