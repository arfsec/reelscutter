export type SourceType = 'facebook' | 'upload' | 'demo';

export type VocalMode = 'standard' | 'strict';

export type WatermarkPosition =
  | 'bottom-right'
  | 'bottom-left'
  | 'top-right'
  | 'top-left'
  | 'center';

export type JobStatus =
  | 'queued'
  | 'downloading'
  | 'analyzing'
  | 'processing'
  | 'completed'
  | 'error';

export interface PipelineConfig {
  sourceType: SourceType;
  facebookUrl?: string;
  autoCut: boolean;
  cutIntervalMinutes: number; // default 15
  cutIntervalSeconds: number; // default 900
  muteBacksound: boolean;
  vocalMode: VocalMode;
  watermarkEnabled: boolean;
  watermarkText: string;
  watermarkPosition: WatermarkPosition;
  watermarkOpacity: number; // 0.3 - 0.95
  hasCustomLogo?: boolean;
  partTitleOverlayEnabled?: boolean;
  partTitleOverlayText?: string;
}

export interface VideoSegment {
  index: number;
  filename: string;
  startTime: number;
  endTime: number;
  duration: number;
  sizeBytes: number;
  streamUrl: string;
  downloadUrl: string;
  nativeUri?: string;
  uploadedToFb?: boolean;
  uploadedAt?: string;
}

export interface VideoMetadata {
  title: string;
  duration: number;
  width: number;
  height: number;
  hasAudio: boolean;
  audioChannels: number;
  estimatedSegments: number;
  thumbnailUrl?: string;
}

export interface VideoJob {
  id: string;
  licenseId?: string;
  createdAt: string;
  status: JobStatus;
  progress: number;
  stepLabel: string;
  errorMessage?: string;
  config: PipelineConfig;
  metadata?: VideoMetadata;
  segments: VideoSegment[];
  zipDownloadUrl?: string;
}

export type LicensePlan = 'trial' | 'weekly' | 'monthly' | 'yearly' | 'custom';

export type LicenseStatus = 'active' | 'suspended' | 'revoked' | 'expired';

export interface LicenseRecord {
  id: string;
  key: string;
  customerName: string;
  customerContact?: string;
  plan: LicensePlan;
  durationDays: number;
  dailyLimit: number; // 0 = unlimited
  status: LicenseStatus;
  createdAt: string;
  activatedAt?: string;
  expiresAt?: string;
  boundDeviceId?: string;
  boundDeviceLabel?: string;
  lastUsedAt?: string;
  usageDate?: string;
  usageCountToday: number;
  totalJobsRun: number;
  notes?: string;
}

export interface ActiveLicenseSession {
  id: string;
  key: string;
  customerName: string;
  plan: LicensePlan;
  durationDays: number;
  expiresAt: string;
  daysRemaining: number;
  dailyLimit: number;
  usageCountToday: number;
  boundDeviceLabel: string;
}

export interface IntegrationConfigView {
  mode: 'local' | 'remote';
  remoteVerifyUrl: string;
  remoteApiKeyConfigured: boolean;
  integrationKeyPreview: string;
  webhookCallbackUrl: string;
  portalUrl: string;
  contactWhatsapp: string;
  contactTiktok: string;
  announcement: string;
}

export interface PublicLicenseInfo {
  brand: string;
  poweredBy: string;
  mode: 'local' | 'remote';
  portalUrl: string;
  contactWhatsapp: string;
  contactTiktok: string;
  announcement: string;
}

