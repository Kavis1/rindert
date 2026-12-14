import { lazy, Suspense, useState } from 'react';
import { Box, ChevronDown, ChevronRight } from 'lucide-react';
import { defineMessages, useIntl } from '../i18n';
import { Button } from '../components/ui/button';

const MapEditor = lazy(() => import('./MapEditor'));
const messages = defineMessages({
  title: { id: 'rindert.map.title', defaultMessage: '3D map' },
  loading: { id: 'rindert.map.loading', defaultMessage: 'Loading map editor…' },
});

export default function MapPanel({ directory }: { directory: string }) {
  const intl = useIntl();
  const [expanded, setExpanded] = useState(true);
  return (
    <section>
      <Button
        size="sm"
        variant="ghost"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        {expanded ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
        <Box aria-hidden="true" />
        {intl.formatMessage(messages.title)}
      </Button>
      {expanded && (
        <Suspense fallback={<p role="status">{intl.formatMessage(messages.loading)}</p>}>
          <MapEditor directory={directory} />
        </Suspense>
      )}
    </section>
  );
}
