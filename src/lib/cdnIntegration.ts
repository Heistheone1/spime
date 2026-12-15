import crypto from 'node:crypto';
import path from 'node:path';

// UPLOAD directory path
const UPLOAD_DIR = path.resolve(process.cwd(), 'uploads');

// CDN provider configuration
export enum CdnProvider {
  LOCAL = 'local',
  S3 = 's3',
  GCS = 'gcs',
  AZURE = 'azure',
}

// CDN configuration interface
export interface CdnConfig {
  provider: CdnProvider;
  bucketName?: string;
  region?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  endpoint?: string;
  useSsl?: boolean;
  cdnDomain?: string;
  cacheControl?: string;
  signedUrlTtlSeconds?: number;
}

// Default configuration (local development)
export const defaultCdnConfig: CdnConfig = {
  provider: CdnProvider.LOCAL,
};

// Current configuration (can be overridden by environment)
let cdnConfig: CdnConfig = { ...defaultCdnConfig };

// Set CDN configuration
function setCdnConfig(config: Partial<CdnConfig>): void {
  cdnConfig = { ...defaultCdnConfig, ...config };
}

// Get current CDN configuration
function getCdnConfig(): CdnConfig {
  return cdnConfig;
}

// Resolve safe upload path
function resolveSafeUploadPath(storagePath: string): string | null {
  const cleaned = path.basename(storagePath);
  const resolved = path.resolve(UPLOAD_DIR, cleaned);
  if (!resolved.startsWith(UPLOAD_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

// Get CDN URL for a storage path
function getCdnUrl(storagePath: string, options?: { signed: boolean }): string {
  const localPath = resolveSafeUploadPath(storagePath);
  if (localPath) {
    // Return local file path for development/preview
    return `/api/media/${storagePath}`;
  }

  // For production CDN, generate URL based on configured provider
  switch (cdnConfig.provider) {
    case CdnProvider.S3:
      return getS3Url(storagePath, options);
    case CdnProvider.GCS:
      return getGcsUrl(storagePath, options);
    case CdnProvider.AZURE:
      return getAzureUrl(storagePath, options);
    case CdnProvider.LOCAL:
    default:
      return `/api/media/${storagePath}`;
  }
}

// Generate signed URL for private media
function getSignedUrl(
  storagePath: string,
  ttlSeconds?: number
): Promise<string> | string {
  const config = getCdnConfig();

  switch (config.provider) {
    case CdnProvider.S3:
      return generateS3SignedUrl(storagePath, ttlSeconds || (cdnConfig.signedUrlTtlSeconds || 300));
    case CdnProvider.GCS:
      return generateGcsSignedUrl(storagePath, ttlSeconds || (cdnConfig.signedUrlTtlSeconds || 300));
    case CdnProvider.AZURE:
      return generateAzureSignedUrl(storagePath, ttlSeconds || (cdnConfig.signedUrlTtlSeconds || 300));
    case CdnProvider.LOCAL:
    default:
      // Return local path for development
      return `/api/media/${storagePath}`;
  }
}

// S3 signed URL (simulated)
function generateS3SignedUrl(storagePath: string, ttl: number): string {
  const now = Math.floor(Date.now() / 1000);
  const expiration = now + ttl;
  const key = crypto.createHash('sha256')
    .update(storagePath + expiration)
    .digest('hex');
  return `/api/media/${storagePath}?signature=${key}&expires=${expiration}`;
}

// GCS signed URL (simulated)
function generateGcsSignedUrl(storagePath: string, ttl: number): string {
  const now = Math.floor(Date.now() / 1000);
  const expiration = now + ttl;
  const key = crypto.createHash('sha256')
    .update(storagePath + expiration)
    .digest('hex');
  return `/api/media/${storagePath}?signature=${key}&expires=${expiration}`;
}

// Azure signed URL (simulated)
function generateAzureSignedUrl(storagePath: string, ttl: number): string {
  const now = Math.floor(Date.now() / 1000);
  const expiration = now + ttl;
  const key = crypto.createHash('sha256')
    .update(storagePath + expiration)
    .digest('hex');
  return `/api/media/${storagePath}?signature=${key}&expires=${expiration}`;
}

// Get S3 URL (simulated)
function getS3Url(storagePath: string, options?: { signed: boolean }): string {
  return `/api/media/${storagePath}`;
}

// Get GCS URL (simulated)
function getGcsUrl(storagePath: string, options?: { signed: boolean }): string {
  return `/api/media/${storagePath}`;
}

// Get Azure URL (simulated)
function getAzureUrl(storagePath: string, options?: { signed: boolean }): string {
  return `/api/media/${storagePath}`;
}

// Export types and functions for use in server/security.ts
// (already exported above at their declaration points)