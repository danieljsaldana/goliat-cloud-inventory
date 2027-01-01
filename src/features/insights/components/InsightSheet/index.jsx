import { useRef } from 'react';
import { useI18n } from '@/i18n/useI18n.js';
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/primitives/sheet.js';

export default function InsightSheet({ title, icon: Icon, description, onClose, busy, children }) {
  const { t } = useI18n();
  const trigger = useRef(null);
  // The same drawer is opened from multiple table rows, so there is no single SheetTrigger.
  function rememberFocus() {
    trigger.current = document.activeElement;
  }
  function restoreFocus(event) {
    event.preventDefault();
    const element = trigger.current;
    if (element?.isConnected && !element.disabled) element.focus({ preventScroll: true });
  }
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <SheetContent
        className="insights-sheet"
        closeLabel={t('common.close')}
        onOpenAutoFocus={rememberFocus}
        onCloseAutoFocus={restoreFocus}
      >
        <SheetTitle>
          <Icon size={20} aria-hidden="true" />
          {title}
        </SheetTitle>
        <SheetDescription>{description}</SheetDescription>
        {children}
      </SheetContent>
    </Sheet>
  );
}
