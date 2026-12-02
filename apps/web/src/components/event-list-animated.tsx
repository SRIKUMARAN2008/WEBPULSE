import type { AppEvent } from '../stores/app';
import { AnimatedList, AnimatedListItem } from './ui/animated-list';
import { EVENT_ROW_CLASS, EventRowBody } from './event-row';

/*
 * The event feed with Magic UI's animated list. A lazy chunk: it needs the motion library, which
 * stays out of the main bundle; EventList shows the same rows without animation until it loads.
 */
export default function AnimatedEventRows({ events }: { events: AppEvent[] }) {
  return (
    <AnimatedList>
      {events.map((e) => (
        <AnimatedListItem key={e.id} className={EVENT_ROW_CLASS}>
          <EventRowBody e={e} />
        </AnimatedListItem>
      ))}
    </AnimatedList>
  );
}
