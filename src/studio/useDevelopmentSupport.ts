import { useEffect, useRef, useState } from 'react';

const storageKey = 'motion-studio-development-support';
const minimumSessionMs = 10 * 60_000;
const minimumAgeMs = 7 * 24 * 60 * 60_000;
const minimumDays = 3;

type History = { firstSeen: number; days: string[]; seen: boolean };

function save(history: History) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(history));
    return true;
  } catch {
    return false;
  }
}

function load(): History | null {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) {
      const initial = { firstSeen: Date.now(), days: [], seen: false };
      return save(initial) ? initial : null;
    }
    const data = JSON.parse(raw);
    if (data && Number.isFinite(data.firstSeen) && Array.isArray(data.days) &&
        data.days.every((day: unknown) => typeof day === 'string') && typeof data.seen === 'boolean') return data;
  } catch { /* A reminder requires persistent local history. */ }
  return null;
}

export function useDevelopmentSupport(mappingActive: boolean) {
  const [isOpen, setOpen] = useState(false);
  const history = useRef<History | null>(null);
  const started = useRef<number | null>(null);
  useEffect(() => { history.current = load(); }, []);

  function rememberDay() {
    const data = history.current;
    if (!data || data.seen || data.days.length >= minimumDays || started.current === null) return;
    if (performance.now() - started.current < minimumSessionMs) return;
    const now = new Date();
    const midnight = new Date(now).setHours(0, 0, 0, 0);
    if (now.getTime() - midnight < minimumSessionMs) return;
    const day = now.toDateString();
    if (!data.days.includes(day)) {
      data.days.push(day);
      save(data);
    }
  }

  useEffect(() => {
    if (!mappingActive) return;
    started.current = performance.now();
    let timer: number | undefined;
    const scheduleDayCheck = () => {
      const data = history.current;
      if (!data || data.seen || data.days.length >= minimumDays) return;
      timer = window.setTimeout(() => {
        rememberDay();
        scheduleDayCheck();
      }, minimumSessionMs);
    };
    scheduleDayCheck();
    return () => {
      window.clearTimeout(timer);
      rememberDay();
      started.current = null;
    };
  }, [mappingActive]);

  function eligibleAfterSession() {
    rememberDay();
    const data = history.current;
    return !!data && !data.seen && data.days.length >= minimumDays &&
      Date.now() - data.firstSeen >= minimumAgeMs &&
      started.current !== null && performance.now() - started.current >= minimumSessionMs;
  }

  function open(automatic: boolean) {
    const data = history.current;
    if (automatic && (!data || data.seen || document.visibilityState !== 'visible' ||
        !document.hasFocus() || document.querySelector('dialog[open]'))) return;
    if (data) {
      data.seen = true;
      if (!save(data) && automatic) return;
    }
    setOpen(true);
  }

  return { isOpen, show: () => open(false), close: () => setOpen(false),
    eligibleAfterSession, suggest: () => open(true) };
}
