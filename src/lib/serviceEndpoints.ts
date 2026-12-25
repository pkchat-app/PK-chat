/**
 * Separated Service Configuration & Endpoint Registry for PK CHAT (com.pkset.app)
 *
 * Clearly isolates each logical backend/infrastructure boundary without storing any
 * private keys, service-role secrets, or static TURN credentials in client code:
 *  - AUTH_PROFILE_SERVICE: Supabase Auth, `profiles`, `phone_directory`, verification metadata
 *  - MESSAGING_SERVICE: `messages` table, delivery-ACK cleanup relay, Realtime inbox/chat topics
 *  - CALL_SIGNALING_SERVICE: `calls` table, Realtime signaling topics, WebRTC peer signal channels
 *  - WEBRTC_MEDIA_ICE_SERVICE: Dynamic STUN/TURN relay provisioning endpoint (`/api/webrtc/ice-servers`)
 *  - STATUS_SERVICE: 24h `statuses`, `status_likes`, and dedicated status media bucket
 *  - ALERT_OFFICE_SERVICE: PK Global Alert Office (`/api/disasters/official`, `/api/geo/country`, `/api/weather`, `verified_alerts`)
 *  - MEDIA_STORAGE_SERVICE: Supabase Storage buckets + chunked server relay (`/api/media/upload/*`)
 *  - PUBLIC_COMMERCE_API_SERVICE: Ad Status billing, safety evaluation, AI proxy (`/api/*`)
 */

import {
  CHAT_MEDIA_BUCKET,
  EYE_VERIFICATION_BUCKET,
  PROFILE_PHOTOS_BUCKET,
  STATUSES_BUCKET,
  VOICE_MESSAGES_BUCKET,
  getSupabaseConfig,
} from './supabaseClient';

export type PkServiceDomain =
  | 'auth_profile'
  | 'messaging'
  | 'call_signaling'
  | 'webrtc_ice'
  | 'status'
  | 'alert_office'
  | 'media_storage'
  | 'public_commerce_api';

export interface ServiceEndpointDescriptor {
  domain: PkServiceDomain;
  label: string;
  transport: 'supabase_rest_realtime' | 'supabase_storage' | 'https_api';
  requiresUserSession: boolean;
  paths: readonly string[];
}

export function getSeparatedServiceRegistry(): Record<PkServiceDomain, ServiceEndpointDescriptor> {
  const { url: supabaseOrigin } = getSupabaseConfig();
  return {
    auth_profile: {
      domain: 'auth_profile',
      label: 'Identity, Profiles & Verification',
      transport: 'supabase_rest_realtime',
      requiresUserSession: true,
      paths: [
        `${supabaseOrigin}/auth/v1`,
        `${supabaseOrigin}/rest/v1/profiles`,
        `${supabaseOrigin}/rest/v1/phone_directory`,
        `${supabaseOrigin}/rest/v1/user_profiles`,
        '/api/account/delete',
        '/api/qr/token',
        '/api/qr/revoke',
      ],
    },
    messaging: {
      domain: 'messaging',
      label: 'Direct & Group Messaging + Delivery ACKs',
      transport: 'supabase_rest_realtime',
      requiresUserSession: true,
      paths: [
        `${supabaseOrigin}/rest/v1/messages`,
        `${supabaseOrigin}/rest/v1/scheduled_messages`,
        'realtime:pkchat:chat:*',
        'realtime:pkchat:inbox:*',
        '/api/delivery-ack/cleanup',
      ],
    },
    call_signaling: {
      domain: 'call_signaling',
      label: 'Voice & Video Call Signaling',
      transport: 'supabase_rest_realtime',
      requiresUserSession: true,
      paths: [
        `${supabaseOrigin}/rest/v1/calls`,
        'realtime:pkchat:call-user:*',
        'realtime:pkchat:call-session:*',
        '/api/delivery-ack/cleanup',
        '/api/push/register-token',
      ],
    },
    webrtc_ice: {
      domain: 'webrtc_ice',
      label: 'WebRTC STUN/TURN Media Relay Provisioning',
      transport: 'https_api',
      requiresUserSession: false,
      paths: ['/api/webrtc/ice-servers'],
    },
    status: {
      domain: 'status',
      label: 'WhatsApp-Style 24h Status Updates & Reactions',
      transport: 'supabase_rest_realtime',
      requiresUserSession: true,
      paths: [
        `${supabaseOrigin}/rest/v1/statuses`,
        `${supabaseOrigin}/rest/v1/status_likes`,
        `${supabaseOrigin}/storage/v1/object/${STATUSES_BUCKET}`,
        'realtime:pkchat:statuses:*',
      ],
    },
    alert_office: {
      domain: 'alert_office',
      label: 'PK Global Alert Office (Country Alerts, News & Weather)',
      transport: 'https_api',
      requiresUserSession: false,
      paths: [
        '/api/disasters/official',
        '/api/disasters/verify-source',
        '/api/geo/country',
        '/api/weather',
        `${supabaseOrigin}/rest/v1/verified_alerts`,
      ],
    },
    media_storage: {
      domain: 'media_storage',
      label: 'Chat Media, Voice Note & Profile Storage Relay',
      transport: 'supabase_storage',
      requiresUserSession: true,
      paths: [
        `${supabaseOrigin}/storage/v1/object/${CHAT_MEDIA_BUCKET}`,
        `${supabaseOrigin}/storage/v1/object/${VOICE_MESSAGES_BUCKET}`,
        `${supabaseOrigin}/storage/v1/object/${PROFILE_PHOTOS_BUCKET}`,
        `${supabaseOrigin}/storage/v1/object/${EYE_VERIFICATION_BUCKET}`,
        '/api/media/upload/init',
        '/api/media/upload/chunk',
        '/api/media/upload/complete',
        '/api/media/file/:mediaId',
      ],
    },
    public_commerce_api: {
      domain: 'public_commerce_api',
      label: 'Ad Status Commerce, Safety & AI Proxy API',
      transport: 'https_api',
      requiresUserSession: false,
      paths: [
        '/api/ads/config',
        '/api/ads/public',
        '/api/ads/publish',
        '/api/ads/evaluate',
        '/api/translate',
        '/api/speech/tts',
      ],
    },
  };
}

export function getSeparatedServiceEndpoint(domain: PkServiceDomain): ServiceEndpointDescriptor {
  return getSeparatedServiceRegistry()[domain];
}

export const SERVICE_ENDPOINT_PATHS = {
  webrtcIceServers: '/api/webrtc/ice-servers',
  callsRoomToken: '/api/calls/room-token',
  deliveryAckCleanup: '/api/delivery-ack/cleanup',
  accountDelete: '/api/account/delete',
  pushRegisterToken: '/api/push/register-token',
  mediaUploadInit: '/api/media/upload/init',
  mediaUploadChunk: '/api/media/upload/chunk',
  mediaUploadComplete: '/api/media/upload/complete',
  disastersOfficial: '/api/disasters/official',
  disastersVerifySource: '/api/disasters/verify-source',
  geoCountry: '/api/geo/country',
  weather: '/api/weather',
  adsConfig: '/api/ads/config',
  adsPublic: '/api/ads/public',
  qrToken: '/api/qr/token',
  qrRevoke: '/api/qr/revoke',
} as const;
