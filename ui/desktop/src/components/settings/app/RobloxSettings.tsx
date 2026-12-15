import { useEffect, useState, type FormEvent } from 'react';
import { defineMessages, useIntl } from '../../../i18n';
import { Button } from '../../ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../ui/card';
import { Input } from '../../ui/input';

const messages = defineMessages({
  title: { id: 'settings.roblox.title', defaultMessage: 'Roblox Creator Store' },
  description: {
    id: 'settings.roblox.description',
    defaultMessage: 'Save a Roblox Open Cloud API key with Asset Delivery access.',
  },
  label: { id: 'settings.roblox.key', defaultMessage: 'Roblox Open Cloud API key' },
  save: { id: 'settings.roblox.save', defaultMessage: 'Save key' },
  remove: { id: 'settings.roblox.remove', defaultMessage: 'Remove key' },
  saved: { id: 'settings.roblox.saved', defaultMessage: 'Key saved on this device.' },
  error: {
    id: 'settings.roblox.error',
    defaultMessage: 'Could not access the Roblox key in secure storage.',
  },
});

export default function RobloxSettings() {
  const { formatMessage: t } = useIntl();
  const [stored, setStored] = useState(false);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    window.electron
      .hasRobloxOpenCloudKey()
      .then(
        (exists) => {
          if (active) setStored(exists);
        },
        () => {
          if (active) setError(true);
        }
      )
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const update = async (value: string | null) => {
    setBusy(true);
    setError(false);
    try {
      setStored(await window.electron.updateRobloxOpenCloudKey(value));
      setKey('');
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (key.trim() && !busy) void update(key.trim());
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t(messages.title)}</CardTitle>
        <CardDescription>{t(messages.description)}</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="space-y-3" onSubmit={submit}>
          <label className="block space-y-1">
            <span>{t(messages.label)}</span>
            <Input
              type="password"
              autoComplete="new-password"
              spellCheck={false}
              value={key}
              disabled={busy}
              onChange={(event) => setKey(event.currentTarget.value)}
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy || !key.trim()}>
              {t(messages.save)}
            </Button>
            {stored && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void update(null)}
              >
                {t(messages.remove)}
              </Button>
            )}
          </div>
          <p role="status">{error ? t(messages.error) : stored ? t(messages.saved) : null}</p>
        </form>
      </CardContent>
    </Card>
  );
}
