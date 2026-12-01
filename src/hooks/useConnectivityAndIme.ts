import { useEffect, useRef, useState } from 'react';

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit'
]);

function isEditableElementFocused(): boolean {
  if (typeof document === 'undefined') return false;
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'TEXTAREA') return true;
  if (tag === 'INPUT') {
    const inputType = ((el as HTMLInputElement).type || 'text').toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(inputType);
  }
  return el.isContentEditable;
}

/**
 * Live browser / WebView connectivity state.
 */
export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState<boolean>(() => {
    if (typeof navigator === 'undefined') return true;
    return navigator.onLine !== false;
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return isOnline;
}

/**
 * Detects soft-keyboard open state on mobile viewports (< 768px) by comparing
 * visualViewport height against the orientation baseline + verifying active text focus.
 * Allows the fixed bottom navigation dock to hide cleanly so it never rides above Gboard.
 */
export function useImeKeyboardState(): boolean {
  const [isKeyboardOpen, setIsKeyboardOpen] = useState<boolean>(false);
  const baselineHeightRef = useRef<number>(
    typeof window !== 'undefined' ? window.innerHeight : 800
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const updateBaseline = () => {
      const vvHeight = window.visualViewport?.height ?? window.innerHeight;
      if (!isEditableElementFocused() || vvHeight > baselineHeightRef.current) {
        baselineHeightRef.current = Math.max(window.innerHeight, vvHeight);
      }
    };

    const evaluateIme = () => {
      if (window.innerWidth >= 768) {
        setIsKeyboardOpen(false);
        return;
      }
      const editableFocused = isEditableElementFocused();
      const vvHeight = window.visualViewport?.height ?? window.innerHeight;
      if (!editableFocused && vvHeight > baselineHeightRef.current) {
        baselineHeightRef.current = vvHeight;
      }
      const delta = baselineHeightRef.current - vvHeight;
      setIsKeyboardOpen(editableFocused && delta > 140);
    };

    const handleOrientation = () => {
      setTimeout(() => {
        baselineHeightRef.current = window.visualViewport?.height ?? window.innerHeight;
        evaluateIme();
      }, 180);
    };

    const handleBlur = () => {
      setTimeout(evaluateIme, 90);
    };

    updateBaseline();
    window.visualViewport?.addEventListener('resize', evaluateIme);
    window.addEventListener('resize', evaluateIme);
    window.addEventListener('orientationchange', handleOrientation);
    document.addEventListener('focusin', evaluateIme);
    document.addEventListener('focusout', handleBlur);

    return () => {
      window.visualViewport?.removeEventListener('resize', evaluateIme);
      window.removeEventListener('resize', evaluateIme);
      window.removeEventListener('orientationchange', handleOrientation);
      document.removeEventListener('focusin', evaluateIme);
      document.removeEventListener('focusout', handleBlur);
    };
  }, []);

  return isKeyboardOpen;
}

/**
 * Shared LIFO Modal/Drawer Predictive Back + Escape stack.
 * Integrates directly with App.tsx's window.history popstate handler.
 */
interface ModalStackEntry {
  id: symbol;
  close: () => void;
}

const activeModalStack: ModalStackEntry[] = [];
let programmaticModalHistoryBackCount = 0;

export function consumeProgrammaticModalPop(): boolean {
  if (programmaticModalHistoryBackCount > 0) {
    programmaticModalHistoryBackCount -= 1;
    return true;
  }
  return false;
}

export function popTopModalHandler(): boolean {
  const top = activeModalStack.pop();
  if (!top) return false;
  top.close();
  return true;
}

export function hasOpenModalInStack(): boolean {
  return activeModalStack.length > 0;
}

export function useModalBackHandler(isOpen: boolean, onClose: () => void): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;

    const entryId = Symbol('meridian-modal');
    let closedViaPopstate = false;
    let pushedHistory = false;

    const entry: ModalStackEntry = {
      id: entryId,
      close: () => {
        closedViaPopstate = true;
        onCloseRef.current();
      }
    };

    activeModalStack.push(entry);
    try {
      window.history.pushState({ meridianModal: true }, '');
      pushedHistory = true;
    } catch {
      // ignore history errors in sandboxed frames
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const top = activeModalStack[activeModalStack.length - 1];
        if (top && top.id === entryId) {
          e.preventDefault();
          e.stopPropagation();
          onCloseRef.current();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      const idx = activeModalStack.findIndex((item) => item.id === entryId);
      if (idx !== -1) {
        activeModalStack.splice(idx, 1);
      }
      if (!closedViaPopstate && pushedHistory && window.history.state?.meridianModal) {
        try {
          programmaticModalHistoryBackCount += 1;
          window.history.back();
        } catch {
          programmaticModalHistoryBackCount = Math.max(0, programmaticModalHistoryBackCount - 1);
        }
      }
    };
  }, [isOpen]);
}
