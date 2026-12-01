/// <reference types="vite/client" />

declare module './domain/currency-uom.js' {
  export const CURRENCY_RATES_FROM_TTD: Record<'TTD' | 'USD' | 'GYD' | 'XCD', number>;
  export const CURRENCY_SYMBOLS: Record<'TTD' | 'USD' | 'GYD' | 'XCD', string>;
  export function convertBaseTtdToCurrency(amountTtd: number, currency: string): number;
  export function formatCurrency(amountTtd: number, currency: string): string;
  export function computeUnitEquivalentQty(uom: string, qty: number, casePackQty?: number): number;
  export function splitHybridCart(lines: any[]): {
    WF1_VAN_IMMEDIATE: any[];
    WF2_WAREHOUSE_QUOTE: any[];
    WF3_BACKORDER_PO: any[];
    totalsBaseTtd: {
      WF1_VAN_IMMEDIATE: number;
      WF2_WAREHOUSE_QUOTE: number;
      WF3_BACKORDER_PO: number;
      grandTotalBaseTtd: number;
    };
  };
}

declare module '../domain/currency-uom.js' {
  export const CURRENCY_RATES_FROM_TTD: Record<'TTD' | 'USD' | 'GYD' | 'XCD', number>;
  export const CURRENCY_SYMBOLS: Record<'TTD' | 'USD' | 'GYD' | 'XCD', string>;
  export function convertBaseTtdToCurrency(amountTtd: number, currency: string): number;
  export function formatCurrency(amountTtd: number, currency: string): string;
  export function computeUnitEquivalentQty(uom: string, qty: number, casePackQty?: number): number;
  export function splitHybridCart(lines: any[]): any;
}

declare module './lib/media-config.js' {
  export function resolveMediaUrl(localPath: string): string;
  export function resolveVideoStream(localVideoPath: string): string;
}

declare module '../lib/media-config.js' {
  export function resolveMediaUrl(localPath: string): string;
  export function resolveVideoStream(localVideoPath: string): string;
}

declare module './lib/telemetry.js' {
  export function initTelemetry(defaultMarket?: string): void;
  export function trackEvent(eventName: string, params?: Record<string, any>): void;
}
