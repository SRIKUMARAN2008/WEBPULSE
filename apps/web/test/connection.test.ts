import type { Prediction } from '@webpulse/core';
import { describe, expect, it } from 'vitest';
import {
  formatBrowserConnection,
  readBrowserConnection,
  switchNetworkAdvice,
} from '../src/lib/connection';

const ok = (over: Partial<Extract<Prediction, { status: 'OK' }>> = {}): Prediction => ({
  status: 'OK',
  t: 0,
  horizonS: 15,
  risk: 0.1,
  category: 'low',
  confidence: 0.8,
  contributors: [],
  timeToThresholdS: null,
  sampleCount: 30,
  ...over,
});

describe('readBrowserConnection', () => {
  it('returns null when the Network Information API is missing', () => {
    expect(readBrowserConnection({})).toBeNull();
    expect(readBrowserConnection(undefined)).toBeNull();
  });

  it('keeps the useful fields and drops "unknown" and zeros', () => {
    const nav = {
      connection: { type: 'unknown', effectiveType: '4g', downlink: 0, rtt: 50, saveData: false },
    };
    expect(readBrowserConnection(nav)).toEqual({ effectiveType: '4g', rttMs: 50 });
  });
});

describe('formatBrowserConnection', () => {
  it('describes the speed class in plain words, not as a cellular generation', () => {
    expect(formatBrowserConnection({ type: 'wifi', effectiveType: '4g', downlinkMbps: 10 })).toBe(
      'Wi-Fi · fast · ~10+ Mb/s',
    );
    expect(formatBrowserConnection({ effectiveType: '2g', downlinkMbps: 0.3 })).toBe(
      'slow · ~0.3 Mb/s',
    );
  });

  it('is null when there is nothing to show', () => {
    expect(formatBrowserConnection(null)).toBeNull();
    expect(formatBrowserConnection({})).toBeNull();
  });
});

describe('switchNetworkAdvice', () => {
  it('stays quiet on a healthy connection with a calm forecast', () => {
    expect(switchNetworkAdvice({ mode: 'HEALTHY', prediction: ok() })).toBeNull();
    expect(
      switchNetworkAdvice({
        mode: 'STABLE',
        prediction: {
          status: 'INSUFFICIENT_EVIDENCE',
          t: 0,
          horizonS: 15,
          sampleCount: 2,
          minSamples: 8,
        },
      }),
    ).toBeNull();
  });

  it('warns ahead of time when degradation is forecast within the horizon', () => {
    const a = switchNetworkAdvice({ mode: 'HEALTHY', prediction: ok({ timeToThresholdS: 7.6 }) });
    expect(a?.severity).toBe('warn');
    expect(a?.title).toBe('Connection is likely to degrade within about 8 s');
  });

  it('warns on a high-risk forecast and on a degraded connection', () => {
    expect(
      switchNetworkAdvice({ mode: 'STABLE', prediction: ok({ category: 'high' }) })?.severity,
    ).toBe('warn');
    expect(switchNetworkAdvice({ mode: 'DEGRADED', prediction: ok() })?.title).toBe(
      'Connection is degraded',
    );
  });

  it('escalates when the connection is failing or gone', () => {
    expect(switchNetworkAdvice({ mode: 'CRITICAL', prediction: ok() })?.severity).toBe('critical');
    expect(switchNetworkAdvice({ mode: 'OFFLINE', prediction: ok() })?.title).toBe(
      'You are offline',
    );
  });

  it('says so when the failure is simulated', () => {
    const a = switchNetworkAdvice({ mode: 'CRITICAL', prediction: ok() }, true);
    expect(a?.body).toMatch(/simulated, so your real connection is fine/);
  });
});
