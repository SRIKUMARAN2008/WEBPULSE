import type { Evaluation } from '@webpulse/core';
import { useSyncExternalStore } from 'react';

/**
 * What the browser will tell a web page about its connection, via the Network Information API.
 *
 * Browsers deliberately do not expose the Wi-Fi name (SSID), signal strength or saved networks,
 * and a page cannot switch networks. This is the most a web app can know; it is only an estimate,
 * and it exists in Chromium browsers only (not Safari or Firefox).
 */
export interface BrowserConnection {
  /** 'wifi', 'cellular', 'ethernet'… Only reported on Android and ChromeOS. */
  type?: string;
  /** Speed class from recent traffic: 'slow-2g' | '2g' | '3g' | '4g'. Not the radio technology. */
  effectiveType?: string;
  /** Estimated downlink in Mb/s. Chrome caps this at 10. */
  downlinkMbps?: number;
  /** Estimated round-trip time in ms, rounded to 25 ms by the browser. */
  rttMs?: number;
  saveData?: boolean;
}

interface NetworkInformationLike extends EventTarget {
  type?: string;
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
  saveData?: boolean;
}

function getConnection(nav: unknown): NetworkInformationLike | undefined {
  return (nav as { connection?: NetworkInformationLike } | undefined)?.connection;
}

/** Reads the browser's connection estimate. Null when the API is missing (Safari, Firefox). */
export function readBrowserConnection(nav: unknown): BrowserConnection | null {
  const c = getConnection(nav);
  if (!c) return null;
  const info: BrowserConnection = {};
  if (typeof c.type === 'string' && c.type !== 'unknown') info.type = c.type;
  if (typeof c.effectiveType === 'string') info.effectiveType = c.effectiveType;
  if (typeof c.downlink === 'number' && c.downlink > 0) info.downlinkMbps = c.downlink;
  if (typeof c.rtt === 'number' && c.rtt > 0) info.rttMs = c.rtt;
  if (c.saveData) info.saveData = true;
  return Object.keys(info).length > 0 ? info : null;
}

const TYPE_LABEL: Record<string, string> = {
  wifi: 'Wi-Fi',
  cellular: 'Mobile data',
  ethernet: 'Ethernet',
  bluetooth: 'Bluetooth',
  wimax: 'WiMAX',
  none: 'No connection',
  other: 'Other',
};

/** effectiveType is a speed class ("4g" on fast Wi-Fi too), so it is shown as plain words. */
const SPEED_LABEL: Record<string, string> = {
  'slow-2g': 'very slow',
  '2g': 'slow',
  '3g': 'moderate',
  '4g': 'fast',
};

/** A short label such as "Wi-Fi · fast · ~10+ Mb/s", or null when there is nothing to say. */
export function formatBrowserConnection(info: BrowserConnection | null): string | null {
  if (!info) return null;
  const parts: string[] = [];
  if (info.type) parts.push(TYPE_LABEL[info.type] ?? info.type);
  if (info.effectiveType) parts.push(SPEED_LABEL[info.effectiveType] ?? info.effectiveType);
  if (info.downlinkMbps !== undefined) {
    parts.push(info.downlinkMbps >= 10 ? '~10+ Mb/s' : `~${info.downlinkMbps} Mb/s`);
  }
  if (info.saveData) parts.push('data saver on');
  return parts.length > 0 ? parts.join(' · ') : null;
}

// One cached snapshot, refreshed on the API's own change event, so useSyncExternalStore sees a
// stable value between changes.
let snapshot: BrowserConnection | null | undefined;

function currentSnapshot(): BrowserConnection | null {
  if (snapshot === undefined) {
    snapshot = typeof navigator === 'undefined' ? null : readBrowserConnection(navigator);
  }
  return snapshot;
}

function subscribe(onChange: () => void): () => void {
  const c = typeof navigator === 'undefined' ? undefined : getConnection(navigator);
  if (!c?.addEventListener) return () => {};
  const handler = () => {
    snapshot = readBrowserConnection(navigator);
    onChange();
  };
  c.addEventListener('change', handler);
  return () => c.removeEventListener('change', handler);
}

/** The browser's connection estimate, kept up to date. Null where the API is unsupported. */
export function useBrowserConnection(): BrowserConnection | null {
  return useSyncExternalStore(subscribe, currentSnapshot, () => null);
}

export interface SwitchAdvice {
  severity: 'warn' | 'critical';
  title: string;
  body: string;
}

/**
 * Advice to move to a better network, when the measured connection is failing or forecast to.
 * WebPulse cannot see or switch networks itself, so it only suggests; the user decides. Null when
 * the connection looks fine.
 */
export function switchNetworkAdvice(
  evaluation: Pick<Evaluation, 'mode' | 'prediction'>,
  simulated = false,
): SwitchAdvice | null {
  const { mode, prediction: p } = evaluation;
  const simNote = simulated ? ' This failure is simulated, so your real connection is fine.' : '';

  if (mode === 'OFFLINE') {
    return {
      severity: 'critical',
      title: 'You are offline',
      body: `If another Wi-Fi network or mobile data is available, connecting to it lets your queued changes sync. Nothing is lost while you wait.${simNote}`,
    };
  }
  if (mode === 'CRITICAL') {
    return {
      severity: 'critical',
      title: 'This connection is failing',
      body: `If another network is available, switching now should help. Your work is saved locally either way.${simNote}`,
    };
  }

  const forecastBad =
    p.status === 'OK' &&
    (p.category === 'high' ||
      p.category === 'severe' ||
      (p.timeToThresholdS !== null && p.timeToThresholdS <= p.horizonS));

  if (mode === 'DEGRADED' || forecastBad) {
    const soon =
      p.status === 'OK' && p.timeToThresholdS !== null && p.timeToThresholdS > 0
        ? ` within about ${Math.max(1, Math.round(p.timeToThresholdS))} s`
        : '';
    return {
      severity: 'warn',
      title:
        mode === 'DEGRADED' ? 'Connection is degraded' : `Connection is likely to degrade${soon}`,
      body: `If you have another network available, consider switching before it gets worse. Your work is saved either way.${simNote}`,
    };
  }
  return null;
}
