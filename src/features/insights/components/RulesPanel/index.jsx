import { useState } from 'react';
import { RotateCcw, SlidersHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import { useI18n } from '@/i18n/useI18n.js';
import { Button } from '@/components/ui/primitives/button.js';
import { Input } from '@/components/ui/primitives/input.js';
import { Switch } from '@/components/ui/primitives/switch.js';
import Select from '@/components/ui/Select/index.jsx';
import { DEFAULT_RULES, parseRules } from '@/core/insights/rules.js';
import { saveRules } from '../../api/insights.js';
import InsightSheet from '../InsightSheet/index.jsx';

export default function RulesPanel({ data, demo, onSave, onClose }) {
  const { t } = useI18n();
  const [values, setValues] = useState(data.rules);
  const [tags, setTags] = useState(data.rules.requiredTags.join(', '));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const unavailable = !demo && !data.configured;
  function reset() {
    setValues(DEFAULT_RULES);
    setTags(DEFAULT_RULES.requiredTags.join(', '));
    setError('');
  }
  async function submit(event) {
    event.preventDefault();
    const rules = parseRules({
      ...values,
      requiredTags: tags
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean),
    });
    if (!rules) {
      setError('insights.invalidRules');
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (demo) onSave(rules);
      else {
        await saveRules(rules, data.version);
        await onSave();
        toast.success(t('insights.saved'));
      }
      onClose();
    } catch (failure) {
      setError(failure.status === 409 ? 'insights.conflict' : 'insights.saveFailed');
      setBusy(false);
    }
  }
  return (
    <InsightSheet
      icon={SlidersHorizontal}
      title={t('insights.editRules')}
      busy={busy}
      onClose={onClose}
      description={t(demo ? 'insights.demoRules' : 'insights.rulesHelp')}
    >
      <form className="insights-form" onSubmit={submit}>
        <fieldset disabled={busy || unavailable}>
          <label>
            {t('insights.tags')}
            <Input
              value={tags}
              maxLength={1600}
              onChange={(event) => setTags(event.target.value)}
            />
            <small>{t('insights.tagsHelp')}</small>
          </label>
          <label>
            {t('insights.naming')}
            <Select
              value={values.naming}
              aria-label={t('insights.naming')}
              disabled={busy || unavailable}
              onValueChange={(naming) => setValues({ ...values, naming })}
              options={['lowercase', 'hyphenated', 'prefix', 'off'].map((value) => ({
                value,
                label: t(`insights.option.${value}`),
              }))}
            />
          </label>
          {values.naming === 'prefix' && (
            <label>
              {t('insights.prefix')}
              <Input
                value={values.prefix}
                maxLength={40}
                required
                onChange={(event) => setValues({ ...values, prefix: event.target.value })}
              />
            </label>
          )}
          {['httpsOnly', 'privateBlobs', 'tls'].map((key) => (
            <div className="insights-switch" key={key}>
              <label htmlFor={`insight-${key}`}>
                {t(`insights.${key}`)}
                <small>{t(`insights.action.${key}`)}</small>
              </label>
              <Switch
                id={`insight-${key}`}
                checked={values[key]}
                disabled={busy || unavailable}
                onCheckedChange={(checked) => setValues({ ...values, [key]: checked })}
              />
            </div>
          ))}
        </fieldset>
        {unavailable && <p className="insights-hint">{t('insights.missingSchema')}</p>}
        {error && (
          <p className="insights-hint" role="status">
            {t(error)}
          </p>
        )}
        <div className="insights-form-actions">
          <Button disabled={busy || unavailable} variant="ghost" onClick={reset}>
            <RotateCcw aria-hidden="true" />
            {t('insights.defaults')}
          </Button>
          <Button disabled={busy || unavailable} type="submit">
            {t(demo ? 'insights.simulate' : 'insights.save')}
          </Button>
        </div>
      </form>
    </InsightSheet>
  );
}
