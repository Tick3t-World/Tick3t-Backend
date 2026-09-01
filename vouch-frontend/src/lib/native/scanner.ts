import { Capacitor } from '@capacitor/core';

export type ScanSource = 'qr' | 'nfc' | 'mock';

export interface ScanPayload {
  raw: string;
  source: ScanSource;
}

export interface NativeCapabilities {
  isNative: boolean;
  platform: string;
  hasCamera: boolean;
  hasNFC: boolean;
}

export const getCapabilities = async (): Promise<NativeCapabilities> => {
  const isNative = Capacitor.isNativePlatform();
  const platform = Capacitor.getPlatform();
  let hasNFC = false;
  if (isNative && platform === 'android') {
    try {
      // capacitor-nfc only ships an Android implementation
      hasNFC = true;
    } catch {
      hasNFC = false;
    }
  }
  return {
    isNative,
    platform,
    hasCamera: isNative,
    hasNFC,
  };
};

/**
 * Launch the native ML Kit barcode scanner. Falls back to a mocked payload
 * on the web so the Lovable preview still works.
 */
export const scanQR = async (): Promise<ScanPayload> => {
  if (!Capacitor.isNativePlatform()) {
    return { raw: `tick3t_${Math.floor(Math.random() * 1000)}`, source: 'mock' };
  }

  const { BarcodeScanner } = await import('@capacitor-mlkit/barcode-scanning');

  // Ensure module is installed (Google Play Services component)
  const { available } = await BarcodeScanner.isGoogleBarcodeScannerModuleAvailable();
  if (!available) {
    await BarcodeScanner.installGoogleBarcodeScannerModule();
  }

  // Permission
  const perm = await BarcodeScanner.checkPermissions();
  if (perm.camera !== 'granted') {
    const req = await BarcodeScanner.requestPermissions();
    if (req.camera !== 'granted') {
      throw new Error('Camera permission denied');
    }
  }

  const { barcodes } = await BarcodeScanner.scan();
  if (!barcodes || barcodes.length === 0) {
    throw new Error('No QR code detected');
  }
  return { raw: barcodes[0].rawValue ?? barcodes[0].displayValue ?? '', source: 'qr' };
};

/**
 * Read an NFC tag (Android only). Falls back to a mock on the web.
 */
export const readNFC = async (): Promise<ScanPayload> => {
  if (!Capacitor.isNativePlatform()) {
    return { raw: `nfc_tick3t_${Math.floor(Math.random() * 1000)}`, source: 'mock' };
  }
  if (Capacitor.getPlatform() !== 'android') {
    throw new Error('NFC reading is only supported on Android');
  }

  const mod: any = await import('capacitor-nfc');
  const Nfc = mod.Nfc ?? mod.default ?? mod;

  return new Promise<ScanPayload>((resolve, reject) => {
    let settled = false;
    const finish = (payload: ScanPayload | null, err?: Error) => {
      if (settled) return;
      settled = true;
      try {
        Nfc.stopScan?.();
      } catch {
        /* noop */
      }
      if (err) reject(err);
      else if (payload) resolve(payload);
    };

    try {
      Nfc.addListener?.('nfcTagScanned', (event: any) => {
        const records = event?.nfcTag?.message?.records ?? event?.message?.records ?? [];
        const first = records[0];
        const raw =
          first?.payload ??
          first?.value ??
          event?.nfcTag?.id ??
          JSON.stringify(event ?? {});
        finish({ raw: String(raw), source: 'nfc' });
      });
      Nfc.startScan?.().catch?.((e: Error) => finish(null, e));
    } catch (e) {
      finish(null, e as Error);
    }

    // Safety timeout
    setTimeout(() => finish(null, new Error('NFC scan timed out')), 30_000);
  });
};
