"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { errorMessage } from "../lib/api";
import type { Command } from "../types/dashboard";

const lockedDialogs = new Set<HTMLElement>();
let initialBodyOverflow: string | null = null;

function useDialogFocus<T extends HTMLElement = HTMLElement>(
  open: boolean,
  initialFocusSelector?: string,
  onEscape?: () => void,
) {
  const dialogRef = useRef<T | null>(null);
  const onEscapeRef = useRef(onEscape);

  useEffect(() => {
    onEscapeRef.current = onEscape;
  }, [onEscape]);

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    if (!dialog) return;

    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const getFocusableElements = () => Array.from(
      dialog.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    ).filter(element => element.tabIndex >= 0 && !element.closest("[hidden], [inert], [aria-hidden='true']"));

    const initialTarget = initialFocusSelector ? dialog.querySelector<HTMLElement>(initialFocusSelector) : null;
    const focusTarget = initialTarget && !initialTarget.hasAttribute("disabled")
      ? initialTarget
      : getFocusableElements()[0] ?? dialog;
    focusTarget.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      const activeDialogs = Array.from(document.querySelectorAll<HTMLElement>('[aria-modal="true"]'));
      if (activeDialogs[activeDialogs.length - 1] !== dialog) return;

      if (event.key === "Escape") {
        event.preventDefault();
        onEscapeRef.current?.();
        return;
      }
      if (event.key !== "Tab") return;

      const elements = getFocusableElements();
      if (!elements.length) {
        event.preventDefault();
        dialog.focus();
        return;
      }

      const first = elements[0]!;
      const last = elements[elements.length - 1]!;
      const focusIsOutside = !dialog.contains(document.activeElement);
      if (event.shiftKey && (document.activeElement === first || focusIsOutside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || focusIsOutside)) {
        event.preventDefault();
        first.focus();
      }
    };

    if (lockedDialogs.size === 0) initialBodyOverflow = document.body.style.overflow;
    lockedDialogs.add(dialog);
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      lockedDialogs.delete(dialog);
      if (lockedDialogs.size === 0) {
        document.body.style.overflow = initialBodyOverflow ?? "";
        initialBodyOverflow = null;
      }
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [open, initialFocusSelector]);

  return dialogRef;
}

function useDirtyState<T>(
  initialValue: T,
  equals: (first: T, second: T) => boolean = Object.is,
) {
  const [saved, setSaved] = useState(initialValue);
  const [draft, setDraft] = useState(initialValue);
  const dirty = useMemo(() => !equals(draft, saved), [draft, saved, equals]);
  const reset = useCallback(() => setDraft(saved), [saved]);
  const replace = useCallback((value: T) => {
    setSaved(value);
    setDraft(value);
  }, []);
  const commit = useCallback((value: T) => {
    setSaved(value);
    setDraft(value);
  }, []);

  return { draft, setDraft, saved, dirty, reset, replace, commit };
}

type ReducedMotionPreference = "force-off" | "force-on" | "inherit";

function useReducedMotion(pref: ReducedMotionPreference = "inherit"): boolean {
  const [matches, setMatches] = useState(false);

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setMatches(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  if (pref === "force-off") return true;
  if (pref === "force-on") return false;
  return matches;
}

function useSaveChanges<T, R>(saveOperation: (value: T) => Promise<R>) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const busy = useRef(false);

  const save = useCallback(async (value: T): Promise<R | null> => {
    if (busy.current) return null;
    busy.current = true;
    setSaving(true);
    setError("");
    try {
      return await saveOperation(value);
    } catch (reason) {
      setError(errorMessage(reason));
      return null;
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }, [saveOperation]);

  return { saving, error, setError, save };
}

function useUnsavedChanges(dirty: boolean): void {
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
}

export interface CommandFilters {
  search: string;
  category: string;
  state: string;
}

function useCommandSettings(commands: Command[], filters: CommandFilters) {
  const categories = useMemo(
    () => Array.from(new Set(commands.map(item => item.section || "Other"))).sort((a, b) => a.localeCompare(b)),
    [commands],
  );
  const filteredCommands = useMemo(() => {
    const needle = filters.search.trim().toLocaleLowerCase("en-US");
    return commands.filter(item => {
      const searchable = [item.fullname, item.name, item.description, item.section, item.type, item.scope]
        .join(" ").toLocaleLowerCase("en-US");
      const stateMatch = filters.state === "All"
        || (filters.state === "Protected" && Boolean(item.protected))
        || (filters.state === "Enabled" && Boolean(item.enabled) && !item.protected)
        || (filters.state === "Disabled" && !item.enabled && !item.protected);
      return (filters.category === "All" || (item.section || "Other") === filters.category)
        && stateMatch
        && searchable.includes(needle);
    });
  }, [commands, filters.search, filters.category, filters.state]);

  return { categories, filteredCommands };
}

export {
  useDialogFocus,
  useDirtyState,
  useReducedMotion,
  useSaveChanges,
  useUnsavedChanges,
  useCommandSettings,
};
