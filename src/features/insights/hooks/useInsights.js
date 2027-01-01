import { useCallback, useState } from 'react';
import { useAsyncResource } from '@/hooks/useAsyncResource.js';
import { parseRules } from '@/core/insights/rules.js';
import { loadInsights } from '../api/insights.js';

const previewKey = 'goliat.insights.demo.rules.v1';

function readPreview() {
  try {
    return parseRules(JSON.parse(window.sessionStorage.getItem(previewKey)));
  } catch {
    return null;
  }
}

export function useInsights({ view, scope, demo, loading }) {
  const [preview, setPreview] = useState(readPreview);
  const [dates, setDates] = useState({});
  const load = useCallback(
    (signal) => loadInsights({ view, ...dates, scope, preview: demo && preview }, signal),
    [view, dates, scope, demo, preview],
  );
  const result = useAsyncResource(load, { enabled: !loading, preserveData: true });

  function simulate(rules) {
    setPreview(rules);
    try {
      if (rules) window.sessionStorage.setItem(previewKey, JSON.stringify(rules));
      else window.sessionStorage.removeItem(previewKey);
    } catch {
      // Storage may be disabled. The preview still works on this page.
    }
  }
  return {
    ...result,
    loading: loading || result.loading,
    preview: Boolean(demo && preview),
    setDates,
    simulate,
    reset() {
      simulate(null);
      setDates({});
    },
  };
}
