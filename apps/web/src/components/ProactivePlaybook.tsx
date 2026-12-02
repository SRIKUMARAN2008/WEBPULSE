import { Check, Download, FileArchive, ListOrdered, ShieldCheck, WifiOff } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import {
  formatOffset,
  latestEpisode,
  WARNING_RISK,
  type PlaybookEpisode,
  type PlaybookStepId,
} from '../lib/playbook';
import { useApp } from '../stores/app';
import { Card } from './ui';

const STEPS: Record<PlaybookStepId, { label: string; icon: LucideIcon }> = {
  download: { label: 'Downloads required resources', icon: Download },
  queue: { label: 'Queues non-critical requests', icon: ListOrdered },
  compress: { label: 'Compresses future payloads', icon: FileArchive },
  offline: { label: 'Switches to offline-first execution', icon: WifiOff },
};

const clock = (t: number) =>
  new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

function Header({ episode }: { episode: PlaybookEpisode }) {
  const risk = episode.startRisk;
  return (
    <p className="text-sm">
      <span className="text-muted">{episode.live ? 'Warning raised' : 'Last warning'} at </span>
      <span className="num text-ink">{clock(episode.start)}</span>
      {risk !== null && risk >= WARNING_RISK && (
        <span className="text-muted">
          {' '}
          · forecast risk <span className="num text-risk">{Math.round(risk * 100)}%</span>
        </span>
      )}
    </p>
  );
}

/**
 * The official example, live: once the forecast warns, each of the four proactive steps is ticked
 * off with the time it happened, next to the moment the network first actually failed.
 */
export function ProactivePlaybook() {
  const history = useApp((s) => s.history);
  const events = useApp((s) => s.events);
  const episode = latestEpisode(history, events);
  const failure = episode?.firstFailureAt ?? null;

  return (
    <Card title="Proactive response" icon={ShieldCheck}>
      {!episode ? (
        <p className="text-sm text-muted">
          Standing by. When the forecast passes {Math.round(WARNING_RISK * 100)}% or the network
          degrades, the four steps below run and are timed here.
        </p>
      ) : (
        <Header episode={episode} />
      )}
      <ol className="mt-3 space-y-1.5" aria-label="Proactive steps">
        {(episode?.steps ?? STEP_KEYS.map((id) => ({ id, at: null, detail: null }))).map((s) => {
          const meta = STEPS[s.id];
          const offset = s.at !== null && episode ? formatOffset(s.at, episode.start) : null;
          const done = offset !== null;
          const before = s.at !== null && failure !== null && s.at < failure;
          return (
            <li
              key={s.id}
              className={`flex items-center gap-3 rounded-lg border px-2.5 py-2 text-sm ${
                done ? 'border-mode-healthy/25 bg-mode-healthy/[0.06]' : 'border-transparent'
              }`}
              title={s.detail ?? undefined}
            >
              {done ? (
                <Check className="h-4 w-4 shrink-0 text-mode-healthy" strokeWidth={2} aria-hidden />
              ) : (
                <meta.icon className="h-4 w-4 shrink-0 text-faint" strokeWidth={1.75} aria-hidden />
              )}
              <span className={`min-w-0 flex-1 ${done ? 'text-ink' : 'text-muted'}`}>
                {done && <span className="sr-only">Done: </span>}
                {meta.label}
              </span>
              <span className="num shrink-0 text-xs text-muted">
                {offset ?? 'waiting'}
                {before && <span className="ml-1 text-mode-healthy"> before failure</span>}
              </span>
            </li>
          );
        })}
      </ol>
      {episode && (
        <p className="mt-3 border-t border-line pt-3 text-xs text-muted">
          {failure === null
            ? episode.live
              ? 'No request has failed yet in this episode.'
              : 'No request failed in this episode: the warning was acted on and the network held.'
            : `First failed request ${formatOffset(failure, episode.start)} after the warning.`}
        </p>
      )}
    </Card>
  );
}

const STEP_KEYS = Object.keys(STEPS) as PlaybookStepId[];
